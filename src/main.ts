import * as THREE from "three";
import { Sound } from "./audio.ts";
import { Director } from "./camera.ts";
import { CHAIN_Y, FORKS, HEAD_Z, MERGE_BLOCK, SPACING, compress, decompress } from "./config.ts";
import { Live } from "./data/live.ts";
import { extraText, hashUnit } from "./data/parse.ts";
import { blockFull, blocksLite, cachedBlock, cachedFull, headNumber, putFull, txByHash, addressInfo, addressTxs } from "./data/rpc.ts";
import { approxTime, loadSummaries, type Summaries } from "./data/summaries.ts";
import type { Block } from "./data/types.ts";
import { Chain } from "./render/chain.ts";
import { Flows } from "./render/flows.ts";
import { FORGE_POS, Forge } from "./render/forge.ts";
import { Ocean } from "./render/ocean.ts";
import { Stage, U } from "./render/stage.ts";
import { Pov } from "./pov.ts";
import { EpochRing } from "./render/epoch.ts";
import { LightText, makeDust } from "./render/fx.ts";
import { $, caption, captionOff, closeCard, date, fmt, searchNote, showAddress, showBlock, showTx, cardShown, ago } from "./ui.ts";

const params = new URLSearchParams(location.search);
const DEBUG = params.has("debug");
if (params.has("clean")) document.body.classList.add("clean");

const canvas = $<HTMLCanvasElement>("#world");
const stage = new Stage(canvas);
const sound = new Sound();
const director = new Director(stage.camera, canvas);
const ocean = new Ocean();
const chain = new Chain();
const flows = new Flows();
const T0 = performance.now() / 1000;
const now = () => performance.now() / 1000 - T0;

// the "now" world (ocean + forge) moves as one when you fly along the chain
const nowWorld = new THREE.Group();
nowWorld.add(ocean.floor, ocean.points);
const epoch = new EpochRing();
const sigil = new LightText();
nowWorld.add(epoch.group, sigil.sprite, makeDust(stage.mobile ? 900 : 2200));
stage.scene.add(nowWorld, chain.group, flows.group);

let head = 0; // highest block we know of
let displayHead = 0; // animates as each block docks
let dockAnim: { from: number; to: number; t: number } | null = null;
type Mode = "ocean" | "chain" | "pov";
let mode: Mode = "ocean";
let focus = 0; // chain focus in chain mode
let vel = 0; // blocks per second
let warp: { from: number; to: number; t: number; dur: number; done?: () => void } | null = null;
let summaries: Summaries | null = null;
const keys = new Set<string>();
let lastBlockAt = 0;
let lastBlock: Block | null = null;
const seenPctByBlock = new Map<number, number>();
let txRate = 0;
let txCountWindow = 0;
let entered = false;

const forge = new Forge({
  onSeal(b) {
    stage.pulse(1);
    sealRing = 0.0001;
    sound.seal();
    const pct = seenPctByBlock.get(b.number) ?? 0;
    const n = b.txs?.length ?? 0;
    const who = extraText(b.extraData);
    sigil.show(who ?? `Block ${fmt(b.number)}`, who ? `sealed block ${fmt(b.number)} · ${fmt(n)} transactions` : `${fmt(n)} transactions sealed`, new THREE.Vector3(0, CHAIN_Y + 13, 0), now(), 30 * Math.min(1, innerWidth / innerHeight / 1.3), 3.5);
    if (!pov.active) caption(
      "Block sealed",
      `Block ${fmt(b.number)}: ${fmt(n)} transactions`,
      `${pct.toFixed(0)}% came out of the public mempool, ${(100 - pct).toFixed(0)}% arrived privately${who ? ` · built by ${who}` : ""}`,
    );
    pov.onSeal(b);
  },
  onDock(b) {
    chain.addBlock(b);
    chain.headVisible = Math.max(chain.headVisible, b.number);
    dockAnim = { from: displayHead, to: b.number, t: 0 };
    sound.dock();
    chain.pulse(now());
    pov.onDock(b);
  },
});
nowWorld.add(forge.group);
let sealRing = 0;

const pov = new Pov({ stage, director, ocean, forge, chain, caption, captionOff, nowWorld, onEnd: () => setMode("ocean"), now });

