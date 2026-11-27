/**
 * The mempool ocean: every pending transaction we have heard of is one light,
 * GPU-instanced, up to OCEAN_CAP. Its distance from the heart is its fee rank:
 * the transactions paying the most to be included gather in the bright centre
 * under the forge; ones priced below the base fee drift in the outer belt.
 */
import * as THREE from "three";
import { OCEAN_CAP, OCEAN_R } from "../config.ts";
import { hashUnit } from "../data/parse.ts";
import { kindOf, type Tx } from "../data/types.ts";
import { KIND_RGB } from "./palette.ts";
import { U } from "./stage.ts";

const RAD_TIME = 3.5;

/** The wave field, identical to the vertex shader (used for picking). */
export function oceanPos(ang: number, r: number, yoff: number, t: number, born: number, out: THREE.Vector3): THREE.Vector3 {
  const omega = 0.010 * (55 / (r + 55));
  const a = ang + t * omega;
  const x = Math.cos(a) * r;
  const z = Math.sin(a) * r;
  let y = 1.1 * Math.sin(0.045 * x + 0.6 * t) + 0.8 * Math.sin(0.06 * z - 0.45 * t + 1.3) + 0.5 * Math.sin(0.03 * (x + z) + 0.3 * t);
  y = y * (0.35 + 0.65 * Math.min(1, r / 40)) + yoff;
  const age = t - born;
  if (age < 1.6) {
    const k = 1 - age / 1.6;
    y += 9 * k * k;
  }
  return out.set(x, y, z);
}

export class Ocean {
  readonly points: THREE.Points;
  readonly floor: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  // per-slot data, mirrored on the CPU for picking
  private seed = new Float32Array(OCEAN_CAP * 4); // angle, yoff, twinkle phase, size
  private rad = new Float32Array(OCEAN_CAP * 3); // fromR, toR, t0
  private look = new Float32Array(OCEAN_CAP * 4); // rgb, brightness
  private life = new Float32Array(OCEAN_CAP * 2); // born, died
  private aSeed: THREE.BufferAttribute;
  private aRad: THREE.BufferAttribute;
  private aLook: THREE.BufferAttribute;
  private aLife: THREE.BufferAttribute;
  private dirty = { seed: [1e9, -1], rad: [1e9, -1], look: [1e9, -1], life: [1e9, -1] };

  readonly txs: (Tx | null)[] = new Array(OCEAN_CAP).fill(null);
  private free: number[] = [];
  /** Slots just emptied wait here until their light has faded out. */
  private cooling: { i: number; at: number }[] = [];
  private order: number[] = []; // insertion order, for evicting the oldest
  private orderHead = 0;
  readonly byHash = new Map<string, number>();
  private byNonce = new Map<string, number>();
  baseFee = 0.05;
  private ranked: Float64Array = new Float64Array(0);
  count = 0;
  replaced = 0;
  evicted = 0;
  private mat: THREE.ShaderMaterial;

