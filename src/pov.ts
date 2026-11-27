/**
 * Live a transaction's life, in real time, with a real transaction: the
 * camera picks one that has just reached the mempool and paid well enough to
 * be included soon, and rides with it: signed in a wallet, gossiped into the
 * ocean, picked by a builder, sealed into a block, chained.
 */
import * as THREE from "three";
import type { Director, Pose } from "./camera.ts";
import { CHAIN_Y, OCEAN_R } from "./config.ts";
import { extraText, shortHash } from "./data/parse.ts";
import { batch, finalizedNumber } from "./data/rpc.ts";
import type { Block, Tx } from "./data/types.ts";
import type { Chain } from "./render/chain.ts";
import { FORGE_POS, type Forge } from "./render/forge.ts";
import type { Ocean } from "./render/ocean.ts";
import type { Stage } from "./render/stage.ts";
import { ago, fmt, gwei } from "./ui.ts";

type Stage_ = "wallet" | "mempool" | "picked" | "sealed" | "chained" | "lost";

interface Deps {
  stage: Stage;
  director: Director;
  ocean: Ocean;
  forge: Forge;
  chain: Chain;
  nowWorld: THREE.Group;
  caption(kicker: string, line: string, sub?: string, hold?: number): void;
  captionOff(): void;
  onEnd(): void;
  now(): number;
}

export class Pov {
  active = false;
  private tx: Tx | null = null;
  private slot = -1;
  private stage_: Stage_ = "wallet";
  private stageT = 0;
  private block: Block | null = null;
  private cell = -1;
  private waitBlocks = 0;
  private wallet = new THREE.Vector3();
  private beam: THREE.Line;
  private beamMat: THREE.LineBasicMaterial;
  private walletDot: THREE.Mesh;
  private lastCap = 0;
  private finalized = 0;
  private finTimer = 0;
  private pendingBlock: Block | null = null;

