/**
 * Per-1,000-block summaries, precomputed by scripts/summaries.mjs from real
 * headers (two sampled per segment). They draw the far chain and the slabs
 * whose own headers have not been fetched.
 */
export interface Summaries {
  segments: number;
  /** 8 floats a segment: t-offset, gasUsed, gasLimit, txCount, baseFee gwei, size, blobGas, spare */
  data: Float32Array;
  t0: number;
}

export const SUM_STRIDE = 8;

export async function loadSummaries(): Promise<Summaries | null> {
  try {
    const res = await fetch("./data/summaries.bin");
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return decodeSummaries(buf);
  } catch {
    return null;
  }
}

export function decodeSummaries(buf: ArrayBuffer): Summaries | null {
  const h = new Uint32Array(buf, 0, 4);
  if (h[0] !== 0x43484e31) return null;
  return { segments: h[1], data: new Float32Array(buf, 16, h[1] * SUM_STRIDE), t0: h[3] };
}

export function segmentAt(s: Summaries, block: number): number {
  return Math.max(0, Math.min(s.segments - 1, Math.floor(block / 1000)));
}

/** Interpolated wall-clock time (unix seconds) of a block from the summaries. */
export function approxTime(s: Summaries, block: number): number {
  const f = block / 1000 - 0.25;
  const k = Math.max(0, Math.min(s.segments - 2, Math.floor(f)));
  const a = s.data[k * SUM_STRIDE] + s.t0;
  const b = s.data[(k + 1) * SUM_STRIDE] + s.t0;
  return a + (b - a) * (f - k);
}