// ---------- live data ----------

// Filming (debug only): hold arriving blocks and release them on cue, so a
// recorded sequence can time its beats. Blocks stay real, only later.
let holdBlocks = false;
const heldBlocks: Block[] = [];
const live = new Live({
  onTx(tx) {
    txCountWindow++;
    const t = now();
    const i = ocean.add(tx, t);
    if (i >= 0 && entered && Math.random() < 0.25) {
      const p = ocean.positionOf(i, t + 1.6, new THREE.Vector3());
      sound.drop(hashUnit(tx.hash, 6), p.x / 150, 0.7);
    }
  },
  onBlock(b) {
    if (holdBlocks) {
      heldBlocks.push(b);
      return;
    }
    onLiveBlock(b);
  },
});

function onLiveBlock(b: Block): void {
  {
    const t = now();
    putFull(b);
    head = Math.max(head, b.number);
    lastBlockAt = performance.now();
    lastBlock = b;
    epoch.mark(b.timestamp);
    if (!chain.headVisible) {
      chain.headVisible = b.number - 1;
      displayHead = b.number - 1;
    }
    let seen = 0;
    forge.begin(b, t, (tx, launch, out) => {
      const i = ocean.byHash.get(tx.hash);
      if (i === undefined) return false;
      seen++;
      ocean.positionOf(i, launch, out).add(nowWorld.position);
      ocean.remove(i, launch, false, true);
      return true;
    });
    // anything else at a used nonce is now void
    for (const tx of b.txs ?? []) ocean.dropNonce(tx.from, tx.nonce, t);
    const n = b.txs?.length ?? 0;
    seenPctByBlock.set(b.number, n ? (seen / n) * 100 : 0);
    ocean.rerank(b.baseFee, t + 3);
    pov.onBlock(b, t);
    updateLive();
  }
}

// ---------- modes ----------

