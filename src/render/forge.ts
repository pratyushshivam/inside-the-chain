/**
 * The forge. When a block arrives, its real transactions are pulled out of
 * the ocean in the order the block lists them and gather into a crystal that
 * grows from its core outward (the first transactions of a block sit at the
 * heart). Transactions we never saw pending (sent privately to builders) come
 * in from the dark instead. Then the crystal is sealed with a flash and folds
 * into the block's slab, ready to dock.
 */
import * as THREE from "three";
import { CHAIN_Y, FORGE_Z, slabCell } from "../config.ts";
import { hashUnit } from "../data/parse.ts";
import { kindOf, type Block, type Tx } from "../data/types.ts";
import { KIND_RGB } from "./palette.ts";
import { U } from "./stage.ts";

const MAX = 2400;
export const FORGE_POS = new THREE.Vector3(0, CHAIN_Y, FORGE_Z);

/** Lattice points of an upright bipyramid crystal, sorted core first. */
const LATTICE: Float32Array = (() => {
  const pts: { x: number; y: number; z: number; n: number; a: number }[] = [];
  const R = 9;
  for (let x = -R; x <= R; x++)
    for (let y = -R * 2; y <= R * 2; y++)
      for (let z = -R; z <= R; z++) {
        if (((x + y + z) & 1) !== 0) continue; // face-centred cubic
        const n = (Math.abs(x) + Math.abs(z)) + Math.abs(y) / 1.75;
        pts.push({ x, y, z, n, a: Math.atan2(z, x) + y * 0.01 });
      }
  pts.sort((p, q) => p.n - q.n || p.a - q.a);
  const out = new Float32Array(Math.min(pts.length, MAX) * 4);
  for (let i = 0; i < out.length / 4; i++) out.set([pts[i].x, pts[i].y, pts[i].z, pts[i].n], i * 4);
  return out;
})();
const GEM_PITCH = 0.52;

export interface ForgeEvents {
  /** The crystal is sealed (flash). */
  onSeal(b: Block): void;
  /** Folded into its slab, hand it to the chain. */
  onDock(b: Block): void;
}

interface Run {
  block: Block;
  t0: number;
  n: number;
  private: number;
  speed: number;
  sealed: boolean;
  docked: boolean;
  /** Phase times relative to t0 (before speed). */
  sealAt: number;
  foldAt: number;
  doneAt: number;
  gemSize: number;
}

export class Forge {
  readonly group = new THREE.Group();
  private geo: THREE.InstancedBufferGeometry;
  private trailGeo: THREE.InstancedBufferGeometry;
  private mesh: THREE.Mesh;
  private trails: THREE.LineSegments;
  private shell: THREE.Mesh;
  private shellEdges: THREE.LineSegments;
  private start = new Float32Array(MAX * 3);
  private gem = new Float32Array(MAX * 3);
  private slab = new Float32Array(MAX * 3);
  private time = new Float32Array(MAX * 2);
  private col = new Float32Array(MAX * 4);
  private attrs: THREE.InstancedBufferAttribute[] = [];
  readonly uniforms = {
    uTime: U.uTime,
    uLocal: { value: 0 },
    uMorph: { value: 0 },
    uRot: { value: 0 },
    uSeal: { value: 0 },
    uAlpha: { value: 1 },
    uCenter: { value: FORGE_POS.clone() },
    uFocus: { value: -1 },
  };
  run: Run | null = null;
  private queue: Block[] = [];
  /** For each cell: its transaction (for picking and POV). */
  cells: Tx[] = [];
  private shellMat: THREE.ShaderMaterial;
  private edgeMat: THREE.ShaderMaterial;

