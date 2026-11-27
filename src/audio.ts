/**
 * Calm generated sound: a slow pad, soft glass drops for arriving
 * transactions, a deep bell when a block is sealed. Nothing is sampled.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private verb: ConvolverNode | null = null;
  private dropsThisSecond = 0;
  private lastSecond = 0;
  muted = false;

  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.gain.linearRampToValueAtTime(this.muted ? 0 : 0.9, ctx.currentTime + 4);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    master.connect(comp).connect(ctx.destination);
    this.master = master;
    // a long, dark hall made of decaying noise
    const len = ctx.sampleRate * 5;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    verb.connect(wet).connect(master);
    this.verb = verb;
    this.pad();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.4);
  }

  private out(g: AudioNode, dry = 0.5): void {
    const d = this.ctx!.createGain();
    d.gain.value = dry;
    g.connect(d).connect(this.master!);
    g.connect(this.verb!);
  }

  private pad(): void {
    const ctx = this.ctx!;
    // D, A, E, F# across two octaves: open and unresolved, like waiting
    const notes = [73.42, 110.0, 164.81, 185.0, 220.0, 329.63];
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 520;
    filter.Q.value = 0.4;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.035;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 240;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    const g = ctx.createGain();
    g.gain.value = 0.05;
    filter.connect(g);
    this.out(g, 0.6);
    notes.forEach((f, i) => {
      for (const det of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = i < 2 ? "sine" : "triangle";
        o.frequency.value = f;
        o.detune.value = det + (i % 2 ? 2 : -2);
        const og = ctx.createGain();
        og.gain.value = i < 2 ? 0.5 : 0.16;
        // each voice swells on its own slow cycle
        const sw = ctx.createOscillator();
        sw.frequency.value = 0.02 + i * 0.007;
        const swg = ctx.createGain();
        swg.gain.value = og.gain.value * 0.6;
        sw.connect(swg).connect(og.gain);
        sw.start();
        o.connect(og).connect(filter);
        o.start();
      }
    });
  }

  /** A soft glass drop: one arriving transaction. */
  drop(u: number, pan: number, loud = 1): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== "running") return;
    const sec = Math.floor(ctx.currentTime);
    if (sec !== this.lastSecond) {
      this.lastSecond = sec;
      this.dropsThisSecond = 0;
    }
    if (this.dropsThisSecond++ > 5) return;
    const scale = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.5];
    const f = scale[Math.floor(u * scale.length) % scale.length];
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = "sine";
    o2.frequency.value = f * 2.76;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.022 * loud, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    o.connect(g);
    o2.connect(g2).connect(g);
    g.connect(p);
    this.out(p, 0.35);
    o.start(t);
    o2.start(t);
    o.stop(t + 1.2);
    o2.stop(t + 1.2);
  }

  /** The seal: a deep, slightly inharmonic bell with a swell beneath. */
  seal(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime + 0.02;
    const base = 146.83;
    const partials = [1, 2.0, 2.76, 3.9, 5.4];
    partials.forEach((m, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = base * m;
      const g = ctx.createGain();
      const a = 0.07 / (i + 1);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 6 - i * 0.8);
      o.connect(g);
      this.out(g, 0.5);
      o.start(t);
      o.stop(t + 6.5);
    });
    // swell
    const n = ctx.createOscillator();
    n.type = "sine";
    n.frequency.value = 55;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t - 0.01);
    ng.gain.linearRampToValueAtTime(0.09, t + 0.25);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
    n.connect(ng);
    this.out(ng, 0.8);
    n.start(t);
    n.stop(t + 4);
  }

  /** The slab settling into the chain. */
  dock(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(98, t);
    o.frequency.exponentialRampToValueAtTime(61, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.08, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    o.connect(g);
    this.out(g, 0.7);
    o.start(t);
    o.stop(t + 1.5);
  }

  /** A rising breath for a long flight along the chain. */
  whoosh(seconds: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime + 0.01;
    const len = Math.ceil(ctx.sampleRate * (seconds + 0.5));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(180, t);
    f.frequency.exponentialRampToValueAtTime(900, t + seconds * 0.5);
    f.frequency.exponentialRampToValueAtTime(160, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + seconds * 0.4);
    g.gain.linearRampToValueAtTime(0, t + seconds);
    src.connect(f).connect(g);
    this.out(g, 0.6);
    src.start(t);
    src.stop(t + seconds + 0.4);
  }
}
