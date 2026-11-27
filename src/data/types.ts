/** A transaction as the world uses it. Every field comes from the chain. */
export interface Tx {
  hash: string;
  from: string;
  to: string | null;
  /** Ether moved, as a float (only for the light a flow gives off). */
  value: number;
  /** Gas limit the sender set. */
  gas: number;
  /** 0 legacy, 1 access list, 2 dynamic fee, 3 blob, 4 set code. */
  type: number;
  nonce: number;
  /** Max fee per gas, gwei. */
  maxFee: number;
  /** Max priority fee per gas (the tip), gwei. Legacy: gas price. */
  tip: number;
  /** Bytes of call data. */
  inputLen: number;
  /** First four bytes of call data, if any. */
  selector: string | null;
  blobs: number;
  /** Signature parts, kept for the POV wallet scene. */
  r: string | null;
  s: string | null;
  v: string | null;
  /** Wall-clock ms we first saw it in the mempool (0 if never seen pending). */
  seen: number;
  blockNumber: number | null;
  index: number | null;
}

export interface Block {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: number;
  gasUsed: number;
  gasLimit: number;
  /** gwei */
  baseFee: number;
  miner: string;
  extraData: string;
  size: number;
  blobGasUsed: number;
  /** Full transactions when fetched with them, else only hashes. */
  txs: Tx[] | null;
  hashes: string[];
  /** Wall-clock ms the header reached us (live blocks only). */
  arrived: number;
}

export type TxKind = "transfer" | "call" | "create" | "blob" | "setcode";

export function kindOf(tx: Pick<Tx, "to" | "inputLen" | "type">): TxKind {
  if (tx.type === 3) return "blob";
  if (tx.type === 4) return "setcode";
  if (tx.to == null) return "create";
  if (tx.inputLen === 0) return "transfer";
  return "call";
}

export const KIND_LABEL: Record<TxKind, string> = {
  transfer: "Plain transfer",
  call: "Contract call",
  create: "Contract creation",
  blob: "Blob carrier (rollup data)",
  setcode: "Set-code (EIP-7702)",
};