  constructor(private d: Deps) {
    this.beamMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), this.beamMat);
    this.beam.frustumCulled = false;
    this.walletDot = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff1d6, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    d.nowWorld.add(this.beam, this.walletDot);
  }

  /** Choose a fresh transaction likely to make the next block. */
  async start(): Promise<boolean> {
    const cands = this.d.ocean.candidates(this.now(), 8, 0.2);
    if (!cands.length) return false;
    // only a transaction whose nonce is its sender's very next one can be picked now
    let pick = cands[0];
    try {
      const txs = cands.map((i) => this.d.ocean.txs[i]!);
      const counts = await batch(txs.map((t) => ({ method: "eth_getTransactionCount", params: [t.from, "latest"] })));
      const k = txs.findIndex((t, j) => counts[j] != null && parseInt(String(counts[j]), 16) === t.nonce && this.d.ocean.txs[cands[j]] === t);
      if (k >= 0) pick = cands[k];
    } catch {
      /* fall back to the best-paying fresh one */
    }
    if (!this.d.ocean.txs[pick]) return false;
    this.startWith(pick);
    return true;
  }

  startWith(slot: number): void {
    const tx = this.d.ocean.txs[slot];
    if (!tx) return;
    this.active = true;
    this.tx = tx;
    this.slot = slot;
    this.block = null;
    this.cell = -1;
    this.waitBlocks = 0;
    this.pendingBlock = null;
    this.d.ocean.focus = slot;
    // the wallet: out past the rim, along the line from the heart through the light
    const p = this.d.ocean.positionOf(slot, this.now(), new THREE.Vector3());
    const dir = new THREE.Vector3(p.x, 0, p.z).normalize();
    if (!isFinite(dir.x)) dir.set(1, 0, 0);
    this.wallet.copy(dir).multiplyScalar(Math.max(OCEAN_R * 0.55, p.length() + 40)).setY(10);
    this.set("wallet");
    const w = this.wallet.clone();
    const out = dir.clone();
    this.d.director.flyFollow(() => this.pose(() => w.clone().add(this.d.nowWorld.position), out, 7, 2.2), 2.6);
    this.d.caption(
      "1 · The wallet",
      `${shortHash(tx.from, 6, 4)} signs transaction number ${fmt(tx.nonce + 1)} from this account`,
      tx.r ? `signature r ${shortHash(tx.r, 6, 4)} · s ${shortHash(tx.s ?? "", 6, 4)}` : "",
      0,
    );
    clearInterval(this.finTimer);
    this.finTimer = 0;
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.d.ocean.focus = -1;
    this.d.forge.focus = -1;
    this.d.chain.select(-1);
    this.beamMat.opacity = 0;
    (this.walletDot.material as THREE.MeshBasicMaterial).opacity = 0;
    this.d.captionOff();
    clearInterval(this.finTimer);
    this.finTimer = 0;
    this.d.director.release(new THREE.Vector3(0, 16, -12));
  }

  private now(): number {
    return this.d.now();
  }

  private set(s: Stage_): void {
    this.stage_ = s;
    this.stageT = 0;
  }

  /** A camera pose that looks at a target from a little behind and above. */
  private pose(target: () => THREE.Vector3, from: THREE.Vector3, dist: number, up: number): Pose {
    const t = target();
    const pos = t.clone().add(from.clone().normalize().multiplyScalar(dist)).add(new THREE.Vector3(0, up, 0));
    return { pos, look: t };
  }

  onBlock(b: Block, _t: number): void {
    if (!this.active || !this.tx || this.block) return;
    const i = (b.txs ?? []).findIndex((t) => t.hash === this.tx!.hash);
    if (i < 0) {
      if (this.stage_ === "mempool") {
        this.waitBlocks++;
        // did a replacement or another use of the nonce take it out?
        if (!this.d.ocean.txs[this.slot] || this.d.ocean.txs[this.slot]!.hash !== this.tx.hash) this.lost();
      }
      return;
    }
    this.block = b;
    this.cell = i;
    this.pendingBlock = b;
  }

  private lost(): void {
    this.set("lost");
    this.d.caption("Left the mempool", "It was replaced by its sender or dropped by the nodes we listen to.", "Press Mempool to return, or Live a transaction to follow another.", 0);
  }

  onSeal(b: Block): void {
    if (!this.active || this.block?.number !== b.number) return;
    this.set("sealed");
    this.d.caption(
      "4 · Sealed",
      `Block ${fmt(b.number)} is sealed and signed by its proposer`,
      `${fmt(b.txs?.length ?? 0)} transactions · ${fmt(b.gasUsed)} gas · broadcast to every node`,
      0,
    );
  }

  onDock(b: Block): void {
    if (!this.active || this.block?.number !== b.number) return;
    this.set("chained");
    const n = b.number;
    const i = this.cell;
    this.d.chain.select(n, i);
    this.d.forge.focus = -1;
    this.d.director.flyFollow(() => {
      const p = this.d.chain.cellWorld(n, i, new THREE.Vector3()) ?? new THREE.Vector3(0, CHAIN_Y, this.d.chain.zOf(n));
      return { pos: p.clone().add(new THREE.Vector3(9, 4.5, 8)), look: p };
    }, 1.6);
    this.d.caption("5 · Chained", `Block ${fmt(n)} carries the hash of block ${fmt(n - 1)}: ${shortHash(b.parentHash, 6, 4)}`, "Changing anything inside it would now break every link after it.", 0);
    const poll = () =>
      finalizedNumber()
        .then((f) => (this.finalized = f))
        .catch(() => undefined);
    poll();
    this.finTimer = window.setInterval(poll, 24000);
  }

  update(t: number, dt: number): void {
    if (!this.active || !this.tx) return;
    this.stageT += dt;
    const tx = this.tx;
    const d = this.d;
    // the forge may still have been busy with the previous block
    if (this.pendingBlock && d.forge.run?.block.number === this.pendingBlock.number) {
      const b = this.pendingBlock;
      this.pendingBlock = null;
      this.set("picked");
      d.ocean.focus = -1;
      d.forge.focus = this.cell;
      const i = this.cell;
      d.director.flyFollow(() => {
        const p = d.forge.run ? d.forge.cellWorld(i, new THREE.Vector3()) : FORGE_POS.clone();
        const dir = p.clone().sub(FORGE_POS).setY(0);
        if (dir.lengthSq() < 1) dir.set(0.6, 0, 1);
        return { pos: p.clone().add(dir.normalize().multiplyScalar(7)).add(new THREE.Vector3(0, 3, 0)), look: p.clone().lerp(FORGE_POS, 0.25) };
      }, 1.2);
      const who = extraText(b.extraData);
      d.caption(
        "3 · Picked",
        `${who ? who : "A builder"} put it at position ${fmt(this.cell + 1)} of ${fmt(b.txs?.length ?? 0)} in block ${fmt(b.number)}`,
        `after ${ago(Math.max(0, b.arrived - tx.seen))} in the mempool · fee recipient ${shortHash(b.miner, 6, 4)}`,
        0,
      );
    }
    if (this.stage_ === "wallet") {
      const k = Math.min(1, this.stageT / 4.2);
      (this.walletDot.material as THREE.MeshBasicMaterial).opacity = 0.55 * Math.min(1, this.stageT * 1.5) * (1 - Math.max(0, k - 0.85) * 4);
      this.walletDot.position.copy(this.wallet);
      this.walletDot.rotation.y += dt * 0.8;
      // the signed transaction leaves for the network
      if (this.stageT > 1.6 && this.d.ocean.txs[this.slot]) {
        const p = d.ocean.positionOf(this.slot, t, new THREE.Vector3());
        const e = Math.min(1, (this.stageT - 1.6) / 1.6);
        const head = this.wallet.clone().lerp(p, e);
        (this.beam.geometry as THREE.BufferGeometry).setFromPoints([this.wallet, head]);
        this.beamMat.opacity = 0.9 * (1 - Math.max(0, e - 0.7) * 3);
      }
      if (this.stageT > 4.2) {
        this.set("mempool");
        this.beamMat.opacity = 0;
        const slot = this.slot;
        d.director.flyFollow(() => {
          const p = d.ocean.positionOf(slot, this.now(), new THREE.Vector3()).add(d.nowWorld.position);
          const out = new THREE.Vector3(p.x, 0, p.z).normalize();
          return { pos: p.clone().add(out.multiplyScalar(9)).add(new THREE.Vector3(0, 3.2, 0)), look: p.clone().lerp(new THREE.Vector3(0, CHAIN_Y * 0.5, 0), 0.15) };
        }, 2.4);
      }
    } else if (this.stage_ === "mempool") {
      if (t - this.lastCap > 0.25) {
        this.lastCap = t;
        const r = d.ocean.rankOf(tx);
        d.caption(
          "2 · The mempool",
          `Waiting with ${fmt(d.ocean.count - 1)} others, hoping a builder picks it`,
          `${ago(Date.now() - tx.seen)} waiting · tip ${gwei(tx.tip)} · ${fmt(r.above)} here offer more${this.waitBlocks ? ` · passed over by ${this.waitBlocks} block${this.waitBlocks > 1 ? "s" : ""}` : ""}`,
          0,
        );
        if (!d.ocean.txs[this.slot] && !this.block && !this.pendingBlock) this.lost();
      }
    } else if (this.stage_ === "chained") {
      if (t - this.lastCap > 0.5 && this.block) {
        this.lastCap = t;
        const n = this.block.number;
        const on = Math.max(0, Math.floor(d.chain.headVisible) - n);
        if (this.finalized >= n) {
          d.caption("Final", `Block ${fmt(n)} is finalized`, "Two-thirds of all staked validators have voted for it. Undoing it would cost at least a third of all stake.", 0);
        } else if (this.stageT > 7) {
          d.caption("5 · Chained", `${on} block${on === 1 ? "" : "s"} now sit on top of it`, `finalized after about two epochs (≈ 13 min) · last finalized ${fmt(this.finalized)} · Esc to leave`, 0);
        }
      }
    }
  }
}