  constructor(private ev: ForgeEvents) {
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = box.index;
    this.geo.setAttribute("position", box.getAttribute("position"));
    this.geo.setAttribute("normal", box.getAttribute("normal"));
    const mk = (arr: Float32Array, size: number) => {
      const a = new THREE.InstancedBufferAttribute(arr, size).setUsage(THREE.DynamicDrawUsage);
      this.attrs.push(a);
      return a;
    };
    const aStart = mk(this.start, 3);
    const aGem = mk(this.gem, 3);
    const aSlab = mk(this.slab, 3);
    const aTime = mk(this.time, 2);
    const aCol = mk(this.col, 4);
    for (const [k, a] of [["aStart", aStart], ["aGem", aGem], ["aSlab", aSlab], ["aTime", aTime], ["aCol", aCol]] as const) this.geo.setAttribute(k, a);
    this.geo.instanceCount = 0;
    const idx = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) idx[i] = i;
    const aIdx = new THREE.InstancedBufferAttribute(idx, 1);
    this.geo.setAttribute("aIdx", aIdx);

    const cellMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: CELL_VS,
      fragmentShader: CELL_FS,
      transparent: true,
      depthWrite: true,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, cellMat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;

    // Threads of light from where each transaction left to where it is now.
    this.trailGeo = new THREE.InstancedBufferGeometry();
    this.trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0]), 3));
    for (const [k, a] of [["aStart", aStart], ["aGem", aGem], ["aSlab", aSlab], ["aTime", aTime], ["aCol", aCol], ["aIdx", aIdx]] as const) this.trailGeo.setAttribute(k, a);
    this.trailGeo.instanceCount = 0;
    const trailMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: TRAIL_VS,
      fragmentShader: TRAIL_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trails = new THREE.LineSegments(this.trailGeo, trailMat);
    this.trails.frustumCulled = false;
    this.trails.renderOrder = 3;

    // The crystal's glass.
    const gemGeo = new THREE.OctahedronGeometry(1, 0);
    gemGeo.scale(1, 1.75, 1);
    this.shellMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uSeal: this.uniforms.uSeal, uGrow: { value: 0 }, uAlpha: { value: 1 } },
      vertexShader: SHELL_VS,
      fragmentShader: SHELL_FS,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.shell = new THREE.Mesh(gemGeo, this.shellMat);
    this.shell.renderOrder = 5;
    this.edgeMat = new THREE.ShaderMaterial({
      uniforms: { uSeal: this.uniforms.uSeal, uGrow: this.shellMat.uniforms.uGrow, uAlpha: this.shellMat.uniforms.uAlpha },
      vertexShader: EDGE_VS,
      fragmentShader: EDGE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shellEdges = new THREE.LineSegments(new THREE.EdgesGeometry(gemGeo), this.edgeMat);
    this.shellEdges.renderOrder = 6;
    this.shell.position.copy(FORGE_POS);
    this.shellEdges.position.copy(FORGE_POS);
    this.group.add(this.mesh, this.trails, this.shell, this.shellEdges);
    this.shell.visible = this.shellEdges.visible = false;
  }

  get busy(): boolean {
    return !!this.run;
  }

  /**
   * Start forming a block. `takeFromOcean` returns the world position of a
   * transaction if it is waiting in the ocean (and takes it out), or null.
   */
  begin(block: Block, t: number, takeFromOcean: (tx: Tx, t: number, out: THREE.Vector3) => boolean): void {
    if (this.run && !this.run.docked) {
      // A block is still forming: finish it quickly, then start this one.
      this.queue.push(block);
      this.run.speed = 4;
      return;
    }
    const txs = (block.txs ?? []).slice(0, MAX);
    const n = txs.length;
    this.cells = txs;
    const p = new THREE.Vector3();
    const slabP = { x: 0, y: 0, z: 0 };
    let priv = 0;
    const launchSpan = 2.6;
    let maxN = 1;
    for (let i = 0; i < n; i++) maxN = Math.max(maxN, LATTICE[i * 4 + 3]);
    for (let i = 0; i < n; i++) {
      const tx = txs[i];
      const delay = (i / Math.max(1, n)) * launchSpan + hashUnit(tx.hash, 40) * 0.25;
      const launch = t + delay;
      if (!takeFromOcean(tx, launch, p)) {
        // never seen in the public mempool: arrives from the dark
        priv++;
        const u = hashUnit(tx.hash, 4) * Math.PI * 2;
        const v = hashUnit(tx.hash, 12) * 0.9 - 0.25;
        const R = 230;
        p.set(Math.cos(u) * Math.cos(v) * R, CHAIN_Y + Math.sin(v) * R * 0.6, Math.sin(u) * Math.cos(v) * R - 40);
      }
      this.start.set([p.x, p.y, p.z], i * 3);
      this.gem.set([LATTICE[i * 4] * GEM_PITCH, LATTICE[i * 4 + 1] * GEM_PITCH, LATTICE[i * 4 + 2] * GEM_PITCH], i * 3);
      slabCell(i, n, slabP);
      this.slab.set([slabP.x, slabP.y, slabP.z], i * 3);
      const dist = p.distanceTo(FORGE_POS);
      this.time.set([delay, 1.3 + dist * 0.0045], i * 2);
      const k = KIND_RGB[kindOf(tx)];
      const share = block.gasUsed > 0 ? tx.gas / block.gasUsed : 0;
      this.col.set([k[0], k[1], k[2], 0.3 + Math.min(0.6, Math.sqrt(share) * 3)], i * 4);
    }
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.needsUpdate = true;
    }
    this.geo.instanceCount = n;
    this.trailGeo.instanceCount = n;
    const lastArrive = n ? Math.max(...Array.from({ length: n }, (_, i) => this.time[i * 2] + this.time[i * 2 + 1])) : 0.5;
    const sealAt = Math.max(2.2, lastArrive + 0.35);
    // Crystal size: the outermost lattice shell used.
    const gemSize = (maxN + 0.9) * GEM_PITCH;
    this.run = { block, t0: t, n, private: priv, speed: 1, sealed: false, docked: false, sealAt, foldAt: sealAt + 0.9, doneAt: sealAt + 2.5, gemSize };
    this.uniforms.uLocal.value = 0;
    this.uniforms.uMorph.value = 0;
    this.uniforms.uSeal.value = 0;
    this.uniforms.uAlpha.value = 1;
    this.shell.visible = this.shellEdges.visible = true;
    this.shell.scale.setScalar(gemSize);
    this.shellEdges.scale.setScalar(gemSize);
  }

  /** Seconds into the current run, in run time. */
  get local(): number {
    return this.uniforms.uLocal.value;
  }

  update(t: number, dt: number): void {
    const r = this.run;
    if (!r) return;
    const L = (this.uniforms.uLocal.value += dt * r.speed);
    // gem slowly turns while it grows, then settles square to fold
    const turn = 0.16 * L;
    const settle = smooth((L - r.sealAt) / (r.foldAt - r.sealAt + 0.4));
    this.uniforms.uRot.value = turn * (1 - settle) + Math.round(turn / (Math.PI / 2)) * (Math.PI / 2) * settle;
    if (settle >= 1) this.uniforms.uRot.value = 0;
    // shell grows with the crystal
    const grow = smooth(L / Math.max(0.5, r.sealAt - 0.1));
    this.shellMat.uniforms.uGrow.value = grow;
    this.shell.rotation.y = this.shellEdges.rotation.y = this.uniforms.uRot.value;
    if (!r.sealed && L >= r.sealAt) {
      r.sealed = true;
      this.ev.onSeal(r.block);
    }
    const sealK = r.sealed ? Math.exp(-(L - r.sealAt) * 2.2) : 0;
    this.uniforms.uSeal.value = sealK;
    const morph = smooth((L - r.foldAt) / (r.doneAt - r.foldAt - 0.6));
    this.uniforms.uMorph.value = morph;
    const shellFade = 1 - smooth((L - r.foldAt) / 0.7);
    this.shellMat.uniforms.uAlpha.value = shellFade;
    this.shell.visible = this.shellEdges.visible = shellFade > 0.01;
    if (!r.docked && L >= r.doneAt) {
      r.docked = true;
      this.ev.onDock(r.block);
      this.geo.instanceCount = 0;
      this.trailGeo.instanceCount = 0;
      this.run = null;
      const next = this.queue.shift();
      if (next) this.pendingNext = next;
    }
    void t;
  }

  /** A block that waited for the previous one to finish. */
  pendingNext: Block | null = null;

  set focus(i: number) {
    this.uniforms.uFocus.value = i;
  }

  /** World position of cell i right now (CPU copy of the shader path). */
  cellWorld(i: number, out: THREE.Vector3): THREE.Vector3 {
    const r = this.run;
    if (!r) return out.copy(FORGE_POS);
    const L = this.uniforms.uLocal.value;
    const a = this.time[i * 2];
    const d = this.time[i * 2 + 1];
    const k = Math.min(1, Math.max(0, (L - a) / d));
    const rot = this.uniforms.uRot.value;
    const gx = this.gem[i * 3], gy = this.gem[i * 3 + 1], gz = this.gem[i * 3 + 2];
    const c = Math.cos(rot), s = Math.sin(rot);
    const gem = new THREE.Vector3(gx * c + gz * s, gy, -gx * s + gz * c).add(FORGE_POS);
    const slab = new THREE.Vector3(this.slab[i * 3], this.slab[i * 3 + 1], this.slab[i * 3 + 2]).add(FORGE_POS);
    const home = gem.lerp(slab, this.uniforms.uMorph.value);
    if (k >= 1) return out.copy(home);
    const st = new THREE.Vector3(this.start[i * 3], this.start[i * 3 + 1], this.start[i * 3 + 2]);
    if (L < a) return out.copy(st);
    const e = ease(k);
    const mid = st.clone().lerp(home, 0.5);
    mid.y += 14 + st.distanceTo(home) * 0.12;
    // quadratic bezier
    const p1 = st.lerp(mid, e);
    const p2 = mid.clone().lerp(home, e);
    return out.copy(p1.lerp(p2, e));
  }

  /** Pick a cell on screen. */
  pick(sx: number, sy: number, camera: THREE.Camera, w: number, h: number, maxPx = 14): number {
    if (!this.run) return -1;
    const v = new THREE.Vector3();
    let best = -1;
    let bestD = maxPx * maxPx;
    for (let i = 0; i < this.run.n; i++) {
      this.cellWorld(i, v).project(camera);
      if (v.z > 1) continue;
      const dx = (v.x * 0.5 + 0.5) * w - sx;
      const dy = (-v.y * 0.5 + 0.5) * h - sy;
      const dd = dx * dx + dy * dy;
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    }
    return best;
  }
}