function setMode(m: Mode): void {
  if (m === mode && m !== "pov") return;
  const prev = mode;
  mode = m;
  document.querySelectorAll<HTMLButtonElement>("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  $("#timeline").hidden = m !== "chain";
  document.body.classList.toggle("timeline", m === "chain");
  if (prev === "pov" && m !== "pov") pov.stop();
  if (m === "ocean") {
    vel = 0;
    const back = () => director.flyOrbit(new THREE.Vector3(0, 16, -12), 150, 0.34, 0.3, 2.8);
    if (Math.abs(focus - displayHead) > 3) warpTo(displayHead, back);
    else back();
    flows.clear();
  } else if (m === "chain") {
    focus = displayHead;
    director.flyOrbit(new THREE.Vector3(0, CHAIN_Y, HEAD_Z - 8), 34, 0.95, 0.3, 2.6);
  } else if (m === "pov") {
    closeCard();
    caption("Choosing", "Finding a transaction that has just arrived and can be picked next…", "", 0);
    pov.start().then((ok) => {
      if (ok || mode !== "pov") return;
      mode = prev;
      document.querySelectorAll<HTMLButtonElement>("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === prev));
      caption("Not yet", "The ocean is still filling. Try again in a few seconds.", "", 3200);
    });
  }
}
document.querySelectorAll<HTMLButtonElement>("#modes button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));

/** Chain focus currently drawn. */
function drawFocus(): number {
  return mode === "chain" || warp ? focus : displayHead;
}

function warpTo(target: number, done?: () => void): void {
  target = Math.max(0, Math.min(displayHead, target));
  const from = mode === "chain" || warp ? focus : displayHead;
  const dist = Math.abs(target - from);
  const dur = 1.2 + 0.75 * Math.log10(1 + dist);
  if (dist > 2000) sound.whoosh(dur);
  focus = from;
  vel = 0;
  warp = { from, to: target, t: 0, dur, done };
}

// ---------- interaction ----------

director.onTap = (x, y) => {
  const t = now();
  const w = innerWidth;
  const h = innerHeight;
  if (pov.active) return;
  // forge cells first (they are in front), then the ocean, then the chain
  const fi = forge.pick(x, y, stage.camera, w, h);
  if (fi >= 0) {
    const tx = forge.cells[fi];
    const b = forge.run!.block;
    forge.focus = fi;
    showTx(tx, { pending: false, block: b.number, index: fi }, cardAct);
    return;
  }
  if (Math.abs(drawFocus() - displayHead) < 200) {
    // pick in ocean space (the ocean group may be offset)
    stage.camera.position.sub(nowWorld.position);
    stage.camera.updateMatrixWorld();
    const oi = ocean.pick(x, y, stage.camera, w, h, t);
    stage.camera.position.add(nowWorld.position);
    stage.camera.updateMatrixWorld();
    if (oi >= 0) {
      const tx = ocean.txs[oi]!;
      ocean.focus = oi;
      showTx(tx, { pending: true, rank: ocean.rankOf(tx), baseFee: ocean.baseFee }, { ...cardAct, onPov: () => { setMode("pov"); pov.startWith(oi); } });
      return;
    }
  }
  const c = chain.pick(x, y, stage.camera, w, h);
  if (c) {
    openChainItem(c.n, c.i);
    return;
  }
  closeCard();
  ocean.focus = -1;
  forge.focus = -1;
  chain.select(-1);
  flows.clear();
};
let hoverSlot = -1;
let hoverT = 0;
director.onHover = (x, y) => {
  if (performance.now() - hoverT < 60 || pov.active) return;
  hoverT = performance.now();
  if (Math.abs(drawFocus() - displayHead) > 200) return;
  stage.camera.position.sub(nowWorld.position);
  stage.camera.updateMatrixWorld();
  const i = ocean.pick(x, y, stage.camera, innerWidth, innerHeight, now(), 10);
  stage.camera.position.add(nowWorld.position);
  stage.camera.updateMatrixWorld();
  hoverSlot = i;
  ocean.hover = i;
  canvas.classList.toggle("pointing", i >= 0);
};

async function openChainItem(n: number, i: number): Promise<void> {
  chain.select(n, i);
  let b = cachedFull(n) ?? chain.block(n) ?? cachedBlock(n);
  if (b) chain.addBlock(b);
  if (b && !b.txs) {
    showBlock(b, {}, cardAct);
    const full = await blockFull(n).catch(() => null);
    if (full) {
      chain.addBlock(full);
      b = full;
    }
  }
  if (!b) return;
  if (i >= 0 && b.txs && b.txs[i]) {
    showTx(b.txs[i], { pending: false, block: n, index: i }, cardAct);
  } else {
    showBlock(b, { seenPct: seenPctByBlock.get(n) }, cardAct);
  }
  if (b.txs) flows.showBlock(b, chain);
}

const cardAct = {
  onAddress: (a: string) => searchFor(a),
  onBlock: (n: number) => flyToBlock(n, -1),
};
$("#card .close").onclick = () => {
  closeCard();
  ocean.focus = -1;
  forge.focus = -1;
  chain.select(-1);
  flows.clear();
};

function flyToBlock(n: number, i: number, quiet = false): void {
  if (mode !== "chain") {
    mode = "chain";
    document.querySelectorAll<HTMLButtonElement>("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === "chain"));
    $("#timeline").hidden = false;
    document.body.classList.add("timeline");
    focus = displayHead;
  }
  director.flyOrbit(new THREE.Vector3(0, CHAIN_Y, HEAD_Z), 22, 0.75, 0.42, 2.2);
  warpTo(n, () => {
    blocksLite([n]).then((bs) => {
      // an address search keeps its own card and streams; only the block is marked
      if (quiet) {
        if (bs[0]) chain.addBlock(bs[0]);
        chain.select(n, -1);
      } else openChainItem(n, i);
    });
  });
}

// ---------- search ----------

async function searchFor(qRaw: string): Promise<void> {
  const q = qRaw.trim().toLowerCase();
  if (!q) return;
  if (/^0x[0-9a-f]{64}$/.test(q)) {
    const slot = ocean.byHash.get(q);
    if (slot !== undefined) {
      if (mode !== "ocean") setMode("ocean");
      const p = ocean.positionOf(slot, now(), new THREE.Vector3()).add(nowWorld.position);
      director.flyOrbit(p, 18, director.yaw, 0.35, 2.4);
      ocean.focus = slot;
      showTx(ocean.txs[slot]!, { pending: true, rank: ocean.rankOf(ocean.txs[slot]!), baseFee: ocean.baseFee }, cardAct);
      searchNote("Pending: it is in the ocean now.");
      return;
    }
    searchNote("Looking it up…");
    const tx = await txByHash(q).catch(() => null);
    if (!tx) return searchNote("No transaction with that hash on mainnet.");
    if (tx.blockNumber == null) return searchNote("Pending, but not in the part of the mempool this page hears.");
    searchNote(`In block ${fmt(tx.blockNumber)}, position ${fmt((tx.index ?? 0) + 1)}. Flying there.`);
    flyToBlock(tx.blockNumber, tx.index ?? -1);
    return;
  }
  if (/^0x[0-9a-f]{40}$/.test(q)) {
    searchNote("Reading the address…");
    const [info, txs] = await Promise.all([addressInfo(q).catch(() => null), addressTxs(q)]);
    if (!info) return searchNote("Could not read that address right now.");
    showAddress(info, txs.length, cardAct);
    if (txs.length) {
      const latest = txs[0];
      searchNote(`Latest in block ${fmt(latest.block)}. Flying there.`);
      flyToBlock(latest.block, -1, true);
      blocksLite([latest.block]).then(() => flows.showAddress(q, txs, chain, (n) => flyToBlock(n, -1)));
    } else searchNote("No recent transactions found in the index.");
    return;
  }
  const n = Number(q.replace(/[,_\s#]/g, ""));
  if (Number.isInteger(n) && n >= 0) {
    if (n > displayHead) return searchNote(`Block ${fmt(n)} does not exist yet (head is ${fmt(displayHead)}).`);
    searchNote(`Flying to block ${fmt(n)}.`);
    flyToBlock(n, -1);
    return;
  }
  searchNote("Paste a transaction hash, an address or a block number.");
}
$("#search").addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = $<HTMLInputElement>("#q");
  searchFor(inp.value);
  inp.blur();
});

// ---------- keys ----------

addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  keys.add(e.key.toLowerCase());
  if (e.key === "Escape") {
    if (pov.active) setMode("ocean");
    closeCard();
  }
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
director.onWheel = (dy) => {
  if (mode !== "chain" || warp) return false;
  if (keys.has("control")) return false;
  vel += -dy * 0.06 * (1 + Math.abs(vel) * 0.04);
  return true;
};

// ---------- timeline ----------

const tl = $("#timeline");
function tlBuild(): void {
  const ticks = tl.querySelector(".ticks")!;
  ticks.innerHTML = "";
  const major = new Set([0, 1_920_000, 12_965_000, 15_537_394, 19_426_587]);
  for (const f of FORKS) {
    const d = document.createElement("div");
    d.className = "tick" + (major.has(f.n) ? " major" : "");
    d.style.left = `${(f.n / Math.max(1, displayHead)) * 100}%`;
    if (major.has(f.n)) d.innerHTML = `<span>${f.n === 0 ? "Genesis" : f.name.replace("The ", "")}</span>`;
    ticks.appendChild(d);
  }
  (tl as HTMLElement).style.setProperty("--merge", `${(MERGE_BLOCK / Math.max(1, displayHead)) * 100}%`);
}
const track = tl.querySelector<HTMLElement>(".track")!;
let scrubbing = false;
const scrubAt = (x: number) => {
  const r = track.getBoundingClientRect();
  const k = Math.max(0, Math.min(1, (x - r.left) / r.width));
  return Math.round(k * displayHead);
};
track.addEventListener("pointerdown", (e) => {
  scrubbing = true;
  track.setPointerCapture(e.pointerId);
  warpTo(scrubAt(e.clientX));
});
track.addEventListener("pointermove", (e) => {
  if (!scrubbing) return;
  const n = scrubAt(e.clientX);
  if (warp) warp.to = n;
  else warpTo(n);
});
track.addEventListener("pointerup", () => (scrubbing = false));
$("#tlNow").onclick = () => warpTo(displayHead);

// ---------- corner ----------

$("#sound").onclick = () => {
  sound.setMuted(!sound.muted);
  $("#sound").classList.toggle("off", sound.muted);
};
// The about card floats in, counts down five seconds and drifts away into the
// dark. Hovering it (or touching it) holds the count so it can be read.
const about = $("#aboutPanel");
const aboutArc = about.querySelector<SVGCircleElement>(".arc")!;
const aboutNum = about.querySelector<HTMLElement>(".num")!;
const ABOUT_SECS = 5;
let aboutT = 0;
let aboutRaf = 0;
let aboutHeld = false;
let aboutLast = 0;
function aboutTick(ts: number): void {
  const dt = aboutLast ? Math.min(0.1, (ts - aboutLast) / 1000) : 0;
  aboutLast = ts;
  if (!aboutHeld) aboutT += dt;
  const k = Math.min(1, aboutT / ABOUT_SECS);
  // clear for the first seconds, then it lets go ever faster
  const life = 1 - Math.pow(k, 2.2);
  about.style.setProperty("--life", life.toFixed(3));
  aboutArc.style.strokeDashoffset = String(119.4 * k);
  const left = Math.max(1, Math.ceil(ABOUT_SECS - aboutT));
  if (aboutNum.textContent !== String(left)) {
    aboutNum.textContent = String(left);
    aboutNum.classList.remove("tick");
    void aboutNum.offsetWidth;
    aboutNum.classList.add("tick");
  }
  if (k >= 1) return closeAbout();
  aboutRaf = requestAnimationFrame(aboutTick);
}
function openAbout(): void {
  cancelAnimationFrame(aboutRaf);
  aboutT = 0;
  aboutLast = 0;
  aboutHeld = false;
  about.classList.remove("held");
  about.style.setProperty("--life", "1");
  aboutNum.textContent = String(ABOUT_SECS);
  about.hidden = false;
  aboutRaf = requestAnimationFrame(aboutTick);
}
function closeAbout(): void {
  cancelAnimationFrame(aboutRaf);
  about.hidden = true;
}
const aboutInner = about.querySelector<HTMLElement>(".inner")!;
// only a pointer that moves over the card holds it: one resting where the Enter
// button was (the card appears right under it) must not freeze the countdown
aboutInner.addEventListener("pointermove", () => {
  aboutHeld = true;
  about.classList.add("held");
});
aboutInner.addEventListener("pointerleave", () => {
  aboutHeld = false;
  about.classList.remove("held");
});
$("#about").onclick = () => (about.hidden ? openAbout() : closeAbout());
$("#aboutPanel .close").onclick = closeAbout;
$("#enter").onclick = () => {
  entered = true;
  sound.start();
  $("#intro").classList.add("gone");
  director.flyOrbit(new THREE.Vector3(0, 16, -12), 150, 0.34, 0.3, 4.5);
  // first visit: the card explains the world once, then floats away
  let seen = false;
  try {
    seen = localStorage.getItem("itc-about") === "1";
    localStorage.setItem("itc-about", "1");
  } catch {
    /* private window: show it every time */
  }
  if (!seen) setTimeout(openAbout, 1800);
};
if (params.has("enter") || DEBUG) {
  $("#intro").classList.add("gone");
  entered = true;
}

// ---------- photo mode ----------

let photo = false;
let shootNext = false;
function setPhoto(on: boolean): void {
  photo = on;
  document.body.classList.toggle("photo", on);
  director.autoSpin = on ? 0.03 : 0.012;
  if (on) {
    captionOff();
    closeCard();
    closeAbout();
  }
}
$("#photo").onclick = () => setPhoto(true);
$("#photoExit").onclick = () => setPhoto(false);
$("#shutter").onclick = () => (shootNext = true);
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  if (e.key === "p" || e.key === "P") setPhoto(!photo);
  else if (photo && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    shootNext = true;
  } else if (photo && e.key === "Escape") setPhoto(false);
});

/** Right after a frame is drawn: copy it, sign it softly, save it. */
function takePhoto(): void {
  const w = canvas.width;
  const h = canvas.height;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const c = out.getContext("2d")!;
  c.drawImage(canvas, 0, 0);
  const u = h / 1080;
  const pad = 44 * u;
  const g = c.createLinearGradient(0, h - 200 * u, 0, h);
  g.addColorStop(0, "rgba(2,3,9,0)");
  g.addColorStop(1, "rgba(2,3,9,0.55)");
  c.fillStyle = g;
  c.fillRect(0, h - 200 * u, w, 200 * u);
  c.textBaseline = "alphabetic";
  c.fillStyle = "rgba(240,245,255,0.92)";
  c.font = `300 ${26 * u}px Inter, system-ui, sans-serif`;
  c.fillText("Inside the Chain", pad, h - pad - 30 * u);
  c.fillStyle = "rgba(214,226,245,0.6)";
  c.font = `400 ${15 * u}px Inter, system-ui, sans-serif`;
  const b = lastBlock;
  const when = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
  c.fillText(`Ethereum mainnet, live · ${b ? `block ${fmt(b.number)} · ` : ""}${fmt(ocean.count)} pending · ${when}`, pad, h - pad);
  c.textAlign = "right";
  c.fillText("by Pratyush Shivam", w - pad, h - pad);
  out.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `inside-the-chain-${b ? b.number : "live"}-${Date.now() % 100000}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, "image/png");
  const f = $("#flashOverlay");
  f.classList.remove("go");
  void f.offsetWidth;
  f.classList.add("go");
}

// ---------- status ----------

function updateLive(): void {
  const st = live.status();
  const open = st.feeds.filter((f) => f.open).length;
  $("#live").classList.toggle("on", open > 0 || st.polling);
  $("#liveState").textContent = open > 0 ? "Live on Ethereum mainnet" : st.polling ? "Live (blocks only: mempool feeds unavailable)" : "Connecting…";
  if (lastBlock) {
    const n = lastBlock.txs?.length ?? 0;
    $("#liveBlock").innerHTML = `Block <b>${fmt(lastBlock.number)}</b> · <span class="num">${ago(performance.now() - lastBlockAt)}</span> ago · ${fmt(n)} transactions`;
  }
  $("#livePool").innerHTML = `${fmt(ocean.count)} pending in view · ${txRate.toFixed(0)} new a second<span class="ep"> · epoch ${fmt(epoch.epoch)}, slot ${epoch.slotInEpoch + 1} of 32</span>`;
  const hint = $("#introHint");
  if (hint) hint.textContent = ocean.count > 0 ? `${fmt(ocean.count)} transactions heard so far` : "Connecting to the network…";
}
setInterval(() => {
  txRate = txRate * 0.6 + (txCountWindow / 1) * 0.4;
  txCountWindow = 0;
  updateLive();
}, 1000);

// ---------- history around the focus ----------

let fetchBusy = false;
setInterval(() => {
  if (fetchBusy || warp || Math.abs(vel) > 25 || !chain.headVisible) return;
  const miss = chain.missingNear().slice(0, 30);
  if (!miss.length) return;
  fetchBusy = true;
  blocksLite(miss)
    .then((bs) => bs.forEach((b) => chain.addBlock(b)))
    .finally(() => (fetchBusy = false));
}, 450);

// ---------- gate labels ----------

const labelEl = $("#labels");
const gateEls = new Map<number, HTMLDivElement>();
function updateLabels(): void {
  const show = mode === "chain" || !!warp;
  const v = new THREE.Vector3();
  // nearest gates claim their place first; a label that would overlap one is left out
  const placed: { x: number; y: number }[] = [];
  const gates = chain.gateList().sort((a, b) => stage.camera.position.distanceTo(a.pos) - stage.camera.position.distanceTo(b.pos));
  for (const g of gates) {
    let el = gateEls.get(g.n);
    if (!el) {
      el = document.createElement("div");
      el.className = "gate";
      el.innerHTML = `<div class="n">${g.name}</div><div class="s">${fmt(g.n)} · ${g.note}</div>`;
      labelEl.appendChild(el);
      gateEls.set(g.n, el);
    }
    v.copy(g.pos);
    v.y += g.n === 0 ? 9 : 11.5;
    const d = stage.camera.position.distanceTo(g.pos);
    v.project(stage.camera);
    const sx = (v.x * 0.5 + 0.5) * innerWidth;
    const sy = (-v.y * 0.5 + 0.5) * innerHeight;
    let on = show && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && d < 400000;
    if (on && placed.some((p) => Math.abs(p.x - sx) < 150 && Math.abs(p.y - sy) < 36)) on = false;
    if (on) placed.push({ x: sx, y: sy });
    el.style.opacity = on ? String(Math.max(0.45, Math.min(1, 2400 / d))) : "0";
    if (on) el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
  }
  const tip = document.querySelector<HTMLDivElement>(".tip") ?? (() => {
    const d = document.createElement("div");
    d.className = "tip";
    labelEl.appendChild(d);
    return d;
  })();
  if (hoverSlot >= 0 && ocean.txs[hoverSlot] && !pov.active) {
    const tx = ocean.txs[hoverSlot]!;
    ocean.positionOf(hoverSlot, now(), v).add(nowWorld.position).project(stage.camera);
    tip.style.display = "block";
    tip.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    tip.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
    tip.textContent = `${tx.hash.slice(0, 10)}… · ${tx.tip < 1 ? tx.tip.toFixed(3) : tx.tip.toFixed(1)} gwei tip`;
  } else tip.style.display = "none";
}

// ---------- frame loop ----------

let lastT = now();
let fpsAcc = 0;
let fpsN = 0;
let fpsLow = 0;
function frame(): void {
  const t = now();
  const dt = Math.min(0.1, t - lastT);
  lastT = t;
  U.uTime.value = t;

  if (forge.pendingNext && !forge.busy) {
    const nb = forge.pendingNext;
    forge.pendingNext = null;
    forge.begin(nb, t, (tx, launch, out) => {
      const i = ocean.byHash.get(tx.hash);
      if (i === undefined) return false;
      ocean.positionOf(i, launch, out).add(nowWorld.position);
      ocean.remove(i, launch, false, true);
      return true;
    });
  }
  forge.update(t, dt);
  epoch.update(t, Date.now() / 1000);
  sigil.update(t);

  // docking: the chain slides back one slot as the new block settles in
  if (dockAnim) {
    dockAnim.t += dt / 1.5;
    const k = Math.min(1, dockAnim.t);
    const e = 1 - Math.pow(1 - k, 3);
    displayHead = dockAnim.from + (dockAnim.to - dockAnim.from) * e;
    if (k >= 1) {
      displayHead = dockAnim.to;
      dockAnim = null;
      if (mode === "chain" && !warp) tlBuild();
    }
  }

  // chain flight
  if (warp) {
    warp.t += dt / warp.dur;
    const k = Math.min(1, warp.t);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    focus = warp.from + decompress(compress(warp.to - warp.from) * e);
    const far = Math.min(1, Math.log10(1 + Math.abs(warp.to - warp.from)) / 6);
    stage.kick(Math.sin(Math.PI * k) * 16 * far);
    if (k >= 1) {
      focus = warp.to;
      stage.kick(0);
      const d = warp.done;
      warp = null;
      if (mode === "ocean") focus = displayHead;
      d?.();
    }
  } else if (mode === "chain") {
    const accel = keys.has("shift") ? 900 : 40;
    if (keys.has("w") || keys.has("arrowup")) vel -= accel * dt * (1 + Math.abs(vel) * 0.05);
    if (keys.has("s") || keys.has("arrowdown")) vel += accel * dt * (1 + Math.abs(vel) * 0.05);
    vel *= Math.exp(-dt * 2.0);
    if (Math.abs(vel) < 0.05) vel = 0;
    focus = Math.max(0, Math.min(displayHead, focus + vel * dt));
    if (focus >= displayHead && vel > 0) vel = 0;
    // settle on a whole block when nearly still
    if (vel === 0) focus += (Math.round(focus) - focus) * (1 - Math.exp(-dt * 4));
  }
  const f = drawFocus();
  chain.focus = f;
  chain.update(t, dt, !!warp || Math.abs(vel) > 25);
  nowWorld.position.z = (displayHead - f) * SPACING;
  nowWorld.visible = Math.abs(displayHead - f) < 2500;
  flows.update(t, chain);

  // seal ring on the ocean floor
  if (sealRing > 0) {
    sealRing += dt / 3.2;
    (ocean.floor.material as THREE.ShaderMaterial).uniforms.uPulse.value = Math.min(1, sealRing);
    if (sealRing >= 1) sealRing = 0;
  }
  chain.flash(stage.flashLevel);

  pov.update(t, dt);
  director.update(dt);
  ocean.dim = pov.active ? 0.35 : 1;
  ocean.flush(t);
  updateLabels();

  if (mode === "chain" || warp) {
    const cur = tl.querySelector<HTMLElement>(".cursor")!;
    cur.style.left = `${(f / Math.max(1, displayHead)) * 100}%`;
    const fb = Math.round(f);
    $("#tlBlock").textContent = `Block ${fmt(fb)}`;
    const b = chain.block(fb);
    const ts = b ? b.timestamp : summaries ? approxTime(summaries, fb) : 0;
    $("#tlDate").textContent = ts ? `${b ? "" : "≈ "}${date(ts)}` : "";
  }

  stage.render(dt);
  if (shootNext) {
    shootNext = false;
    takePhoto();
  }

  // quality ladder (off under ?debug so measurements stay honest)
  if (!DEBUG && document.visibilityState === "visible") {
    fpsAcc += dt;
    fpsN++;
    if (fpsAcc > 2) {
      const fps = fpsN / fpsAcc;
      if (fps < 46 && stage.quality > 0) {
        fpsLow++;
        if (fpsLow >= 2) {
          stage.setQuality(stage.quality - 1);
          fpsLow = 0;
        }
      } else fpsLow = 0;
      fpsAcc = 0;
      fpsN = 0;
    }
  }
  requestAnimationFrame(frame);
}

// ---------- boot ----------

async function boot(): Promise<void> {
  live.start();
  loadSummaries().then((s) => {
    if (s) {
      summaries = s;
      chain.setSummaries(s);
    }
  });
  try {
    const h = await headNumber();
    head = h;
    if (!chain.headVisible) {
      chain.headVisible = h;
      displayHead = h;
    }
    tlBuild();
    // the latest block with its transactions, then the ones behind it
    const latest = await blockFull(h);
    if (latest) {
      chain.addBlock(latest);
      lastBlock = latest;
      lastBlockAt = performance.now() - Math.max(0, Date.now() / 1000 - latest.timestamp) * 1000;
      ocean.rerank(latest.baseFee, now());
    }
    const back = Array.from({ length: 64 }, (_, k) => h - k);
    blocksLite(back).then((bs) => {
      for (const b of bs) {
        epoch.mark(b.timestamp);
        chain.addBlock(b);
      }
      epoch.resetKnown();
    });
  } catch {
    $("#liveState").textContent = "Could not reach the network. Retrying…";
  }
  requestAnimationFrame(frame);
}
boot();

if (DEBUG) {
  (window as unknown as Record<string, unknown>).itc = {
    stage, director, ocean, forge, chain, flows, live, pov, sound,
    get mode() { return mode; }, setMode, warpTo, flyToBlock, searchFor,
    get focus() { return focus; }, set focus(v: number) { focus = v; },
    get displayHead() { return displayHead; },
    pose: (x: number, y: number, z: number, lx: number, ly: number, lz: number) => {
      director.flyOrbit(new THREE.Vector3(lx, ly, lz), Math.hypot(x - lx, y - ly, z - lz), Math.atan2(x - lx, z - lz), Math.asin((y - ly) / Math.hypot(x - lx, y - ly, z - lz)), 0.01);
      director.autoSpin = 0;
    },
    now, THREE, caption, closeCard, cardShown, FORGE_POS, txByHash,
    hide: () => document.body.classList.add("clean"),
    hold: (on: boolean) => (holdBlocks = on),
    /** Dock every held block but the newest straight onto the chain, then forge the newest. */
    releaseBlock: () => {
      const b = heldBlocks.pop();
      if (!b) return 0;
      for (const o of heldBlocks.splice(0)) {
        // a skipped block still takes its transactions out of the ocean
        for (const tx of o.txs ?? []) {
          const i = ocean.byHash.get(tx.hash);
          if (i !== undefined) ocean.remove(i, now(), true);
          ocean.dropNonce(tx.from, tx.nonce, now());
        }
        chain.addBlock(o);
      }
      onLiveBlock(b);
      return b.number;
    },
    heldCount: () => heldBlocks.length,
    /** Fetch a range of blocks into the cache ahead of a flight (filming). */
    prefetch: (from: number, to: number) => blocksLite(Array.from({ length: to - from + 1 }, (_, k) => from + k)).then((bs) => bs.length),
    openAbout,
    setPhoto,
    epoch,
    sigil,
  };
}
