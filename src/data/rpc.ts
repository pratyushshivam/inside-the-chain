/**
 * HTTP JSON-RPC over free public Ethereum endpoints, with rotation when one
 * rate-limits or fails, and a small cache for history so nothing is fetched twice.
 */
import { parseBlock, parseTx } from "./parse.ts";
import type { Block, Tx } from "./types.ts";

interface Provider {
  url: string;
  /** Holds full history back to genesis. */
  archive: boolean;
  coolUntil: number;
  fails: number;
}

const PROVIDERS: Provider[] = [
  { url: "https://ethereum-rpc.publicnode.com", archive: false, coolUntil: 0, fails: 0 },
  { url: "https://eth.drpc.org", archive: true, coolUntil: 0, fails: 0 },
  { url: "https://1rpc.io/eth", archive: true, coolUntil: 0, fails: 0 },
  { url: "https://0xrpc.io/eth", archive: true, coolUntil: 0, fails: 0 },
];

/** Blocks below this are pruned on the non-archive endpoint. */
const PRUNED_BELOW = 15_600_000;

interface Call {
  method: string;
  params: unknown[];
}

let rr = 0;
function pick(archive: boolean, tried: Set<Provider>): Provider | null {
  const now = performance.now();
  const pool = PROVIDERS.filter((p) => (!archive || p.archive) && !tried.has(p));
  if (!pool.length) return null;
  const ready = pool.filter((p) => p.coolUntil <= now);
  const list = ready.length ? ready : pool;
  rr = (rr + 1) % list.length;
  return list[rr];
}

export const netStats = { calls: 0, failures: 0, lastProvider: "" };

async function post(p: Provider, body: unknown): Promise<unknown> {
  netStats.calls++;
  const res = await fetch(p.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 429 || res.status >= 500) throw new Error(`status ${res.status}`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

/** Runs a batch on one provider; on failure tries the next. Results in call order. */
export async function batch(calls: Call[], archive = false): Promise<unknown[]> {
  const tried = new Set<Provider>();
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < PROVIDERS.length; attempt++) {
    const p = pick(archive, tried);
    if (!p) break;
    tried.add(p);
    try {
      const body = calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c.method, params: c.params }));
      const reply = (await post(p, calls.length === 1 ? body[0] : body)) as unknown;
      const arr = (Array.isArray(reply) ? reply : [reply]) as { id: number; result?: unknown; error?: { message: string } }[];
      const out: unknown[] = new Array(calls.length).fill(null);
      let errors = 0;
      for (const r of arr) {
        if (r.error) errors++;
        else out[r.id] = r.result ?? null;
      }
      if (errors === arr.length && arr.length > 0) throw new Error(arr[0].error?.message ?? "rpc error");
      p.fails = 0;
      netStats.lastProvider = p.url;
      return out;
    } catch (e) {
      lastErr = e;
      netStats.failures++;
      p.fails++;
      p.coolUntil = performance.now() + Math.min(60000, 2000 * 2 ** p.fails);
    }
  }
  throw lastErr ?? new Error("no provider");
}

export async function rpc<T = unknown>(method: string, params: unknown[] = [], archive = false): Promise<T> {
  return (await batch([{ method, params }], archive))[0] as T;
}

const hex = (n: number) => "0x" + n.toString(16);

// ---- cached history ----------------------------------------------------

const blockCache = new Map<number, Block>();
const fullCache = new Map<number, Block>();
const inflight = new Map<string, Promise<unknown>>();
const CACHE_MAX = 4000;

