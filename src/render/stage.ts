import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/** Shared uniforms every shader reads. */
export const U = {
  uTime: { value: 0 },
  uPixel: { value: 1 },
};

/** Renderer, camera, deep-space sky and the soft-bloom finish. */
export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  finish: ShaderPass;
  quality = 2; // 2 full, 1 reduced, 0 minimal
  baseFov = 52;
  private fovKick = 0;

  /** Widen the lens during long flights, for a sense of speed. */
  kick(deg: number): void {
    if (Math.abs(deg - this.fovKick) < 0.01) return;
    this.fovKick = deg;
    this.camera.fov = this.baseFov + deg;
    this.camera.updateProjectionMatrix();
  }
  mobile: boolean;
  private flash = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.mobile = matchMedia("(pointer: coarse)").matches || Math.min(innerWidth, innerHeight) < 600;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", alpha: false });
    this.renderer.setClearColor(0x020309, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.5, 400000);
    this.camera.position.set(46, 46, 128);

    this.scene.add(this.camera);
    // the nebula sky is costly per pixel: bake it once into a cube map
    const skyScene = new THREE.Scene();
    skyScene.add(makeSky());
    const cubeRT = new THREE.WebGLCubeRenderTarget(this.mobile ? 512 : 1024, { type: THREE.HalfFloatType });
    const cubeCam = new THREE.CubeCamera(1, 400000, cubeRT);
    cubeCam.update(this.renderer, skyScene);
    this.scene.background = cubeRT.texture;
    this.scene.add(makeStars(this.mobile ? 2200 : 4200));

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.8, 0.6, 0.22);
    this.composer.addPass(this.bloom);
    this.finish = new ShaderPass(FINISH);
    this.composer.addPass(this.finish);
    this.resize();
    addEventListener("resize", () => this.resize());
  }

  pixelRatio(): number {
    const base = Math.min(devicePixelRatio || 1, this.mobile ? 1.75 : 1.5);
    // lower rungs render fewer pixels; bloom and grain hide the softness
    return base * (this.quality === 2 ? 1 : this.quality === 1 ? 0.82 : 0.66);
  }

  resize(): void {
    const w = innerWidth;
    const h = innerHeight;
    const pr = this.pixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    // Bloom at reduced resolution is soft anyway and much cheaper.
    const bs = this.quality === 2 ? 0.5 : 0.35;
    this.bloom.setSize(Math.round(w * pr * bs), Math.round(h * pr * bs));
    this.camera.aspect = w / h;
    this.baseFov = w / h < 0.8 ? 64 : 52;
    this.camera.fov = this.baseFov + this.fovKick;
    this.camera.updateProjectionMatrix();
    U.uPixel.value = pr * h / 900;
  }

  setQuality(q: number): void {
    if (q === this.quality) return;
    this.quality = q;
    this.bloom.enabled = q > 0;
    this.resize();
  }

  get flashLevel(): number {
    return this.flash;
  }

  /** A soft white bloom pulse (block sealed). */
  pulse(amount: number): void {
    this.flash = Math.max(this.flash, amount);
  }

  render(dt: number): void {
    this.flash *= Math.exp(-dt * 2.6);
    this.bloom.strength = 0.8 + this.flash * 1.1;
    this.finish.uniforms.uFlash.value = this.flash;
    this.finish.uniforms.uTime.value = U.uTime.value;
    this.composer.render(dt);
  }
}

/** Vignette, a breath of film grain and the seal flash, after bloom. */
const FINISH = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uFlash: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uFlash;
    varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // gentle filmic shoulder so bright cores stay white without clipping hard
      c = c / (1.0 + 0.18 * c);
      c = pow(c, vec3(0.97));
      vec2 q = vUv - 0.5;
      float v = smoothstep(0.95, 0.25, length(q * vec2(1.0, 0.85)));
      c *= mix(0.62, 1.0, v);
      c += uFlash * 0.05 * vec3(0.85, 0.92, 1.0) * v;
      c = max(c, 0.0);
      c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      c += (h(vUv * 1000.0 + fract(uTime * 7.0)) - 0.5) * 0.018;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

function makeSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(300000, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { uTime: U.uTime },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime;
      float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x), mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x), mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y), f.z); }
      float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float hgt = d.y;
        // deep night: near-black overhead, a faint blue breath at the horizon
        vec3 top = vec3(0.004, 0.006, 0.016);
        vec3 hor = vec3(0.016, 0.026, 0.06);
        vec3 c = mix(hor, top, smoothstep(-0.05, 0.6, hgt));
        c = mix(c, vec3(0.004, 0.005, 0.012), smoothstep(0.0, -0.5, hgt));
        // two very low nebula veils, teal and violet
        float n1 = fbm(d * 2.2 + vec3(0.0, 0.0, uTime * 0.004));
        float n2 = fbm(d * 3.7 + vec3(4.0, 1.0, -uTime * 0.003));
        float band = exp(-pow((d.y - 0.18 + 0.25 * d.x) * 2.6, 2.0));
        c += vec3(0.02, 0.07, 0.09) * pow(n1, 3.0) * band * 1.4;
        c += vec3(0.06, 0.03, 0.09) * pow(n2, 3.5) * (0.4 + band) * 0.9;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

function makeStars(count: number): THREE.Points {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const u = rnd() * 2 - 1;
    const t = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pos.set([r * Math.cos(t) * 250000, u * 250000, r * Math.sin(t) * 250000], i * 3);
    const warm = rnd();
    const c = warm < 0.15 ? [1.0, 0.86, 0.7] : warm < 0.4 ? [0.75, 0.85, 1.0] : [0.92, 0.95, 1.0];
    const b = Math.pow(rnd(), 4.0) * 0.9 + 0.08;
    col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
    size[i] = 0.8 + Math.pow(rnd(), 6) * 2.6;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("size", new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uPixel: U.uPixel },
    vertexShader: /* glsl */ `
      attribute vec3 color; attribute float size;
      uniform float uTime; uniform float uPixel;
      varying vec3 vC;
      void main() {
        float tw = 0.75 + 0.25 * sin(uTime * (0.6 + fract(position.x * 0.013) * 1.7) + position.z);
        vC = color * tw;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
        gl_PointSize = size * uPixel * 1.6;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float d = dot(q, q);
        float a = exp(-d * 22.0);
        gl_FragColor = vec4(vC * a, 1.0);
      }`,
  });
  const p = new THREE.Points(g, mat);
  p.renderOrder = -9;
  p.frustumCulled = false;
  return p;
}
