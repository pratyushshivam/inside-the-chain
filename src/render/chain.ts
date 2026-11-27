/**
 * The chain: an endless bridge of sealed blocks, from the forge back to
 * genesis. Three levels of detail around the focus block:
 *   near (±NEAR_RANGE)  every transaction as a cell, from the real block
 *   mid  (±MID_RANGE)   one glass slab per block, sized from the summaries
 *   far                 a single ribbon, one segment per 1,000 blocks,
 *                       its distance compressed so all 26M blocks fit in view
 * All placement is relative to the focus block, so precision holds at any depth.
 */
import * as THREE from "three";
import {
  CHAIN_Y, FAR_END, FORKS, HEAD_Z, arcOffset, MERGE_BLOCK, MID_RANGE, NEAR_RANGE, SLAB_D, SLAB_W, SPACING, compress, slabCell, slabHeight,
} from "../config.ts";
import { hashUnit } from "../data/parse.ts";
import { SUM_STRIDE, type Summaries } from "../data/summaries.ts";
import { kindOf, type Block } from "../data/types.ts";
import { KIND_RGB } from "./palette.ts";
import { U } from "./stage.ts";

const NEAR_CELLS = 70000;
/** Brightest wins instead of adding up: a line of blocks seen end-on stays a line. */
const MAX_BLEND = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.MaxEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
} as const;
const NEAR_SLABS = NEAR_RANGE * 2 + 1;
const SUM_W = 256;

export class Chain {
  readonly group = new THREE.Group();
  /** Focus block (fractional). */
  focus = 0;
  /** Highest block drawn (blocks above are not yet docked). */
  headVisible = 0;
  private blocks = new Map<number, Block>();
  private sumTex: THREE.DataTexture;
  private sumReady = false;
  private shared = {
    uTime: U.uTime,
    uFocusSeg: { value: 0 },
    uFocusRem: { value: 0 },
    uHead: { value: 0 },
    uSum: { value: null as THREE.DataTexture | null },
    uSumCount: { value: 1 },
    uHasSum: { value: 0 },
    uSelN: { value: -1 },
    uZ0: { value: HEAD_Z },
    uFlash: { value: 0 },
    uPulseAt: { value: -100 },
  };
  private midMesh: THREE.Mesh;
  private nearGlass: THREE.Mesh;
  private nearGlassGeo: THREE.InstancedBufferGeometry;
  private nearRel = new Float32Array(NEAR_SLABS);
  private nearH = new Float32Array(NEAR_SLABS * 2);
  private cellGeo: THREE.InstancedBufferGeometry;
  private cellRel = new Float32Array(NEAR_CELLS);
  private cellPos = new Float32Array(NEAR_CELLS * 3);
  private cellCol = new Float32Array(NEAR_CELLS * 4);
  private cellIdx = new Float32Array(NEAR_CELLS);
  private cellUniforms = { ...this.shared, uBaseDelta: { value: 0 }, uCellBase: { value: 0 }, uFocusCell: { value: -1 }, uFocusCellN: { value: -1 } };
  private cellBase = 0;
  private cellIndex: { n: number; start: number; count: number }[] = [];
  private ribbon: THREE.Mesh;
  private gates: { n: number; mesh: THREE.Mesh; name: string; note: string }[] = [];
  private nearDirty = true;
  private nearBuiltAt = -1;
  private nearWindow = [0, -1];

