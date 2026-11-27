import type { TxKind } from "../data/types.ts";

/** Linear-light colours per kind of transaction. Calm, not candy. */
export const KIND_RGB: Record<TxKind, [number, number, number]> = {
  transfer: [0.42, 0.78, 1.0],
  call: [1.0, 0.72, 0.38],
  create: [1.0, 0.5, 0.72],
  blob: [0.7, 0.56, 1.0],
  setcode: [0.45, 1.0, 0.82],
};

export const KIND_CSS: Record<TxKind, string> = {
  transfer: "#8fd0ff",
  call: "#ffc47e",
  create: "#ff9ac6",
  blob: "#c3a8ff",
  setcode: "#8dffd9",
};
