import { extraText, shortHash } from "./data/parse.ts";
import { KIND_LABEL, kindOf, type Block, type Tx } from "./data/types.ts";
import { KIND_CSS } from "./render/palette.ts";

export const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector(sel) as T;

export const fmt = (n: number) => n.toLocaleString("en-US");

export function gwei(g: number): string {
  if (g === 0) return "0 gwei";
  if (g < 0.001) return `${(g * 1e9).toFixed(0)} wei`;
  if (g < 1) return `${g.toFixed(g < 0.01 ? 4 : 3)} gwei`;
  return `${g.toFixed(g < 10 ? 2 : 1)} gwei`;
}

export function ether(e: number): string {
  if (e === 0) return "0";
  if (e < 0.0001) return "< 0.0001 ether";
  return `${e.toLocaleString("en-US", { maximumFractionDigits: e < 1 ? 4 : 2 })} ether`;
}

export function ago(ms: number): string {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)} min ${Math.floor(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min`;
}

export function utc(unix: number): string {
  return new Date(unix * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function date(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface CardActions {
  onAddress(a: string): void;
  onBlock(n: number): void;
  onPov?(): void;
}

let cardKey = "";
let cardTimer = 0;

export function closeCard(): void {
  $("#card").hidden = true;
  cardKey = "";
  clearInterval(cardTimer);
}

export function cardShown(): string {
  return cardKey;
}

/** The card for a transaction (pending or included). */
export function showTx(tx: Tx, where: { pending: boolean; block?: number; index?: number; rank?: { above: number; of: number }; baseFee?: number }, act: CardActions): void {
  const k = kindOf(tx);
  const el = $("#card");
  cardKey = tx.hash;
  const rows: [string, string, string?][] = [];
  if (where.pending) {
    rows.push(["Status", "Waiting in the mempool"]);
    if (tx.seen) rows.push(["Waiting", `<span id="cardWait">${ago(Date.now() - tx.seen)}</span>`]);
    if (where.rank) rows.push(["Fee rank", `${fmt(where.rank.above)} of ${fmt(where.rank.of)} here pay more`]);
  } else {
    rows.push(["Block", `<span class="addr" data-block="${where.block}">${fmt(where.block ?? 0)}</span>`]);
    if (where.index != null) rows.push(["Position", `${fmt(where.index + 1)}`]);
    rows.push(["Seen pending", tx.seen ? "Yes, in the public mempool" : "No: sent privately, or before we listened"]);
  }
  rows.push(["From", `<span class="addr mono" data-addr="${tx.from}">${shortHash(tx.from, 6, 4)}</span>`, "mono"]);
  rows.push(["To", tx.to ? `<span class="addr mono" data-addr="${tx.to}">${shortHash(tx.to, 6, 4)}</span>` : "new contract", "mono"]);
  rows.push(["Nonce", fmt(tx.nonce)]);
  if (tx.value > 0) rows.push(["Value moved", ether(tx.value)]);
  rows.push(["Gas limit", fmt(tx.gas)]);
  rows.push([tx.type >= 2 ? "Priority fee" : "Gas price", gwei(tx.tip)]);
  if (tx.type >= 2) rows.push(["Max fee", gwei(tx.maxFee)]);
  if (tx.inputLen) rows.push(["Call data", `${fmt(tx.inputLen)} bytes${tx.selector ? ` · <span class="mono">${tx.selector}</span>` : ""}`]);
  if (tx.blobs) rows.push(["Blobs", `${tx.blobs} × 128 KiB`]);
  rows.push(["Type", `${tx.type}`]);
  el.querySelector(".body")!.innerHTML = `
    <div class="kind"><i style="color:${KIND_CSS[k]}"></i>${KIND_LABEL[k]}</div>
    <h3>Transaction</h3>
    <div class="hash" title="Copy">${tx.hash}</div>
    <dl>${rows.map(([a, b, c]) => `<dt>${a}</dt><dd class="${c ?? ""}">${b}</dd>`).join("")}</dl>
    ${where.pending && where.baseFee != null && tx.maxFee < where.baseFee ? `<div class="note">Its max fee is below the current base fee (${gwei(where.baseFee)}), so no block can include it until the base fee falls. It drifts in the outer belt.</div>` : ""}
    <div class="actions">
      ${where.pending && act.onPov ? `<button data-act="pov">Live its life</button>` : ""}
      <a href="https://etherscan.io/tx/${tx.hash}" target="_blank" rel="noopener">Etherscan ↗</a>
    </div>`;
  wire(el, act);
  el.hidden = false;
  clearInterval(cardTimer);
  if (where.pending && tx.seen) {
    cardTimer = window.setInterval(() => {
      const w = document.getElementById("cardWait");
      if (w) w.textContent = ago(Date.now() - tx.seen);
    }, 200);
  }
}

export function showBlock(b: Block, extra: { seenPct?: number; approx?: boolean }, act: CardActions): void {
  const el = $("#card");
  cardKey = "block:" + b.number;
  const n = b.txs ? b.txs.length : b.hashes.length;
  const builder = extraText(b.extraData);
  const rows: [string, string, string?][] = [
    ["Time", utc(b.timestamp)],
    ["Transactions", fmt(n)],
    ["Gas used", `${fmt(b.gasUsed)} (${b.gasLimit ? ((b.gasUsed / b.gasLimit) * 100).toFixed(1) : 0}%)`],
    ["Gas limit", fmt(b.gasLimit)],
  ];
  if (b.baseFee) rows.push(["Base fee", gwei(b.baseFee)]);
  if (b.blobGasUsed) rows.push(["Blobs", `${b.blobGasUsed / 131072}`]);
  rows.push(["Size", `${(b.size / 1024).toFixed(1)} KiB`]);
  if (builder) rows.push([b.number >= 15537394 ? "Built by" : "Extra data", esc(builder)]);
  rows.push([b.number >= 15537394 ? "Fee recipient" : "Miner", `<span class="addr mono" data-addr="${b.miner}">${shortHash(b.miner, 6, 4)}</span>`, "mono"]);
  if (extra.seenPct != null) rows.push(["Seen pending", `${extra.seenPct.toFixed(0)}% of its transactions`]);
  el.querySelector(".body")!.innerHTML = `
    <div class="kind"><i style="color:${b.number >= 15537394 ? "#9fd4ff" : "#ffc27a"}"></i>${b.number >= 15537394 ? "Proof of stake" : "Proof of work"}${b.number === 0 ? " · genesis" : ""}</div>
    <h3>Block ${fmt(b.number)}</h3>
    <div class="hash" title="Copy">${b.hash}</div>
    <dl>${rows.map(([a, c, d]) => `<dt>${a}</dt><dd class="${d ?? ""}">${c}</dd>`).join("")}</dl>
    ${extra.seenPct != null ? `<div class="note">${(100 - extra.seenPct).toFixed(0)}% of this block never appeared in the public mempool this page listens to: sent straight to builders, or broadcast before we were listening.</div>` : ""}
    <div class="actions"><a href="https://etherscan.io/block/${b.number}" target="_blank" rel="noopener">Etherscan ↗</a></div>`;
  wire(el, act);
  el.hidden = false;
  clearInterval(cardTimer);
}

export function showAddress(info: { address: string; nonce: number; isContract: boolean; codeSize: number }, txCount: number, act: CardActions): void {
  const el = $("#card");
  cardKey = "addr:" + info.address;
  el.querySelector(".body")!.innerHTML = `
    <div class="kind"><i style="color:${info.isContract ? "#ffc47e" : "#8fd0ff"}"></i>${info.isContract ? "Contract" : "Account"}</div>
    <h3>Address</h3>
    <div class="hash" title="Copy">${info.address}</div>
    <dl>
      <dt>Transactions sent</dt><dd>${fmt(info.nonce)}</dd>
      ${info.isContract ? `<dt>Code</dt><dd>${fmt(info.codeSize)} bytes</dd>` : ""}
      <dt>Recent activity</dt><dd>${txCount ? `${txCount} transactions drawn` : "none found"}</dd>
    </dl>
    <div class="note">Its recent transactions are drawn as light streams to the addresses on the other side. Tap a stream's block to fly there.</div>
    <div class="actions"><a href="https://etherscan.io/address/${info.address}" target="_blank" rel="noopener">Etherscan ↗</a></div>`;
  wire(el, act);
  el.hidden = false;
  clearInterval(cardTimer);
}

function wire(el: HTMLElement, act: CardActions): void {
  el.querySelectorAll<HTMLElement>("[data-addr]").forEach((a) => (a.onclick = () => act.onAddress(a.dataset.addr!)));
  el.querySelectorAll<HTMLElement>("[data-block]").forEach((a) => (a.onclick = () => act.onBlock(Number(a.dataset.block))));
  el.querySelectorAll<HTMLElement>("[data-act=pov]").forEach((a) => (a.onclick = () => act.onPov?.()));
  const h = el.querySelector<HTMLElement>(".hash");
  if (h) h.onclick = () => navigator.clipboard?.writeText(h.textContent ?? "").catch(() => undefined);
}

let capTimer = 0;
/** The lower-third caption. Hold 0 keeps it until replaced. */
export function caption(kicker: string, line: string, sub = "", hold = 5200): void {
  const c = $("#caption");
  c.querySelector(".kicker")!.textContent = kicker;
  c.querySelector(".line")!.textContent = line;
  c.querySelector(".sub")!.textContent = sub;
  c.classList.add("on");
  clearTimeout(capTimer);
  if (hold > 0) capTimer = window.setTimeout(() => c.classList.remove("on"), hold);
}
export function captionOff(): void {
  clearTimeout(capTimer);
  $("#caption").classList.remove("on");
}

let noteTimer = 0;
export function searchNote(text: string): void {
  const n = $("#searchNote");
  n.textContent = text;
  n.classList.add("on");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => n.classList.remove("on"), 5000);
}
