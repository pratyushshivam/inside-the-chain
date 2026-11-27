/**
 * The camera director: an orbit with soft damping, cinematic flights between
 * poses, and a follow mode for living through a transaction.
 */
import * as THREE from "three";

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

interface Flight {
  from: Pose;
  to: () => Pose;
  t: number;
  dur: number;
  arc: number;
  done?: () => void;
}

export class Director {
  /** Orbit around `centre`. */
  centre = new THREE.Vector3(0, 16, -12);
  yaw = 0.34;
  pitch = 0.3;
  dist = 150;
  minDist = 6;
  maxDist = 420;
  autoSpin = 0.012;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private flight: Flight | null = null;
  /** When set, the camera follows these each frame instead of orbiting. */
  follow: (() => Pose) | null = null;
  private idle = 0;
  private dragging = false;
  private last = { x: 0, y: 0 };
  private pinch = 0;
  /** Called with wheel deltas when the owner wants them (chain flight). */
  onWheel: ((dy: number) => boolean) | null = null;
  /** Called on a tap that was not a drag. */
  onTap: ((x: number, y: number) => void) | null = null;
  onHover: ((x: number, y: number) => void) | null = null;

  constructor(private camera: THREE.PerspectiveCamera, el: HTMLElement) {
    this.pos.copy(this.orbitPose().pos);
    this.look.copy(this.centre);
    let downAt = { x: 0, y: 0, t: 0 };
    const pointers = new Map<number, { x: number; y: number }>();
    el.addEventListener("pointerdown", (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
      this.dragging = true;
      this.last = { x: e.clientX, y: e.clientY };
      downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    el.addEventListener("pointermove", (e) => {
      if (!this.dragging) {
        this.onHover?.(e.clientX, e.clientY);
        return;
      }
      const p = pointers.get(e.pointerId);
      if (p) {
        p.x = e.clientX;
        p.y = e.clientY;
      }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch > 0) this.zoom(this.pinch / d);
        this.pinch = d;
        return;
      }
      const dx = e.clientX - this.last.x;
      const dy = e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      if (this.follow || this.flight) return;
      this.yaw -= dx * 0.0042;
      this.pitch = Math.max(-0.35, Math.min(1.35, this.pitch + dy * 0.0035));
      this.idle = 0;
    });
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) this.dragging = false;
      this.pinch = 0;
      const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
      if (moved < 6 && performance.now() - downAt.t < 450 && e.type === "pointerup") this.onTap?.(e.clientX, e.clientY);
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (this.onWheel && this.onWheel(e.deltaY)) return;
        this.zoom(Math.exp(e.deltaY * 0.0011));
      },
      { passive: false },
    );
  }

  zoom(f: number): void {
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * f));
    this.idle = 0;
  }

  orbitPose(): Pose {
    const cp = Math.cos(this.pitch);
    const pos = new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp).multiplyScalar(this.dist).add(this.centre);
    return { pos, look: this.centre.clone() };
  }

  /** Fly smoothly to a new orbit (centre, distance, angles). */
  flyOrbit(centre: THREE.Vector3, dist: number, yaw: number, pitch: number, dur = 2.6, done?: () => void): void {
    const from = { pos: this.pos.clone(), look: this.look.clone() };
    // unwrap yaw so the flight takes the short way round
    while (yaw - this.yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw - this.yaw < -Math.PI) yaw += Math.PI * 2;
    this.centre.copy(centre);
    this.dist = dist;
    this.yaw = yaw;
    this.pitch = pitch;
    this.follow = null;
    const target = this.orbitPose();
    this.flight = { from, to: () => target, t: 0, dur, arc: Math.min(30, from.pos.distanceTo(target.pos) * 0.12), done };
  }

  /** Fly to a moving pose, then keep following it. */
  flyFollow(to: () => Pose, dur = 2.4, done?: () => void): void {
    const from = { pos: this.pos.clone(), look: this.look.clone() };
    this.follow = null;
    this.flight = {
      from,
      to,
      t: 0,
      dur,
      arc: Math.min(20, from.pos.distanceTo(to().pos) * 0.1),
      done: () => {
        this.follow = to;
        done?.();
      },
    };
  }

  /** Adopt the current view as the orbit (after following), without a jump. */
  release(centre: THREE.Vector3): void {
    this.follow = null;
    this.centre.copy(centre);
    const off = this.pos.clone().sub(centre);
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, off.length()));
    this.yaw = Math.atan2(off.x, off.z);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, off.y / Math.max(1e-6, off.length()))));
  }

  get flying(): boolean {
    return !!this.flight;
  }

  update(dt: number): void {
    this.idle += dt;
    if (this.flight) {
      const f = this.flight;
      f.t += dt / f.dur;
      const k = Math.min(1, f.t);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const to = f.to();
      this.pos.lerpVectors(f.from.pos, to.pos, e);
      this.pos.y += Math.sin(Math.PI * e) * f.arc;
      this.look.lerpVectors(f.from.look, to.look, e);
      if (k >= 1) {
        this.flight = null;
        f.done?.();
      }
    } else if (this.follow) {
      const p = this.follow();
      const a = 1 - Math.exp(-dt * 4);
      this.pos.lerp(p.pos, a);
      this.look.lerp(p.look, 1 - Math.exp(-dt * 6));
    } else {
      if (this.idle > 6 && !this.dragging) this.yaw += this.autoSpin * dt * Math.min(1, (this.idle - 6) / 4);
      const p = this.orbitPose();
      const a = 1 - Math.exp(-dt * 5);
      this.pos.lerp(p.pos, a);
      this.look.lerp(p.look, a);
    }
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }
}
