import { describe, expect, it } from "vitest";
import { CELL, MID_RANGE, SLAB_D, SLAB_W, compress, decompress, slabCell, slabHeight } from "../src/config.ts";
import { extraText, hexNum, parseBlock, parseTx, weiToEther } from "../src/data/parse.ts";
import { decodeSummaries, approxTime } from "../src/data/summaries.ts";
import { kindOf } from "../src/data/types.ts";

describe("chain distance compression", () => {
  it("is the identity inside the slab range", () => {
    for (const d of [0, 1, -1, 500, -2999, MID_RANGE]) expect(compress(d)).toBe(d);
  });
  it("is odd, increasing, and inverted by decompress", () => {
    let prev = -Infinity;
    for (const d of [-26_000_000, -1e6, -5000, -3001, 0, 3001, 5000, 1e6, 26_000_000]) {
      const c = compress(d);
      expect(c).toBeGreaterThan(prev);
      prev = c;
      expect(compress(-d)).toBeCloseTo(-c, 6);
      expect(decompress(c)).toBeCloseTo(d, d === 0 ? 6 : -1);
    }
  });
  it("fits the whole history into a drawable length", () => {
    expect(Math.abs(compress(-26_600_000))).toBeLessThan(45_000);
  });
});

describe("slab layout", () => {
  it("keeps every cell inside its slab", () => {
    const p = { x: 0, y: 0, z: 0 };
    for (const n of [1, 150, 192, 193, 600, 1500]) {
      const h = slabHeight(n);
      for (let i = 0; i < n; i++) {
        slabCell(i, n, p);
        expect(Math.abs(p.x)).toBeLessThan(SLAB_W / 2);
        expect(Math.abs(p.z)).toBeLessThan(SLAB_D / 2);
        expect(Math.abs(p.y)).toBeLessThan(h / 2);
      }
    }
  });
  it("never puts two cells in one place", () => {
    const seen = new Set<string>();
    const p = { x: 0, y: 0, z: 0 };
    const n = CELL.cols * CELL.rows * 3 + 7;
    for (let i = 0; i < n; i++) {
      slabCell(i, n, p);
      seen.add(`${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`);
    }
    expect(seen.size).toBe(n);
  });
});

describe("parsing chain data", () => {
  it("reads hex quantities and wei", () => {
    expect(hexNum("0x1947ed7")).toBe(26_509_015);
    expect(hexNum(undefined)).toBe(0);
    expect(weiToEther("0xde0b6b3a7640000")).toBe(1);
    expect(weiToEther("0x0")).toBe(0);
  });
  it("reads builder names from extra data", () => {
    // "Titan (titanbuilder.xyz)"
    const hex = "0x" + Buffer.from("Titan (titanbuilder.xyz)").toString("hex");
    expect(extraText(hex)).toBe("Titan (titanbuilder.xyz)");
    expect(extraText("0xd883010d0e846765746888676f312e32312e36856c696e7578")).toBe("geth go1.21.6 linux");
    expect(extraText("0x")).toBeNull();
  });
  it("classifies transactions", () => {
    const base = { hash: "0xab", from: "0x1", to: "0x2", value: "0x0", gas: "0x5208", nonce: "0x1", input: "0x", type: "0x2", maxFeePerGas: "0x3b9aca00", maxPriorityFeePerGas: "0x5f5e100" };
    const t = parseTx(base);
    expect(kindOf(t)).toBe("transfer");
    expect(t.tip).toBeCloseTo(0.1, 6);
    expect(t.maxFee).toBeCloseTo(1, 6);
    expect(kindOf(parseTx({ ...base, input: "0xa9059cbb0000" }))).toBe("call");
    expect(kindOf(parseTx({ ...base, to: null, input: "0x6080" }))).toBe("create");
    expect(kindOf(parseTx({ ...base, type: "0x3" }))).toBe("blob");
    expect(kindOf(parseTx({ ...base, type: "0x4" }))).toBe("setcode");
  });
  it("parses a block with hashes only", () => {
    const b = parseBlock({ number: "0x10", hash: "0xAA", parentHash: "0xBB", timestamp: "0x5", gasUsed: "0x1", gasLimit: "0x2", transactions: ["0xC1", "0xC2"] });
    expect(b.txs).toBeNull();
    expect(b.hashes).toEqual(["0xc1", "0xc2"]);
  });
});

describe("summaries", () => {
  it("decodes the packed file and interpolates time", () => {
    const segs = 3;
    const buf = new ArrayBuffer(16 + segs * 8 * 4);
    new Uint32Array(buf, 0, 4).set([0x43484e31, segs, 8, 1438269973]);
    const f = new Float32Array(buf, 16, segs * 8);
    for (let k = 0; k < segs; k++) f[k * 8] = k * 14000;
    const s = decodeSummaries(buf)!;
    expect(s.segments).toBe(3);
    expect(approxTime(s, 250)).toBe(1438269973);
    expect(approxTime(s, 750)).toBeCloseTo(1438269973 + 7000, 0);
  });
});