  constructor() {
    for (let i = OCEAN_CAP - 1; i >= 0; i--) this.free.push(i);
    // every slot starts empty: born and died long ago, so invisible
    for (let i = 0; i < OCEAN_CAP; i++) this.life.set([-10, -5], i * 2);
    const idx = new Float32Array(OCEAN_CAP);
    for (let i = 0; i < OCEAN_CAP; i++) idx[i] = i;
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(OCEAN_CAP * 3), 3));
    this.geo.setAttribute("aIdx", new THREE.BufferAttribute(idx, 1));
    this.aSeed = new THREE.BufferAttribute(this.seed, 4).setUsage(THREE.DynamicDrawUsage);
    this.aRad = new THREE.BufferAttribute(this.rad, 3).setUsage(THREE.DynamicDrawUsage);
    this.aLook = new THREE.BufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage);
    this.aLife = new THREE.BufferAttribute(this.life, 2).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("aSeed", this.aSeed);
    this.geo.setAttribute("aRad", this.aRad);
    this.geo.setAttribute("aLook", this.aLook);
    this.geo.setAttribute("aLife", this.aLife);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), OCEAN_R + 20);

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: U.uTime, uPixel: U.uPixel, uHover: { value: -1 }, uFocus: { value: -1 }, uDim: { value: 1 } },
      vertexShader: OCEAN_VS,
      fragmentShader: OCEAN_FS,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.floor = makeFloor();
  }

  set hover(i: number) {
    this.mat.uniforms.uHover.value = i;
  }
  set focus(i: number) {
    this.mat.uniforms.uFocus.value = i;
  }
  set dim(v: number) {
    this.mat.uniforms.uDim.value = v;
  }

  private mark(key: keyof Ocean["dirty"], i: number) {
    const d = this.dirty[key];
    if (i < d[0]) d[0] = i;
    if (i > d[1]) d[1] = i;
  }

  /** Effective tip a builder would earn per gas, gwei. Negative: cannot be included at this base fee. */
  private effTip(tx: Tx): number {
    if (tx.maxFee < this.baseFee) return -1;
    return Math.min(tx.tip, tx.maxFee - this.baseFee);
  }

  /** Target radius from where this fee ranks among everything waiting. */
  private targetR(tx: Tx): number {
    const u = hashUnit(tx.hash, 10);
    const e = this.effTip(tx);
    if (e < 0) return OCEAN_R * (0.84 + 0.16 * u);
    const n = this.ranked.length;
    let rank = 0.5;
    if (n > 8) {
      // ranked is sorted descending; binary search the fraction paying more
      let lo = 0;
      let hi = n;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (this.ranked[m] > e) lo = m + 1;
        else hi = m;
      }
      rank = lo / n;
    } else {
      rank = 1 - Math.min(1, Math.max(0, (Math.log10(Math.max(e, 1e-4)) + 4) / 6));
    }
    return OCEAN_R * (0.035 + 0.75 * Math.pow(rank, 0.8)) * (0.93 + 0.14 * u);
  }

  add(tx: Tx, t: number): number {
    if (this.byHash.has(tx.hash)) return this.byHash.get(tx.hash)!;
    // Same sender and nonce: a replacement (usually a fee bump). The old one leaves.
    const nk = tx.from + ":" + tx.nonce;
    const old = this.byNonce.get(nk);
    if (old !== undefined) {
      this.replaced++;
      this.remove(old, t, true);
    }
    let i = this.free.pop();
    if (i === undefined) {
      // Full: let the oldest go, so the ocean stays a live sample.
      while (this.orderHead < this.order.length) {
        const c = this.order[this.orderHead++];
        if (this.txs[c]) {
          i = c;
          this.evicted++;
          this.remove(c, t, false, false, true);
          this.free.pop();
          break;
        }
      }
      if (this.orderHead > 50000) {
        this.order = this.order.slice(this.orderHead);
        this.orderHead = 0;
      }
      if (i === undefined) return -1;
    }
    this.txs[i] = tx;
    this.byHash.set(tx.hash, i);
    this.byNonce.set(nk, i);
    this.order.push(i);
    this.count++;
    const u1 = hashUnit(tx.hash, 2);
    const u2 = hashUnit(tx.hash, 18);
    const u3 = hashUnit(tx.hash, 34);
    const r = this.targetR(tx);
    this.seed.set([u1 * Math.PI * 2, (u2 - 0.5) * 3.2, u3 * 6.283, Math.log10(Math.max(21000, tx.gas)) - 4.3], i * 4);
    this.rad.set([r, r, t], i * 3);
    const k = KIND_RGB[kindOf(tx)];
    const e = this.effTip(tx);
    const bright = e < 0 ? 0.35 : 0.55 + 0.45 * (1 - r / OCEAN_R);
    this.look.set([k[0], k[1], k[2], bright], i * 4);
    this.life[i * 2] = t;
    this.life[i * 2 + 1] = 1e9;
    this.mark("seed", i);
    this.mark("rad", i);
    this.mark("look", i);
    this.mark("life", i);
    return i;
  }

  /**
   * Take a transaction out (included in a block, replaced or evicted). Its light
   * fades from time `t`; `lift` means it is leaving for the forge at `t`, so it
   * goes out just as its cell sets off.
   */
  remove(i: number, t: number, fade = false, lift = false, reuse = false): void {
    const tx = this.txs[i];
    if (!tx) return;
    this.txs[i] = null;
    this.byHash.delete(tx.hash);
    const nk = tx.from + ":" + tx.nonce;
    if (this.byNonce.get(nk) === i) this.byNonce.delete(nk);
    this.life[i * 2 + 1] = lift ? t - 0.95 : fade ? t : t - 10;
    this.mark("life", i);
    if (reuse) this.free.push(i);
    else this.cooling.push({ i, at: t + 1.5 });
    this.count--;
  }

  /** A sender's nonce was used in a block: anything else at that nonce is void. */
  dropNonce(from: string, nonce: number, t: number): void {
    const i = this.byNonce.get(from + ":" + nonce);
    if (i !== undefined) this.remove(i, t, true);
  }

  positionOf(i: number, t: number, out: THREE.Vector3): THREE.Vector3 {
    const r = this.radiusAt(i, t);
    return oceanPos(this.seed[i * 4], r, this.seed[i * 4 + 1], t, this.life[i * 2], out);
  }

  private radiusAt(i: number, t: number): number {
    const k = Math.min(1, Math.max(0, (t - this.rad[i * 3 + 2]) / RAD_TIME));
    const s = k * k * (3 - 2 * k);
    return this.rad[i * 3] + (this.rad[i * 3 + 1] - this.rad[i * 3]) * s;
  }

  /** After each block: new base fee, re-rank everyone, let them drift to their new rings. */
  rerank(baseFee: number, t: number): void {
    this.baseFee = baseFee;
    const tips: number[] = [];
    for (const tx of this.txs) if (tx) {
      const e = this.effTip(tx);
      if (e >= 0) tips.push(e);
    }
    tips.sort((a, b) => b - a);
    this.ranked = Float64Array.from(tips);
    for (let i = 0; i < OCEAN_CAP; i++) {
      const tx = this.txs[i];
      if (!tx) continue;
      const cur = this.radiusAt(i, t);
      const r = this.targetR(tx);
      this.rad[i * 3] = cur;
      this.rad[i * 3 + 1] = r;
      this.rad[i * 3 + 2] = t + (i % 97) * 0.012;
      const e = this.effTip(tx);
      this.look[i * 4 + 3] = e < 0 ? 0.35 : 0.55 + 0.45 * (1 - r / OCEAN_R);
    }
    this.mark("rad", 0);
    this.mark("rad", OCEAN_CAP - 1);
    this.mark("look", 0);
    this.mark("look", OCEAN_CAP - 1);
  }

  /** How many waiting transactions pay a higher effective tip than this one. */
  rankOf(tx: Tx): { above: number; of: number } {
    const e = this.effTip(tx);
    let above = 0;
    for (const o of this.txs) if (o && this.effTip(o) > e) above++;
    return { above, of: this.count };
  }

  /** Nearest light to a screen point, or -1. */
  pick(sx: number, sy: number, camera: THREE.Camera, w: number, h: number, t: number, maxPx = 18): number {
    const v = new THREE.Vector3();
    let best = -1;
    let bestD = maxPx * maxPx;
    let bestZ = Infinity;
    for (let i = 0; i < OCEAN_CAP; i++) {
      if (!this.txs[i]) continue;
      this.positionOf(i, t, v);
      v.project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const dx = (v.x * 0.5 + 0.5) * w - sx;
      const dy = (-v.y * 0.5 + 0.5) * h - sy;
      const d = dx * dx + dy * dy;
      if (d < bestD - 4 || (d < bestD + 4 && v.z < bestZ)) {
        bestD = Math.min(bestD, d);
        bestZ = v.z;
        best = i;
      }
    }
    return best;
  }

  /** The best few candidates for following a life, best first. */
  candidates(t: number, n: number, minAge = 0.3): number[] {
    const out: { i: number; s: number }[] = [];
    const now = Date.now();
    for (let i = 0; i < OCEAN_CAP; i++) {
      const tx = this.txs[i];
      if (!tx || tx.maxFee < this.baseFee) continue;
      const age = (now - tx.seen) / 1000;
      if (age < minAge || age > 8) continue;
      out.push({ i, s: 1 - this.radiusAt(i, t) / OCEAN_R });
    }
    return out.sort((a, b) => b.s - a.s).slice(0, n).map((e) => e.i);
  }

  /** Best candidates for following a life: fresh, paying well, likely in the next block. */
  likelyNext(t: number, minAge = 0.3): number {
    let best = -1;
    let bestScore = -1;
    const now = Date.now();
    for (let i = 0; i < OCEAN_CAP; i++) {
      const tx = this.txs[i];
      if (!tx) continue;
      const age = (now - tx.seen) / 1000;
      if (age < minAge || age > 6) continue;
      const r = this.radiusAt(i, t);
      const score = 1 - r / OCEAN_R + (tx.type === 2 ? 0.05 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  flush(t: number): void {
    while (this.cooling.length && this.cooling[0].at <= t) this.free.push(this.cooling.shift()!.i);
    const up = (attr: THREE.BufferAttribute, key: keyof Ocean["dirty"], size: number) => {
      const d = this.dirty[key];
      if (d[1] < 0) return;
      attr.clearUpdateRanges();
      attr.addUpdateRange(d[0] * size, (d[1] - d[0] + 1) * size);
      attr.needsUpdate = true;
      d[0] = 1e9;
      d[1] = -1;
    };
    up(this.aSeed, "seed", 4);
    up(this.aRad, "rad", 3);
    up(this.aLook, "look", 4);
    up(this.aLife, "life", 2);
  }
}

const OCEAN_VS = /* glsl */ `
  attribute float aIdx;
  attribute vec4 aSeed;
  attribute vec3 aRad;
  attribute vec4 aLook;
  attribute vec2 aLife;
  uniform float uTime, uPixel, uHover, uFocus, uDim;
  varying vec3 vC;
  varying float vA;
  varying float vCore;
  void main() {
    float t = uTime;
    float k = clamp((t - aRad.z) / ${RAD_TIME.toFixed(1)}, 0.0, 1.0);
    k = k * k * (3.0 - 2.0 * k);
    float r = mix(aRad.x, aRad.y, k);
    float omega = 0.010 * (55.0 / (r + 55.0));
    float a = aSeed.x + t * omega;
    float x = cos(a) * r;
    float z = sin(a) * r;
    float y = 1.1 * sin(0.045 * x + 0.6 * t) + 0.8 * sin(0.06 * z - 0.45 * t + 1.3) + 0.5 * sin(0.03 * (x + z) + 0.3 * t);
    y = y * (0.35 + 0.65 * min(1.0, r / 40.0)) + aSeed.y;
    float age = t - aLife.x;
    float birth = 0.0;
    if (age < 1.6) { float b = 1.0 - age / 1.6; y += 9.0 * b * b; birth = b; }
    float alive = step(aLife.x, t) * (1.0 - smoothstep(aLife.y, aLife.y + 1.2, t));
    vec4 mv = modelViewMatrix * vec4(x, y, z, 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = 0.82 + 0.18 * sin(t * 1.7 + aSeed.z);
    float hot = (aIdx == uHover || aIdx == uFocus) ? 1.0 : 0.0;
    float size = (1.25 + aSeed.w * 0.9) * (1.0 + birth * 1.5 + hot * 2.2);
    float dist = -mv.z;
    gl_PointSize = clamp(size * uPixel * 300.0 / dist, 1.6, 64.0);
    // very far points get dimmer instead of sub-pixel
    float fade = smoothstep(900.0, 250.0, dist);
    vC = aLook.rgb * (0.55 + 0.45 * aLook.a) + vec3(birth * 0.8 + hot * 0.9);
    vA = alive * aLook.a * tw * fade * mix(uDim, 1.0, hot) * (1.0 + birth);
    vCore = 0.5 + 0.5 * aLook.a + hot;
    if (alive <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const OCEAN_FS = /* glsl */ `
  varying vec3 vC;
  varying float vA;
  varying float vCore;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = dot(q, q) * 4.0;
    float halo = exp(-d * 3.2) * 0.55;
    float core = exp(-d * 26.0) * vCore;
    float a = (halo + core) * vA;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vC * a + vec3(core * vA * 0.35), 1.0);
  }`;

/** A faint luminous floor under the lights: depth, and the glow of the heart. */
function makeFloor(): THREE.Mesh {
  const g = new THREE.CircleGeometry(OCEAN_R * 1.5, 96);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uPulse: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      uniform float uTime, uPulse;
      void main() {
        float r = length(vP) / ${OCEAN_R.toFixed(1)};
        float heart = exp(-r * r * 40.0) * 0.09 + exp(-r * r * 4.0) * 0.025;
        float body = smoothstep(1.25, 0.2, r) * 0.022;
        // slow interference ripples, barely there
        float rip = sin(length(vP) * 0.16 - uTime * 0.7) * sin(atan(vP.y, vP.x) * 6.0 + uTime * 0.05);
        body *= 0.8 + 0.2 * rip;
        // the seal's shock ring travels outward
        float ring = exp(-pow((r - uPulse * 1.5) * 90.0, 2.0)) * pow(1.0 - uPulse, 1.5) * 0.22 + exp(-pow((r - uPulse * 1.2) * 60.0, 2.0)) * pow(1.0 - uPulse, 2.0) * 0.08;
        vec3 c = vec3(0.25, 0.55, 0.9) * body + vec3(0.9, 0.75, 0.5) * heart + vec3(0.6, 0.8, 1.0) * ring;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.position.y = -4.5;
  mesh.renderOrder = 1;
  return mesh;
}
