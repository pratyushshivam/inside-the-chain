import type { Block, Tx } from "./types.ts";

const GWEI = 1e9;

export function hexNum(h: unknown): number {
  if (typeof h !== "string" || h.length < 3) return 0;
  // Values above 2^53 lose precision but stay ordered; fine for drawing.
  return h.length > 15 ? Number(BigInt(h)) : parseInt(h, 16);
}

/** Wei hex string to ether, as a float. */
export function weiToEther(h: unknown): number {
  if (typeof h !== "string" || h.length < 3) return 0;
  const w = BigInt(h);
  return Number(w / 1_000_000_000n) / 1e9 + Number(w % 1_000_000_000n) / 1e18;
}

// The RPC objects are loosely typed JSON.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export function parseTx(j: Json, seen = 0): Tx {
  const input: string = typeof j.input === "string" ? j.input : "0x";
  const inputLen = Math.max(0, (input.length - 2) >> 1);
  const type = hexNum(j.type);
  const gasPrice = hexNum(j.gasPrice) / GWEI;
  const maxFee = j.maxFeePerGas != null ? hexNum(j.maxFeePerGas) / GWEI : gasPrice;
  const tip = j.maxPriorityFeePerGas != null ? hexNum(j.maxPriorityFeePerGas) / GWEI : gasPrice;
  return {
    hash: String(j.hash).toLowerCase(),
    from: String(j.from).toLowerCase(),
    to: j.to ? String(j.to).toLowerCase() : null,
    value: weiToEther(j.value),
    gas: hexNum(j.gas),
    type,
    nonce: hexNum(j.nonce),
    maxFee,
    tip,
    inputLen,
    selector: inputLen >= 4 ? input.slice(0, 10) : null,
    blobs: Array.isArray(j.blobVersionedHashes) ? j.blobVersionedHashes.length : 0,
    r: j.r ?? null,
    s: j.s ?? null,
    v: j.yParity ?? j.v ?? null,
    seen,
    blockNumber: j.blockNumber ? hexNum(j.blockNumber) : null,
    index: j.transactionIndex != null ? hexNum(j.transactionIndex) : null,
  };
}

export function parseBlock(j: Json, arrived = 0): Block {
  const raw: Json[] = Array.isArray(j.transactions) ? j.transactions : [];
  const full = raw.length > 0 && typeof raw[0] === "object";
  const txs = full ? raw.map((t) => parseTx(t)) : null;
  return {
    number: hexNum(j.number),
    hash: String(j.hash).toLowerCase(),
    parentHash: String(j.parentHash).toLowerCase(),
    timestamp: hexNum(j.timestamp),
    gasUsed: hexNum(j.gasUsed),
    gasLimit: hexNum(j.gasLimit),
    baseFee: hexNum(j.baseFeePerGas) / GWEI,
    miner: String(j.miner ?? "").toLowerCase(),
    extraData: String(j.extraData ?? "0x"),
    size: hexNum(j.size),
    blobGasUsed: hexNum(j.blobGasUsed),
    txs,
    hashes: full ? txs!.map((t) => t.hash) : raw.map((h: string) => String(h).toLowerCase()),
    arrived,
  };
}

/** The block's extra data read as text, when it is printable (builders sign their name here). */
export function extraText(extra: string): string | null {
  if (!extra || extra.length < 4) return null;
  const bytes: number[] = [];
  for (let i = 2; i + 1 < extra.length; i += 2) bytes.push(parseInt(extra.slice(i, i + 2), 16));
  let s = "";
  for (const b of bytes) {
    if (b >= 32 && b < 127) s += String.fromCharCode(b);
    else if (b === 0) continue;
    else s += "\u0000";
  }
  const parts = s.split("\u0000").filter((p) => p.trim().length >= 3);
  if (!parts.length) return null;
  // client strings come RLP-packed ("geth", "go1.21.6", "linux"): join the readable pieces
  const text = parts.map((p) => p.trim()).join(" ").trim();
  return text.length >= 3 ? text : null;
}

/** A short, deterministic number in [0,1) from a hex hash. */
export function hashUnit(hash: string, offset = 2): number {
  return parseInt(hash.slice(offset, offset + 8), 16) / 0x100000000;
}

export function shortHash(h: string, a = 6, b = 4): string {
  return h.length > a + b + 2 ? `${h.slice(0, a + 2)}…${h.slice(-b)}` : h;
}