function smooth(x: number): number {
  const k = Math.min(1, Math.max(0, x));
  return k * k * (3 - 2 * k);
}
function ease(k: number): number {
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

const PATH = /* glsl */ `
  attribute vec3 aStart; attribute vec3 aGem; attribute vec3 aSlab; attribute vec2 aTime; attribute vec4 aCol; attribute float aIdx;
  uniform float uLocal, uMorph, uRot, uSeal, uAlpha, uFocus, uTime;
  uniform vec3 uCenter;
  float easeC(float k){ return k < 0.5 ? 4.0*k*k*k : 1.0 - pow(-2.0*k + 2.0, 3.0) / 2.0; }
  vec3 homeOf() {
    float c = cos(uRot), s = sin(uRot);
    vec3 g = vec3(aGem.x * c + aGem.z * s, aGem.y, -aGem.x * s + aGem.z * c) + uCenter;
    return mix(g, aSlab + uCenter, uMorph);
  }
  vec3 pathAt(float L) {
    vec3 home = homeOf();
    float k = clamp((L - aTime.x) / aTime.y, 0.0, 1.0);
    if (k >= 1.0) return home;
    float e = easeC(k);
    vec3 mid = mix(aStart, home, 0.5);
    mid.y += 14.0 + distance(aStart, home) * 0.12;
    vec3 p1 = mix(aStart, mid, e);
    vec3 p2 = mix(mid, home, e);
    return mix(p1, p2, e);
  }
`;

const CELL_VS = /* glsl */ `
  ${PATH}
  varying vec3 vC; varying float vA; varying vec3 vN; varying vec3 vV;
  void main() {
    float k = clamp((uLocal - aTime.x) / aTime.y, 0.0, 1.0);
    float started = step(aTime.x, uLocal);
    vec3 p = pathAt(uLocal);
    float size = mix(0.3, 0.21, uMorph) * (k < 1.0 ? 0.75 : 1.0);
    float arrive = exp(-max(0.0, uLocal - aTime.x - aTime.y) * 5.0) * step(1.0, k);
    size *= 1.0 + arrive * 0.6;
    float hot = aIdx == uFocus ? 1.0 : 0.0;
    size *= 1.0 + hot * 0.8;
    vec4 mv = modelViewMatrix * vec4(p + position * size, 1.0);
    gl_Position = projectionMatrix * mv;
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    vC = aCol.rgb * aCol.a + vec3(arrive * 0.5 + uSeal * 0.9 + hot * 1.2);
    vA = started * uAlpha * (0.35 + 0.65 * smoothstep(3.0, 45.0, -mv.z));
    if (started < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const CELL_FS = /* glsl */ `
  varying vec3 vC; varying float vA; varying vec3 vN; varying vec3 vV;
  void main() {
    float f = 1.0 - abs(dot(vN, vV));
    vec3 c = vC * (0.3 + 1.2 * f * f * f);
    gl_FragColor = vec4(c * vA, 1.0);
  }`;

const TRAIL_VS = /* glsl */ `
  ${PATH}
  varying float vA; varying vec3 vC;
  void main() {
    // x = 0: the tail (a moment behind), x = 1: the head
    float lag = mix(0.42, 0.0, position.x);
    float L = uLocal - lag;
    float kHead = clamp((uLocal - aTime.x) / aTime.y, 0.0, 1.0);
    vec3 p = pathAt(max(L, aTime.x));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    float travelling = step(aTime.x, uLocal) * (1.0 - step(1.0, kHead));
    vA = travelling * mix(0.0, 1.0, position.x) * uAlpha;
    vC = aCol.rgb;
    if (travelling < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const TRAIL_FS = /* glsl */ `
  varying float vA; varying vec3 vC;
  void main() { gl_FragColor = vec4(vC * vA * 0.9, 1.0); }`;

const SHELL_VS = /* glsl */ `
  uniform float uGrow;
  varying vec3 vN; varying vec3 vV; varying vec3 vL;
  void main() {
    vec3 p = position * (0.15 + 0.85 * uGrow);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    vL = position;
  }`;

const SHELL_FS = /* glsl */ `
  uniform float uSeal, uAlpha, uTime, uGrow;
  varying vec3 vN; varying vec3 vV; varying vec3 vL;
  void main() {
    float f = pow(1.0 - abs(dot(vN, vV)), 2.5);
    float sweep = exp(-pow(fract(vL.y * 0.18 - uTime * 0.12) - 0.5, 2.0) * 60.0) * 0.25;
    vec3 c = vec3(0.35, 0.6, 1.0) * (0.035 + f * 0.22 + sweep * f) + vec3(1.0, 0.97, 0.9) * uSeal * (0.25 + f);
    gl_FragColor = vec4(c * uAlpha * uGrow, 1.0);
  }`;

const EDGE_VS = /* glsl */ `
  uniform float uGrow;
  void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (0.15 + 0.85 * uGrow), 1.0); }`;

const EDGE_FS = /* glsl */ `
  uniform float uSeal, uAlpha, uGrow;
  void main() {
    vec3 c = vec3(0.55, 0.78, 1.0) * 0.55 + vec3(1.0) * uSeal * 2.0;
    gl_FragColor = vec4(c * uAlpha * uGrow, 1.0);
  }`;
