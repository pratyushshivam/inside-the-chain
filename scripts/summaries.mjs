// Builds the per-1,000-block summaries the far chain is drawn from.
// For every segment k (blocks k*1000 .. k*1000+999) it reads two real block
// headers, k*1000+250 and k*1000+750, from public archive RPCs and keeps
// timestamp, gas used, gas limit, transaction count, base fee, size and blob gas.
// Resumable: results are appended to data-cache/summaries.jsonl.
//
//   node scripts/summaries.mjs            fetch everything still missing
//   node scripts/summaries.mjs --pack     write public/data/summaries.bin
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const RPCS = ["https://eth.drpc.org", "https://ethereum-rpc.publicnode.com", "https://0xrpc.io/eth"];
const CACHE = "data-cache/summaries.jsonl";
const OUT = "public/data/summaries.bin";
const OFFSETS = [250, 750];
mkdirSync("data-cache", { recursive: true });

const hex = (h) => (h == null ? 0 : Number(BigInt(h)));

async function call(url, batch) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(batch),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const j = await res.json();
  if (!Array.isArray(j)) throw new Error(`${url} not a batch reply`);
  return j;
}

function load() {
  const have = new Map();
  if (existsSync(CACHE)) {
    for (const line of readFileSync(CACHE, "utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line);
      have.set(r.n, r);
    }
  }
  return have;
}

async function fetchAll() {
  const head = hex((await call(RPCS[0], [{ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }]))[0].result);
  const segments = Math.floor(head / 1000);
  const have = load();
  const want = [];
  for (let k = 0; k < segments; k++) for (const o of OFFSETS) if (!have.has(k * 1000 + o)) want.push(k * 1000 + o);
  console.log(`head ${head}, ${segments} full segments, ${want.length} headers to fetch`);
  const BATCH = 3;
  let done = 0;
  const t0 = Date.now();
  const lanes = RPCS.map((url) => ({ url, fails: 0 }));
  let next = 0;
  async function lane(l) {
    while (next < want.length) {
      const chunk = want.slice(next, next + BATCH);
      next += BATCH;
      try {
        const reply = await call(l.url, chunk.map((n, i) => ({ jsonrpc: "2.0", id: i, method: "eth_getBlockByNumber", params: ["0x" + n.toString(16), false] })));
        const lines = [];
        for (const r of reply) {
          const b = r.result;
          if (!b) throw new Error(`${l.url} missing block ${chunk[r.id]}: ${JSON.stringify(r.error)}`);
          lines.push(JSON.stringify({
            n: hex(b.number), t: hex(b.timestamp), gu: hex(b.gasUsed), gl: hex(b.gasLimit),
            tx: b.transactions.length, bf: hex(b.baseFeePerGas), sz: hex(b.size), blob: hex(b.blobGasUsed),
          }));
        }
        appendFileSync(CACHE, lines.join("\n") + "\n");
        done += chunk.length;
        l.fails = 0;
        if (done % 1000 < BATCH) {
          const rate = done / ((Date.now() - t0) / 1000);
          console.log(`${done}/${want.length}  ${rate.toFixed(0)}/s  eta ${((want.length - done) / rate / 60).toFixed(1)} min`);
        }
      } catch (e) {
        want.push(...chunk); // put back
        l.fails++;
        console.log(`retry (${l.url}): ${String(e.message).slice(0, 160)}`);
        await new Promise((r) => setTimeout(r, Math.min(30000, 1000 * 2 ** l.fails)));
      }
    }
  }
  // two lanes per provider
  await Promise.all([...lanes, ...lanes].map(lane));
  console.log("fetched");
}

function pack() {
  const have = load();
  // every full segment below the highest one read; a gap borrows its nearest neighbour
  // (reported, so a final pack can be checked to have none)
  let segments = 0;
  for (const n of have.keys()) segments = Math.max(segments, Math.floor(n / 1000) + 1);
  let gaps = 0;
  const near = (n) => {
    if (have.has(n)) return have.get(n);
    gaps++;
    for (let d = 1000; d < 5e6; d += 1000) {
      if (have.has(n - d)) return have.get(n - d);
      if (have.has(n + d)) return have.get(n + d);
    }
    throw new Error("no data near " + n);
  };
  // 8 float32 per segment: t, gasUsed, gasLimit, txCount, baseFee(gwei), size(bytes), blobGas, spare
  const f = new Float32Array(segments * 8);
  for (let k = 0; k < segments; k++) {
    const rs = OFFSETS.map((o) => near(k * 1000 + o));
    const avg = (key) => rs.reduce((s, r) => s + r[key], 0) / rs.length;
    f.set([rs[0].t - 1438269973, avg("gu"), avg("gl"), avg("tx"), avg("bf") / 1e9, avg("sz"), avg("blob"), 0], k * 8);
  }
  mkdirSync("public/data", { recursive: true });
  const header = new Uint32Array([0x43484e31, segments, 8, 1438269973]);
  writeFileSync(OUT, Buffer.concat([Buffer.from(header.buffer), Buffer.from(f.buffer)]));
  console.log(`packed ${segments} segments -> ${OUT} (${(16 + f.byteLength) / 1024 | 0} KB), ${gaps} headers borrowed from neighbours`);
}

if (process.argv.includes("--pack")) pack();
else await fetchAll().then(pack);
