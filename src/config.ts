/** World layout. One unit is roughly a metre if you stood in it. */

/** Spacing of blocks along the chain. */
export const SPACING = 3.0;
/** Height the chain and the forge float at. */
export const CHAIN_Y = 30;
/** The forge, where each new block crystallises, above the ocean's heart. */
export const FORGE_Z = 0;
/** The newest docked block sits one slot behind the forge. */
export const HEAD_Z = -SPACING;
/** Ocean radius. */
export const OCEAN_R = 150;
/** Most pending transactions drawn at once. */
export const OCEAN_CAP = 20000;
/** Blocks drawn as simple slabs either side of the focus. */
export const MID_RANGE = 3000;
/** Blocks drawn with every transaction cell either side of the focus. */
export const NEAR_RANGE = 36;
/** Far ribbon compression constant (blocks). */
export const FAR_K = 4200;

/** Hard forks, with their first block, for the gates along the chain. */
export const FORKS: { n: number; name: string; note: string }[] = [
  { n: 0, name: "Genesis", note: "Frontier, 30 July 2015" },
  { n: 1_150_000, name: "Homestead", note: "March 2016" },
  { n: 1_920_000, name: "The DAO fork", note: "July 2016" },
  { n: 4_370_000, name: "Byzantium", note: "October 2017" },
  { n: 7_280_000, name: "Constantinople", note: "February 2019" },
  { n: 9_069_000, name: "Istanbul", note: "December 2019" },
  { n: 12_244_000, name: "Berlin", note: "April 2021" },
  { n: 12_965_000, name: "London", note: "EIP-1559 base fee, August 2021" },
  { n: 15_537_394, name: "The Merge", note: "proof of stake, September 2022" },
  { n: 17_034_870, name: "Shapella", note: "withdrawals, April 2023" },
  { n: 19_426_587, name: "Dencun", note: "blobs, March 2024" },
  { n: 22_431_084, name: "Pectra", note: "May 2025" },
  { n: 23_935_694, name: "Fusaka", note: "December 2025" },
];

export const MERGE_BLOCK = 15_537_394;

/** Compress a signed block distance so 26 million blocks fit in view. */
export function compress(d: number): number {
  const a = Math.abs(d);
  if (a <= MID_RANGE) return d;
  const c = MID_RANGE + FAR_K * Math.log(1 + (a - MID_RANGE) / FAR_K);
  return d < 0 ? -c : c;
}

/** Compressed length of the whole history, in blocks of drawn distance. */
export const FAR_END = MID_RANGE + FAR_K * Math.log(1 + 27_000_000 / FAR_K);

/**
 * Past the slab range the chain rises in a long arc across the sky, so the
 * whole history spans the heavens instead of collapsing into one point.
 * Takes a compressed signed distance; returns the world offset (x, y).
 */
export function arcOffset(c: number): { x: number; y: number } {
  const a = Math.abs(c);
  if (a <= MID_RANGE) return { x: 0, y: 0 };
  const e = (a - MID_RANGE) * SPACING;
  const t = Math.min(1, (a - MID_RANGE) / (FAR_END - MID_RANGE));
  const k = t * t * (3 - 2 * t);
  const side = c < 0 ? 1 : -1;
  return { x: side * Math.sin(t * Math.PI) * e * 0.3, y: e * 0.8 * k + e * 0.07 };
}

/** Inverse of compress. */
export function decompress(c: number): number {
  const a = Math.abs(c);
  if (a <= MID_RANGE) return c;
  const d = MID_RANGE + FAR_K * (Math.exp((a - MID_RANGE) / FAR_K) - 1);
  return c < 0 ? -d : d;
}

/** Cells of a block slab: columns across, rows along the chain, layers up. */
export const CELL = { cols: 24, rows: 8, pitchX: 0.33, pitchZ: 0.3, pitchY: 0.27 };

export function slabLayers(txCount: number): number {
  return Math.max(1, Math.ceil(txCount / (CELL.cols * CELL.rows)));
}

export function slabHeight(txCount: number): number {
  return slabLayers(txCount) * CELL.pitchY + 0.28;
}

export const SLAB_W = CELL.cols * CELL.pitchX + 0.4;
export const SLAB_D = CELL.rows * CELL.pitchZ + 0.3;

/** Where cell i of a block with n transactions sits inside its slab (local). */
export function slabCell(i: number, n: number, out: { x: number; y: number; z: number }): void {
  const per = CELL.cols * CELL.rows;
  const layer = Math.floor(i / per);
  const k = i % per;
  const row = Math.floor(k / CELL.cols);
  const col = k % CELL.cols;
  const layers = slabLayers(n);
  out.x = (col - (CELL.cols - 1) / 2) * CELL.pitchX;
  out.z = (row - (CELL.rows - 1) / 2) * CELL.pitchZ;
  out.y = (layer - (layers - 1) / 2) * CELL.pitchY;
}