  constructor() {
    this.sumTex = new THREE.DataTexture(new Float32Array(SUM_W * 4 * 4), SUM_W, 4, THREE.RGBAFormat, THREE.FloatType);
    this.shared.uSum.value = this.sumTex;

    // mid slabs: one instance per relative offset, everything else on the GPU
    const box = new THREE.BoxGeometry(1, 1, 1);
    const midGeo = new THREE.InstancedBufferGeometry();
    midGeo.index = box.index;
    midGeo.setAttribute("position", box.getAttribute("position"));
    const rel = new Float32Array(MID_RANGE * 2 + 1);
    for (let i = 0; i < rel.length; i++) rel[i] = i - MID_RANGE;
    midGeo.setAttribute("aRel", new THREE.InstancedBufferAttribute(rel, 1));
    midGeo.setAttribute("aH", new THREE.InstancedBufferAttribute(new Float32Array(rel.length * 2), 2));
    midGeo.instanceCount = rel.length;
    this.midMesh = new THREE.Mesh(midGeo, this.glassMaterial(false));
    this.midMesh.frustumCulled = false;
    this.midMesh.renderOrder = 7;

    // near slabs with their exact height
    this.nearGlassGeo = new THREE.InstancedBufferGeometry();
    this.nearGlassGeo.index = box.index;
    this.nearGlassGeo.setAttribute("position", box.getAttribute("position"));
    this.nearGlassGeo.setAttribute("aRel", new THREE.InstancedBufferAttribute(this.nearRel, 1).setUsage(THREE.DynamicDrawUsage));
    this.nearGlassGeo.setAttribute("aH", new THREE.InstancedBufferAttribute(this.nearH, 2).setUsage(THREE.DynamicDrawUsage));
    this.nearGlassGeo.instanceCount = 0;
    this.nearGlass = new THREE.Mesh(this.nearGlassGeo, this.glassMaterial(true));
    this.nearGlass.frustumCulled = false;
    this.nearGlass.renderOrder = 7;

    // near cells
    const cbox = new THREE.BoxGeometry(1, 1, 1);
    this.cellGeo = new THREE.InstancedBufferGeometry();
    this.cellGeo.index = cbox.index;
    this.cellGeo.setAttribute("position", cbox.getAttribute("position"));
    this.cellGeo.setAttribute("normal", cbox.getAttribute("normal"));
    this.cellGeo.setAttribute("aRel", new THREE.InstancedBufferAttribute(this.cellRel, 1).setUsage(THREE.DynamicDrawUsage));
    this.cellGeo.setAttribute("aLocal", new THREE.InstancedBufferAttribute(this.cellPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.cellGeo.setAttribute("aCol", new THREE.InstancedBufferAttribute(this.cellCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.cellGeo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(this.cellIdx, 1).setUsage(THREE.DynamicDrawUsage));
    this.cellGeo.instanceCount = 0;
    const cellMesh = new THREE.Mesh(
      this.cellGeo,
      new THREE.ShaderMaterial({
        uniforms: this.cellUniforms,
        vertexShader: CELL_VS,
        fragmentShader: CELL_FS,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    cellMesh.frustumCulled = false;
    cellMesh.renderOrder = 6;

    this.ribbon = this.makeRibbon(1);
    // the links: each block holds its parent's hash; drawn as a beam to the block behind it
    const lbox = new THREE.BoxGeometry(1, 1, 1);
    const linkGeo = new THREE.InstancedBufferGeometry();
    linkGeo.index = lbox.index;
    linkGeo.setAttribute("position", lbox.getAttribute("position"));
    linkGeo.setAttribute("aRel", midGeo.getAttribute("aRel"));
    linkGeo.instanceCount = rel.length;
    const links = new THREE.Mesh(
      linkGeo,
      new THREE.ShaderMaterial({
        uniforms: this.shared,
        vertexShader: LINK_VS,
        fragmentShader: LINK_FS,
        transparent: true,
        depthWrite: false,
        ...MAX_BLEND,
      }),
    );
    links.frustumCulled = false;
    links.renderOrder = 6;
    this.group.add(this.ribbon, links, this.midMesh, this.nearGlass, cellMesh);

    for (const f of FORKS) {
      const g = new THREE.TorusGeometry(f.n === 0 ? 7 : 9.5, f.n === 0 ? 0.22 : 0.09, 8, 96);
      const m = new THREE.Mesh(
        g,
        new THREE.ShaderMaterial({
          uniforms: { uA: { value: 1 }, uC: { value: new THREE.Color(f.n < MERGE_BLOCK ? 0xffc27a : 0x9fd4ff) } },
          vertexShader: `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          fragmentShader: `uniform float uA; uniform vec3 uC; void main(){ gl_FragColor = vec4(uC * uA, 1.0); }`,
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      m.renderOrder = 0;
      m.frustumCulled = false;
      this.group.add(m);
      this.gates.push({ n: f.n, mesh: m, name: f.name, note: f.note });
    }
  }

  setSummaries(s: Summaries): void {
    const rows = Math.ceil(s.segments / SUM_W);
    const tex = new Float32Array(SUM_W * rows * 4);
    for (let k = 0; k < s.segments; k++) {
      const o = k * SUM_STRIDE;
      const gu = s.data[o + 1], gl = s.data[o + 2], tx = s.data[o + 3], bf = s.data[o + 4], blob = s.data[o + 6];
      tex.set([gl > 0 ? gu / gl : 0, tx, bf, blob / 131072], k * 4);
    }
    this.sumTex.dispose();
    this.sumTex = new THREE.DataTexture(tex, SUM_W, rows, THREE.RGBAFormat, THREE.FloatType);
    this.sumTex.needsUpdate = true;
    this.shared.uSum.value = this.sumTex;
    this.shared.uSumCount.value = s.segments;
    this.shared.uHasSum.value = 1;
    this.sumReady = true;
    // the far ribbon needs one strip vertex pair per segment
    this.group.remove(this.ribbon);
    this.ribbon.geometry.dispose();
    this.ribbon = this.makeRibbon(s.segments);
    this.group.add(this.ribbon);
  }

  get hasSummaries(): boolean {
    return this.sumReady;
  }

  /** Remember a block's data (live, or fetched as history). */
  addBlock(b: Block): void {
    const had = this.blocks.get(b.number);
    if (had && had.txs && !b.txs) return;
    this.blocks.set(b.number, b);
    if (Math.abs(b.number - this.focus) <= NEAR_RANGE + 2) this.nearDirty = true;
    if (this.blocks.size > 3000) {
      // forget the ones furthest from where we are
      const far = [...this.blocks.keys()].sort((a, c) => Math.abs(c - this.focus) - Math.abs(a - this.focus)).slice(0, 500);
      for (const n of far) this.blocks.delete(n);
    }
  }

  block(n: number): Block | undefined {
    return this.blocks.get(n);
  }

  /** Block numbers in the near window still missing data. */
  missingNear(): number[] {
    const f = Math.round(this.focus);
    const out: number[] = [];
    for (let d = 0; d <= NEAR_RANGE; d++) {
      for (const n of d === 0 ? [f] : [f - d, f + d]) {
        if (n >= 0 && n <= this.headVisible && !this.blocks.has(n)) out.push(n);
      }
    }
    return out;
  }

  /** World z of block n for the current focus. */
  zOf(n: number): number {
    return HEAD_Z + compress(n - this.focus) * SPACING;
  }

  select(n: number, cell = -1): void {
    this.shared.uSelN.value = n;
    this.cellUniforms.uFocusCellN.value = n;
    this.cellUniforms.uFocusCell.value = cell;
  }

  /** A pulse of light runs back down the links from the head (a block just docked). */
  pulse(t: number): void {
    this.shared.uPulseAt.value = t;
  }

  flash(v: number): void {
    this.shared.uFlash.value = v;
  }

  update(t: number, dt: number, moving: boolean): void {
    void dt;
    const f = this.focus;
    const seg = Math.floor(f / 1000);
    this.shared.uFocusSeg.value = seg;
    this.shared.uFocusRem.value = f - seg * 1000;
    this.shared.uHead.value = this.headVisible;
    // near cells: rebuild when the window moves a block, or new data lands
    const fi = Math.round(f);
    const win = [Math.max(0, fi - NEAR_RANGE), Math.min(this.headVisible, fi + NEAR_RANGE)];
    if (win[0] !== this.nearWindow[0] || win[1] !== this.nearWindow[1]) this.nearDirty = true;
    if (this.nearDirty && (!moving || t - this.nearBuiltAt > 0.25)) this.buildNear(win, t);
    this.cellUniforms.uBaseDelta.value = f - this.cellBase;
    this.cellUniforms.uCellBase.value = this.cellBase;
    // gates
    for (const g of this.gates) {
      const d = g.n - f;
      const c = compress(d);
      const off = arcOffset(c);
      g.mesh.position.set(off.x, CHAIN_Y + off.y, HEAD_Z + c * SPACING);
      // far gates grow so they still read against the sky
      g.mesh.scale.setScalar(Math.max(1, Math.abs(c * SPACING) / 2500));
      const vis = g.n <= this.headVisible;
      g.mesh.visible = vis;
      (g.mesh.material as THREE.ShaderMaterial).uniforms.uA.value = Math.abs(d) < 2 ? 1.4 : 0.85;
    }
  }

  /** Gates (forks) with their current world position, for labels. */
  gateList(): { n: number; name: string; note: string; pos: THREE.Vector3 }[] {
    return this.gates.filter((g) => g.mesh.visible).map((g) => ({ n: g.n, name: g.name, note: g.note, pos: g.mesh.position }));
  }

  private buildNear(win: number[], t: number): void {
    this.nearDirty = false;
    this.nearBuiltAt = t;
    this.nearWindow = win;
    const base = Math.round(this.focus);
    this.cellBase = base;
    let c = 0;
    let s = 0;
    this.cellIndex = [];
    const p = { x: 0, y: 0, z: 0 };
    for (let n = win[0]; n <= win[1]; n++) {
      const b = this.blocks.get(n);
      if (!b) continue;
      const count = b.txs ? b.txs.length : b.hashes.length;
      if (s < NEAR_SLABS) {
        this.nearRel[s] = n - base;
        this.nearH[s * 2] = slabHeight(count);
        this.nearH[s * 2 + 1] = b.gasLimit > 0 ? b.gasUsed / b.gasLimit : 0;
        s++;
      }
      const start = c;
      for (let i = 0; i < count && c < NEAR_CELLS; i++, c++) {
        slabCell(i, count, p);
        this.cellRel[c] = n - base;
        this.cellPos.set([p.x, p.y, p.z], c * 3);
        this.cellIdx[c] = i;
        if (b.txs) {
          const tx = b.txs[i];
          const k = KIND_RGB[kindOf(tx)];
          const share = b.gasUsed > 0 ? tx.gas / b.gasUsed : 0;
          this.cellCol.set([k[0], k[1], k[2], 0.5 + Math.min(0.9, Math.sqrt(share) * 4)], c * 4);
        } else {
          // only the hash is known here: a quiet tint drawn from it
          const u = hashUnit(b.hashes[i], 2);
          const pre = n < MERGE_BLOCK;
          const a = pre ? [1.0, 0.74, 0.42] : [0.5, 0.8, 1.0];
          const z = pre ? [1.0, 0.86, 0.66] : [0.72, 0.9, 1.0];
          this.cellCol.set([a[0] + (z[0] - a[0]) * u, a[1] + (z[1] - a[1]) * u, a[2] + (z[2] - a[2]) * u, 0.45 + 0.3 * hashUnit(b.hashes[i], 10)], c * 4);
        }
      }
      this.cellIndex.push({ n, start, count: c - start });
    }
    this.nearGlassGeo.instanceCount = s;
    this.cellGeo.instanceCount = c;
    for (const name of ["aRel", "aLocal", "aCol", "aIdx"]) (this.cellGeo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    for (const name of ["aRel", "aH"]) (this.nearGlassGeo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
  }

  /** World position of cell i of block n (near window only). */
  cellWorld(n: number, i: number, out: THREE.Vector3): THREE.Vector3 | null {
    const b = this.blocks.get(n);
    if (!b) return null;
    const count = b.txs ? b.txs.length : b.hashes.length;
    const p = { x: 0, y: 0, z: 0 };
    slabCell(i, count, p);
    return out.set(p.x, CHAIN_Y + p.y, this.zOf(n) + p.z);
  }

  /** Pick a near cell (block, index) or a slab (index -1) from a screen point. */
  pick(sx: number, sy: number, camera: THREE.Camera, w: number, h: number): { n: number; i: number } | null {
    const v = new THREE.Vector3();
    let best: { n: number; i: number } | null = null;
    let bestD = 12 * 12;
    const p = { x: 0, y: 0, z: 0 };
    for (const e of this.cellIndex) {
      const z0 = this.zOf(e.n);
      const b = this.blocks.get(e.n)!;
      const count = b.txs ? b.txs.length : b.hashes.length;
      for (let i = 0; i < e.count; i++) {
        slabCell(i, count, p);
        v.set(p.x, CHAIN_Y + p.y, z0 + p.z).project(camera);
        if (v.z > 1) continue;
        const dx = (v.x * 0.5 + 0.5) * w - sx;
        const dy = (-v.y * 0.5 + 0.5) * h - sy;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = { n: e.n, i };
        }
      }
    }
    if (best) return best;
    // otherwise the nearest slab centre along the mid range
    bestD = 30 * 30;
    const f = Math.round(this.focus);
    for (let d = -400; d <= 400; d++) {
      const n = f + d;
      if (n < 0 || n > this.headVisible) continue;
      v.set(0, CHAIN_Y, this.zOf(n)).project(camera);
      if (v.z > 1) continue;
      const dx = (v.x * 0.5 + 0.5) * w - sx;
      const dy = (-v.y * 0.5 + 0.5) * h - sy;
      const dd = dx * dx + dy * dy;
      if (dd < bestD) {
        bestD = dd;
        best = { n, i: -1 };
      }
    }
    return best;
  }

  private glassMaterial(exact: boolean): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { ...this.shared, uNearRange: { value: NEAR_RANGE } },
      defines: exact ? { EXACT: 1 } : {},
      vertexShader: GLASS_VS,
      fragmentShader: GLASS_FS,
      transparent: true,
      depthWrite: false,
      ...MAX_BLEND,
    });
  }

  private makeRibbon(segments: number): THREE.Mesh {
    const n = Math.max(1, segments);
    const g = new THREE.BufferGeometry();
    const seg = new Float32Array(n * 2);
    const side = new Float32Array(n * 2);
    for (let k = 0; k < n; k++) {
      seg[k * 2] = seg[k * 2 + 1] = k;
      side[k * 2] = -1;
      side[k * 2 + 1] = 1;
    }
    const idx: number[] = [];
    for (let k = 0; k < n - 1; k++) {
      const a = k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    g.setAttribute("aSeg", new THREE.BufferAttribute(seg, 1));
    g.setAttribute("aSide", new THREE.BufferAttribute(side, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.shared,
        vertexShader: RIBBON_VS,
        fragmentShader: RIBBON_FS,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        ...MAX_BLEND,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = -1;
    return m;
  }
}

const COMMON = /* glsl */ `
  uniform int uFocusSeg; uniform float uFocusRem; uniform int uHead;
  uniform sampler2D uSum; uniform int uSumCount; uniform float uHasSum;
  uniform float uZ0; uniform float uTime; uniform int uSelN; uniform float uFlash; uniform float uPulseAt;
  const float SPACING = ${SPACING.toFixed(2)};
  const float CHAIN_Y = ${CHAIN_Y.toFixed(1)};
  const float MID = ${MID_RANGE.toFixed(1)};
  const float FARK = ${(4200).toFixed(1)};
  const int MERGE = ${MERGE_BLOCK};
  vec4 summary(int n) {
    int s = clamp(n / 1000, 0, max(uSumCount - 1, 0));
    return texelFetch(uSum, ivec2(s % ${SUM_W}, s / ${SUM_W}), 0);
  }
  float compressD(float d) {
    float a = abs(d);
    if (a <= MID) return d;
    float c = MID + FARK * log(1.0 + (a - MID) / FARK);
    return d < 0.0 ? -c : c;
  }
  // GLSL twin of arcOffset in config.ts
  vec3 arcOff(float c) {
    float a = abs(c);
    if (a <= MID) return vec3(0.0);
    float e = (a - MID) * SPACING;
    float t = min(1.0, (a - MID) / (${FAR_END.toFixed(1)} - MID));
    float k = t * t * (3.0 - 2.0 * t);
    float side = c < 0.0 ? 1.0 : -1.0;
    return vec3(side * sin(t * 3.14159265) * e * 0.3, e * 0.8 * k + e * 0.07, 0.0);
  }
  vec3 eraColour(int n, float blobs) {
    vec3 pow_ = vec3(1.0, 0.66, 0.33);
    vec3 pos_ = vec3(0.5, 0.8, 1.0);
    vec3 c = n < MERGE ? pow_ : pos_;
    return mix(c, vec3(0.72, 0.58, 1.0), clamp(blobs / 6.0, 0.0, 0.6));
  }
`;

const GLASS_VS = /* glsl */ `
  ${COMMON}
  attribute float aRel;
  attribute vec2 aH;
  uniform float uNearRange;
  varying vec3 vLocal; varying vec3 vDim; varying vec3 vC; varying float vA; varying float vDist;
  void main() {
    int base = uFocusSeg * 1000 + int(floor(uFocusRem));
    float frac = fract(uFocusRem);
    int n = base + int(aRel);
    float rel = aRel - frac;
    vec4 s = summary(n);
    float txs = uHasSum > 0.5 ? s.y : 200.0;
    float fill = uHasSum > 0.5 ? s.x : 0.5;
    #ifdef EXACT
      float h = aH.x;
      fill = aH.y;
      float show = 1.0;
    #else
      float layers = max(1.0, ceil(txs / ${(24 * 8).toFixed(1)}));
      float h = layers * 0.27 + 0.28;
      // near blocks are drawn exactly by the other mesh
      float show = smoothstep(uNearRange - 2.0, uNearRange + 1.0, abs(rel));
    #endif
    if (n < 0 || n > uHead) show = 0.0;
    vec3 dim = vec3(${SLAB_W.toFixed(2)}, h, ${SLAB_D.toFixed(2)});
    vec3 p = position * dim + vec3(0.0, CHAIN_Y, uZ0 + rel * SPACING);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vLocal = position; vDim = dim;
    vDist = -mv.z;
    vC = eraColour(n, s.w) * (0.22 + 0.4 * fill);
    float sel = n == uSelN ? 1.0 : 0.0;
    vC += sel * vec3(0.6, 0.75, 1.0);
    // the newest block breathes
    float newest = n == uHead ? 0.35 + 0.25 * sin(uTime * 2.0) : 0.0;
    vC *= 1.0 + newest + uFlash * step(float(uHead - 2), float(n)) * 2.0;
    vA = show * smoothstep(MID, MID * 0.75, abs(rel)) * (0.4 + 0.6 * exp(-abs(rel) / 500.0));
    if (show <= 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const LINK_VS = /* glsl */ `
  ${COMMON}
  attribute float aRel;
  varying float vB; varying vec3 vC;
  void main() {
    int base = uFocusSeg * 1000 + int(floor(uFocusRem));
    float frac = fract(uFocusRem);
    int n = base + int(aRel);
    float rel = aRel - frac;
    float show = (n < 1 || n > uHead) ? 0.0 : 1.0;
    // from the back face of block n to the front face of block n-1
    vec3 p = position * vec3(0.06, 0.06, ${(SPACING - SLAB_D).toFixed(3)}) + vec3(0.0, CHAIN_Y, uZ0 + (rel - 0.5) * SPACING);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    // the dock pulse: travels into history at 60 blocks a second
    float since = uTime - uPulseAt;
    float d = float(uHead - n);
    float pulse = exp(-pow((d - since * 60.0) / 6.0, 2.0)) * exp(-since * 0.25);
    vC = eraColour(n, 0.0);
    vB = show * (0.35 + 2.2 * pulse) * smoothstep(MID, MID * 0.6, abs(rel)) * smoothstep(1400.0, 60.0, -mv.z);
    if (show < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const LINK_FS = /* glsl */ `
  varying float vB; varying vec3 vC;
  void main() { gl_FragColor = vec4(vC * vB, 1.0); }`;

const GLASS_FS = /* glsl */ `
  varying vec3 vLocal; varying vec3 vDim; varying vec3 vC; varying float vA; varying float vDist;
  void main() {
    vec3 e = (0.5 - abs(vLocal)) * vDim;
    // distance to the nearest edge: the second smallest of the three
    float a = min(e.x, min(e.y, e.z));
    float b = e.x + e.y + e.z - a - max(e.x, max(e.y, e.z));
    float px = vDist * 0.0016;
    float edge = exp(-b / max(0.02, px) * 1.2);
    float far = smoothstep(80.0, 600.0, vDist);
    float face = mix(0.02, 0.07, far) * smoothstep(2.0, 30.0, vDist);
    float top = step(0.499, vLocal.y) * 0.05;
    vec3 c = vC * (edge * mix(1.0, 0.3, far) + face + top);
    gl_FragColor = vec4(c * vA, 1.0);
  }`;

const CELL_VS = /* glsl */ `
  ${COMMON}
  attribute float aRel; attribute vec3 aLocal; attribute vec4 aCol; attribute float aIdx;
  uniform float uBaseDelta; uniform float uFocusCell; uniform int uFocusCellN; uniform int uCellBase;
  varying vec3 vC; varying vec3 vN; varying vec3 vV; varying float vA;
  void main() {
    float rel = aRel - uBaseDelta;
    int n = uCellBase + int(aRel);
    float hot = (aIdx == uFocusCell && n == uFocusCellN) ? 1.0 : 0.0;
    float size = 0.17 * (1.0 + hot * 1.3);
    vec3 p = aLocal + position * size + vec3(0.0, CHAIN_Y, uZ0 + rel * SPACING);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    float sel = n == uSelN ? 0.35 : 0.0;
    vC = aCol.rgb * aCol.a * 0.42 * (1.0 + sel) + vec3(hot * 1.5);
    vA = smoothstep(${(NEAR_RANGE + 0.5).toFixed(1)}, ${(NEAR_RANGE - 4).toFixed(1)}, abs(rel)) * smoothstep(900.0, 200.0, -mv.z) * (0.3 + 0.7 * smoothstep(3.0, 45.0, -mv.z));
  }`;

const CELL_FS = /* glsl */ `
  varying vec3 vC; varying vec3 vN; varying vec3 vV; varying float vA;
  void main() {
    float f = 1.0 - abs(dot(vN, vV));
    gl_FragColor = vec4(vC * (0.35 + 1.3 * f * f * f) * vA, 1.0);
  }`;

const RIBBON_VS = /* glsl */ `
  ${COMMON}
  attribute float aSeg; attribute float aSide;
  varying vec3 vC; varying float vA; varying float vEdge;
  void main() {
    int seg = int(aSeg + 0.5);
    float d = float(seg - uFocusSeg) * 1000.0 + 500.0 - uFocusRem;
    int n = seg * 1000 + 500;
    vec4 s = summary(n);
    float txs = s.y;
    float z = uZ0 + compressD(d) * SPACING;
    vec3 centre = vec3(0.0, CHAIN_Y, z) + arcOff(compressD(d));
    // a ribbon that always turns its face to the eye
    vec3 toCam = normalize(cameraPosition - centre);
    vec3 side = normalize(cross(vec3(0.0, 0.0, 1.0), toCam));
    // a thread that keeps a few pixels of width however far it reaches
    float width = (1.2 + 5.0 * clamp(txs / 900.0, 0.0, 1.0)) * max(1.0, distance(cameraPosition, centre) / 450.0);
    vec3 p = centre + side * aSide * width;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    vC = eraColour(n, s.w) * (0.22 + 0.55 * s.x);
    float ad = abs(d);
    // takes over where the slabs end; nothing past the head
    vA = smoothstep(MID * 0.7, MID * 1.05, ad) * (n - 500 <= uHead ? 1.0 : 0.0);
    vA *= mix(1.0, 0.55, smoothstep(1e5, 2e7, ad));
    vEdge = aSide;
  }`;

const RIBBON_FS = /* glsl */ `
  varying vec3 vC; varying float vA; varying float vEdge;
  void main() {
    float core = exp(-vEdge * vEdge * 3.5);
    gl_FragColor = vec4(vC * core * vA * 0.9, 1.0);
  }`;
