/** Atmosphere: drifting space dust, and words written in light. */
import * as THREE from "three";
import { U } from "./stage.ts";

/** Fine dust hanging in the space around the ocean and forge, for depth. */
export function makeDust(count: number): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(rnd()) * 320;
    const a = rnd() * Math.PI * 2;
    pos.set([Math.cos(a) * r, -30 + Math.pow(rnd(), 1.6) * 140, Math.sin(a) * r - 20], i * 3);
    seed[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uPixel: U.uPixel },
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime, uPixel; varying float vA;
      void main() {
        vec3 p = position;
        // a slow wind that loops
        p.x += sin(uTime * 0.05 + aSeed * 40.0) * 6.0;
        p.y += sin(uTime * 0.07 + aSeed * 17.0) * 3.0;
        p.z += cos(uTime * 0.04 + aSeed * 23.0) * 6.0;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = clamp(uPixel * 90.0 / d, 1.0, 5.0);
        vA = (0.15 + 0.5 * aSeed) * smoothstep(4.0, 30.0, d) * smoothstep(600.0, 120.0, d) * (0.7 + 0.3 * sin(uTime * 0.8 + aSeed * 60.0));
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = exp(-dot(q, q) * 14.0) * vA;
        gl_FragColor = vec4(vec3(0.7, 0.8, 1.0) * a * 0.5, 1.0);
      }`,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = 1;
  return p;
}

/** A line of text drawn in light, floating in the world. */
export class LightText {
  readonly sprite: THREE.Sprite;
  private canvas = document.createElement("canvas");
  private tex: THREE.CanvasTexture;
  private mat: THREE.SpriteMaterial;
  private born = -100;
  private hold = 4;
  private base = new THREE.Vector3();

  constructor() {
    this.canvas.width = 1024;
    this.canvas.height = 192;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0 });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.renderOrder = 20;
    this.sprite.visible = false;
  }

  show(title: string, sub: string, at: THREE.Vector3, t: number, width = 26, hold = 4): void {
    const c = this.canvas.getContext("2d")!;
    c.clearRect(0, 0, 1024, 192);
    c.textAlign = "center";
    c.textBaseline = "middle";
    const font = (w: number, px: number) => `${w} ${px}px Inter, system-ui, sans-serif`;
    c.font = font(300, 64);
    (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "6px";
    c.shadowColor = "rgba(150, 200, 255, 0.9)";
    c.shadowBlur = 22;
    c.fillStyle = "rgba(255, 246, 232, 0.95)";
    c.fillText(title, 512, 78);
    c.font = font(400, 26);
    (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "8px";
    c.shadowBlur = 10;
    c.fillStyle = "rgba(200, 220, 255, 0.75)";
    c.fillText(sub.toUpperCase(), 512, 146);
    this.tex.needsUpdate = true;
    this.sprite.scale.set(width, width * (192 / 1024), 1);
    this.base.copy(at);
    this.born = t;
    this.hold = hold;
    this.sprite.visible = true;
  }

  update(t: number): void {
    const a = t - this.born;
    if (a > this.hold + 2) {
      this.sprite.visible = false;
      return;
    }
    const fadeIn = Math.min(1, a / 0.8);
    const fadeOut = 1 - Math.max(0, (a - this.hold) / 2);
    this.mat.opacity = fadeIn * fadeOut * 0.9;
    this.sprite.position.copy(this.base);
    this.sprite.position.y += a * 0.45;
  }
}
