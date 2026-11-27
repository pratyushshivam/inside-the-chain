/**
 * The epoch clock: 32 slots ring the forge, one per 12-second slot of the
 * current beacon-chain epoch. Slots that produced a block glow; slots whose
 * proposer missed stay dark ember; the current slot fills as its 12 seconds
 * pass. Slot times come from the beacon genesis; filled slots from real blocks.
 */
import * as THREE from "three";
import { CHAIN_Y } from "../config.ts";
import { FORGE_POS } from "./forge.ts";

/** Beacon chain genesis, 1 December 2020 12:00:23 UTC. */
export const BEACON_GENESIS = 1606824023;
export const slotOf = (unix: number) => Math.floor((unix - BEACON_GENESIS) / 12);

const R = 15.5;

export class EpochRing {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private filled = new Set<number>();
  private colour = new THREE.Color();
  private tick: THREE.Mesh;
  epoch = 0;
  slotInEpoch = 0;

  constructor() {
    // a gently curved bar: one-thirty-second of the ring, with a little gap
    const arc = (Math.PI * 2) / 32;
    const shape = new THREE.TorusGeometry(R, 0.11, 6, 10, arc * 0.84);
    shape.rotateZ(-arc * 0.42);
    const mat = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(shape, mat, 32);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 32; i++) {
      // slot 0 at the top, clockwise seen from above
      m.makeRotationY(-((i + 0.5) / 32) * Math.PI * 2 + Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      this.mesh.setMatrixAt(i, m);
      this.mesh.setColorAt(i, new THREE.Color(0, 0, 0));
    }
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    // the sweeping hand: a short bright arc that moves through the current slot
    const hand = new THREE.TorusGeometry(R, 0.2, 6, 6, arc * 0.12);
    this.tick = new THREE.Mesh(hand, new THREE.MeshBasicMaterial({ color: 0xfff2dc, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tick.rotation.x = Math.PI / 2;
    this.group.add(this.mesh, this.tick);
    this.group.position.set(FORGE_POS.x, CHAIN_Y - 1.2, FORGE_POS.z);
  }

  /** A block was produced at this time. */
  mark(timestamp: number): void {
    this.filled.add(slotOf(timestamp));
  }

  update(t: number, unixNow: number): void {
    const s = (unixNow - BEACON_GENESIS) / 12;
    const slot = Math.floor(s);
    const within = s - slot;
    this.epoch = Math.floor(slot / 32);
    this.slotInEpoch = slot % 32;
    const first = this.epoch * 32;
    for (let i = 0; i < 32; i++) {
      const sl = first + i;
      if (sl < slot) {
        if (this.filled.has(sl)) this.colour.setRGB(0.32, 0.6, 0.95);
        else if (this.filled.size > 0 && sl >= this.firstKnown()) this.colour.setRGB(0.45, 0.12, 0.08);
        else this.colour.setRGB(0.07, 0.1, 0.16);
      } else if (sl === slot) {
        const p = 0.55 + 0.45 * Math.sin(t * 4);
        this.colour.setRGB(1.0 * p, 0.86 * p, 0.62 * p).multiplyScalar(0.6 + within * 0.8);
      } else this.colour.setRGB(0.05, 0.07, 0.12);
      this.mesh.setColorAt(i, this.colour);
    }
    this.mesh.instanceColor!.needsUpdate = true;
    const ang = -((this.slotInEpoch + within) / 32) * Math.PI * 2 + Math.PI / 2;
    this.tick.setRotationFromEuler(new THREE.Euler(0, ang, 0));
    this.tick.rotateX(Math.PI / 2);
  }

  private firstKnownSlot = Infinity;
  private firstKnown(): number {
    if (this.firstKnownSlot === Infinity) for (const s of this.filled) this.firstKnownSlot = Math.min(this.firstKnownSlot, s);
    return this.firstKnownSlot;
  }

  /** Call after marking a batch of history so missed slots are judged from there. */
  resetKnown(): void {
    this.firstKnownSlot = Infinity;
  }
}
