/**
 * Addresses and the value that flows between them, drawn only around what is
 * in focus: for a block, every sender and receiver as a node with streams of
 * light through the transaction's cell; for an address, threads from it to
 * the blocks along the chain where its recent transactions sit.
 */
import * as THREE from "three";
import { CHAIN_Y } from "../config.ts";
import { hashUnit } from "../data/parse.ts";
import type { AddressTx } from "../data/rpc.ts";
import type { Block } from "../data/types.ts";
import type { Chain } from "./chain.ts";
import { U } from "./stage.ts";

const SEG = 18;
const MAX_STREAMS = 240;
const MAX_NODES = 360;

interface Stream {
  a: () => THREE.Vector3;
  b: () => THREE.Vector3;
  c?: () => THREE.Vector3;
  col: [number, number, number];
  bright: number;
  seed: number;
}

export class Flows {
  readonly group = new THREE.Group();
  private lines: THREE.LineSegments;
  private pos = new Float32Array(MAX_STREAMS * SEG * 2 * 3);
  private uv = new Float32Array(MAX_STREAMS * SEG * 2 * 4); // u, seed, bright, kind
  private col = new Float32Array(MAX_STREAMS * SEG * 2 * 3);
  private nodes: THREE.Points;
  private npos = new Float32Array(MAX_NODES * 3);
  private ncol = new Float32Array(MAX_NODES * 4);
  private streams: Stream[] = [];
  private nodeGetters: { p: () => THREE.Vector3; c: [number, number, number]; s: number }[] = [];
  private fade = 0;
  private target = 0;
  private uA = { value: 0 };

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aU", new THREE.BufferAttribute(this.uv, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aC", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.lines = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: U.uTime, uA: this.uA },
        vertexShader: /* glsl */ `
          attribute vec4 aU; attribute vec3 aC;
          uniform float uTime, uA;
          varying float vB; varying vec3 vC;
          void main() {
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            // pulses of light travel from sender to receiver
            float w = fract(aU.x * 1.6 - uTime * 0.35 + aU.y);
            float pulse = exp(-pow((w - 0.5) * 9.0, 2.0));
            vB = (0.16 + pulse * 1.3) * aU.z * uA * smoothstep(0.0, 0.08, aU.x) * smoothstep(1.0, 0.92, aU.x);
            vC = aC;
          }`,
        fragmentShader: /* glsl */ `
          varying float vB; varying vec3 vC;
          void main() { gl_FragColor = vec4(vC * vB, 1.0); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 8;

    const ng = new THREE.BufferGeometry();
    ng.setAttribute("position", new THREE.BufferAttribute(this.npos, 3).setUsage(THREE.DynamicDrawUsage));
    ng.setAttribute("aC", new THREE.BufferAttribute(this.ncol, 4).setUsage(THREE.DynamicDrawUsage));
    ng.setDrawRange(0, 0);
    this.nodes = new THREE.Points(
      ng,
      new THREE.ShaderMaterial({
        uniforms: { uTime: U.uTime, uPixel: U.uPixel, uA: this.uA },
        vertexShader: /* glsl */ `
          attribute vec4 aC; uniform float uPixel, uA, uTime;
          varying vec3 vC; varying float vA;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(aC.a * uPixel * 260.0 / -mv.z, 2.0, 70.0);
            vC = aC.rgb; vA = uA * (0.85 + 0.15 * sin(uTime * 1.3 + position.x));
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vC; varying float vA;
          void main() {
            vec2 q = gl_PointCoord - 0.5; float d = dot(q, q) * 4.0;
            float ring = exp(-pow((sqrt(d) - 0.62) * 9.0, 2.0)) * 0.55;
            float core = exp(-d * 14.0);
            gl_FragColor = vec4(vC * (ring + core) * vA, 1.0);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.nodes.frustumCulled = false;
    this.nodes.renderOrder = 8;
    this.group.add(this.lines, this.nodes);
  }

  get active(): boolean {
    return this.target > 0;
  }

  clear(): void {
    this.target = 0;
  }

  /** Senders and receivers of one block, flowing through its cells. */
  showBlock(b: Block, chain: Chain): void {
    const txs = (b.txs ?? []).slice();
    if (!txs.length) return;
    // the biggest movers and callers, at most MAX_STREAMS / 2
    const pickN = Math.min(txs.length, MAX_STREAMS / 2);
    const idx = txs.map((t, i) => ({ i, w: Math.log10(1 + t.value * 1000) * 2 + Math.log10(t.gas) + hashUnit(t.hash) * 0.5 }));
    idx.sort((p, q) => q.w - p.w);
    const chosen = idx.slice(0, pickN).map((e) => e.i);
    const nodeMap = new Map<string, number>();
    this.nodeGetters = [];
    this.streams = [];
    const n = b.number;
    const cellOf = (i: number) => () => chain.cellWorld(n, i, new THREE.Vector3()) ?? new THREE.Vector3(0, CHAIN_Y, chain.zOf(n));
    const nodeFor = (addr: string, side: number, contract: boolean): (() => THREE.Vector3) => {
      let k = nodeMap.get(addr + side);
      if (k === undefined) {
        if (this.nodeGetters.length >= MAX_NODES) return () => new THREE.Vector3(0, CHAIN_Y + 10, chain.zOf(n));
        k = this.nodeGetters.length;
        nodeMap.set(addr + side, k);
        const u = hashUnit(addr, 2), v = hashUnit(addr, 12), w = hashUnit(addr, 22);
        // a wide hemisphere: senders to one side of the block, receivers to the other
        const ang = (u - 0.5) * 2.6;
        const el = 0.1 + v * 1.1;
        const R = 16 + w * 14;
        const off = new THREE.Vector3(side * Math.cos(el) * Math.cos(ang) * R, Math.sin(el) * R * 0.9 + 2, Math.cos(el) * Math.sin(ang) * R);
        const p = () => off.clone().add(new THREE.Vector3(0, CHAIN_Y, chain.zOf(n)));
        this.nodeGetters.push({ p, c: contract ? [1.0, 0.74, 0.42] : [0.55, 0.82, 1.0], s: 1.6 });
      } else this.nodeGetters[k].s = Math.min(4, this.nodeGetters[k].s + 0.35);
      return this.nodeGetters[k].p;
    };
    for (const i of chosen) {
      const t = txs[i];
      const bright = 0.35 + Math.min(1.2, Math.log10(1 + t.value * 100) * 0.35) + (t.inputLen ? 0.15 : 0);
      const col: [number, number, number] = t.inputLen ? [1.0, 0.75, 0.45] : [0.55, 0.85, 1.0];
      const from = nodeFor(t.from, -1, false);
      const cell = cellOf(i);
      this.streams.push({ a: from, b: cell, col, bright, seed: hashUnit(t.hash, 30) });
      if (t.to) {
        const to = nodeFor(t.to, 1, t.inputLen > 0);
        this.streams.push({ a: cell, b: to, col, bright, seed: hashUnit(t.hash, 30) + 0.3 });
      }
    }
    this.target = 1;
  }

  /** One address and the blocks where its recent transactions live. */
  showAddress(addr: string, txs: AddressTx[], chain: Chain, _fly: (n: number) => void): void {
    void _fly;
    this.nodeGetters = [];
    this.streams = [];
    const home = () => new THREE.Vector3(0, CHAIN_Y + 16, chain.zOf(Math.round(chain.focus)) + 4);
    this.nodeGetters.push({ p: home, c: [1, 0.95, 0.85], s: 4 });
    for (const t of txs.slice(0, MAX_STREAMS)) {
      const out = t.from === addr;
      const at = () => new THREE.Vector3(0, CHAIN_Y + 0.6, chain.zOf(t.block));
      this.streams.push({
        a: out ? home : at,
        b: out ? at : home,
        col: out ? [1.0, 0.78, 0.5] : [0.55, 0.85, 1.0],
        bright: 0.5 + Math.min(1, Math.log10(1 + t.value * 100) * 0.3),
        seed: hashUnit(t.hash, 8),
      });
    }
    this.target = 1;
  }

  update(_t: number, _chain: Chain): void {
    const dt = 1 / 60;
    this.fade += (this.target - this.fade) * (1 - Math.exp(-dt * 4));
    this.uA.value = this.fade;
    this.group.visible = this.fade > 0.01;
    if (!this.group.visible) return;
    let v = 0;
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), mid = new THREE.Vector3(), q = new THREE.Vector3(), prev = new THREE.Vector3();
    for (const s of this.streams) {
      p0.copy(s.a());
      p1.copy(s.b());
      mid.lerpVectors(p0, p1, 0.5);
      mid.y += 3 + p0.distanceTo(p1) * 0.12;
      for (let k = 0; k <= SEG; k++) {
        const u = k / SEG;
        const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
        q.set(p0.x * a + mid.x * b + p1.x * c, p0.y * a + mid.y * b + p1.y * c, p0.z * a + mid.z * b + p1.z * c);
        if (k > 0) {
          this.pos.set([prev.x, prev.y, prev.z, q.x, q.y, q.z], v * 3);
          this.uv.set([(k - 1) / SEG, s.seed, s.bright, 0, u, s.seed, s.bright, 0], v * 4);
          this.col.set([...s.col, ...s.col], v * 3);
          v += 2;
        }
        prev.copy(q);
      }
    }
    const g = this.lines.geometry;
    g.setDrawRange(0, v);
    for (const n of ["position", "aU", "aC"]) (g.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
    let m = 0;
    for (const nd of this.nodeGetters) {
      const p = nd.p();
      this.npos.set([p.x, p.y, p.z], m * 3);
      this.ncol.set([...nd.c, nd.s], m * 4);
      m++;
    }
    const ng = this.nodes.geometry;
    ng.setDrawRange(0, m);
    (ng.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (ng.getAttribute("aC") as THREE.BufferAttribute).needsUpdate = true;
  }
}