function remember(map: Map<number, Block>, b: Block, max: number) {
  map.set(b.number, b);
  if (map.size > max) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

export function cachedBlock(n: number): Block | undefined {
  return fullCache.get(n) ?? blockCache.get(n);
}
export function cachedFull(n: number): Block | undefined {
  return fullCache.get(n);
}
export function putFull(b: Block): void {
  remember(fullCache, b, 64);
  remember(blockCache, { ...b }, CACHE_MAX);
}

/** Headers plus transaction hashes for many blocks, batched, cached. */
export async function blocksLite(numbers: number[]): Promise<Block[]> {
  const want = [...new Set(numbers)].filter((n) => n >= 0 && !blockCache.has(n) && !fullCache.has(n));
  // free tiers refuse large batches (dRPC answers 400 above a few calls)
  const CHUNK = 3;
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < want.length; i += CHUNK) {
    const chunk = want.slice(i, i + CHUNK);
    const key = "lite:" + chunk.join(",");
    if (inflight.has(key)) continue;
    const archive = chunk.some((n) => n < PRUNED_BELOW);
    const job = batch(chunk.map((n) => ({ method: "eth_getBlockByNumber", params: [hex(n), false] })), archive)
      .then((res) => {
        for (const r of res) if (r) remember(blockCache, parseBlock(r), CACHE_MAX);
      })
      .catch(() => undefined)
      .finally(() => inflight.delete(key));
    inflight.set(key, job);
    jobs.push(job);
  }
  await Promise.all(jobs);
  return numbers.map((n) => cachedBlock(n)).filter((b): b is Block => !!b);
}

/** One block with its full transactions. */
export async function blockFull(n: number | "latest"): Promise<Block | null> {
  if (typeof n === "number" && fullCache.has(n)) return fullCache.get(n)!;
  const key = "full:" + n;
  const existing = inflight.get(key) as Promise<Block | null> | undefined;
  if (existing) return existing;
  const archive = typeof n === "number" && n < PRUNED_BELOW;
  const job = rpc("eth_getBlockByNumber", [typeof n === "number" ? hex(n) : n, true], archive)
    .then((r) => {
      if (!r) return null;
      const b = parseBlock(r);
      putFull(b);
      return b;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

export async function txByHash(hash: string): Promise<Tx | null> {
  const r = await rpc("eth_getTransactionByHash", [hash], true);
  return r ? parseTx(r) : null;
}

export async function headNumber(): Promise<number> {
  return parseInt(await rpc<string>("eth_blockNumber"), 16);
}

export async function finalizedNumber(): Promise<number> {
  const r = await rpc<{ number: string } | null>("eth_getBlockByNumber", ["finalized", false]);
  return r ? parseInt(r.number, 16) : 0;
}

export interface AddressInfo {
  address: string;
  nonce: number;
  isContract: boolean;
  codeSize: number;
}

export async function addressInfo(addr: string): Promise<AddressInfo> {
  const [nonce, code] = await batch([
    { method: "eth_getTransactionCount", params: [addr, "latest"] },
    { method: "eth_getCode", params: [addr, "latest"] },
  ]);
  const c = typeof code === "string" ? code : "0x";
  return { address: addr, nonce: parseInt(String(nonce ?? "0x0"), 16), isContract: c.length > 2, codeSize: (c.length - 2) >> 1 };
}

export interface AddressTx {
  hash: string;
  block: number;
  from: string;
  to: string | null;
  value: number;
}

/**
 * Recent transactions of an address. Plain JSON-RPC cannot list these, so this
 * reads Blockscout's open index (only hashes, blocks and counterparties are used).
 */
export async function addressTxs(addr: string): Promise<AddressTx[]> {
  try {
    const res = await fetch(`https://eth.blockscout.com/api/v2/addresses/${addr}/transactions`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const j = (await res.json()) as { items?: { hash: string; block_number: number; from?: { hash: string }; to?: { hash: string } | null; value?: string }[] };
    return (j.items ?? []).slice(0, 50).map((it) => ({
      hash: it.hash.toLowerCase(),
      block: it.block_number,
      from: (it.from?.hash ?? "").toLowerCase(),
      to: it.to?.hash ? it.to.hash.toLowerCase() : null,
      value: it.value ? Number(BigInt(it.value) / 1_000_000_000n) / 1e9 : 0,
    }));
  } catch {
    return [];
  }
}
