/**
 * Tiny procedural sound kit — no assets, everything is synthesised.
 */
export class AudioKit {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.noise = null;
    this.slideSource = null;
    this.slideGain = null;
    this.windGain = null;
    this.volume = 0.55;
  }

  init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      this.enabled = false;
      return;
    }
    const ctx = new Ctx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    // white noise buffer (2s)
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;

    this.startWind();
  }

  resume() {
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  get t() {
    return this.ctx.currentTime;
  }

  /* ------------------------------------------------------------- helpers */

  noiseSource(loop = false) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = loop;
    return src;
  }

  gainNode(value = 0) {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  filter(type, freq, Q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = Q;
    return f;
  }

  env(gain, t0, attack, decay, peak) {
    gain.gain.cancelScheduledValues(t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  osc(type, freq, dur, peak, t0, slideTo = null) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo !== null) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    const g = this.gainNode(0);
    o.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.005, dur, peak);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
    return o;
  }

  startWind() {
    const ctx = this.ctx;
    const src = this.noiseSource(true);
    const f = this.filter('bandpass', 420, 0.6);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.02, ctx.currentTime + 2);
    src.start();
    this.windGain = g;
  }

  /* --------------------------------------------------------------- sounds */

  swing() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    const src = this.noiseSource();
    const f = this.filter('bandpass', 2600, 1.1);
    const g = this.gainNode(0);
    f.frequency.setValueAtTime(2900, t0);
    f.frequency.exponentialRampToValueAtTime(520, t0 + 0.19);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.008, 0.2, 0.5);
    src.start(t0);
    src.stop(t0 + 0.25);
  }

  hit() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('square', 220, 0.09, 0.18, t0, 70);
    this.osc('sine', 1500, 0.22, 0.12, t0, 900);
    const src = this.noiseSource();
    const f = this.filter('highpass', 900, 0.8);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.003, 0.16, 0.35);
    src.start(t0);
    src.stop(t0 + 0.2);
  }

  jump(pitch = 1) {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    const k = Math.max(0.6, Math.min(2.2, pitch));
    this.osc('sine', 180 * k, 0.13, 0.13, t0, 420 * k);
    const src = this.noiseSource();
    const f = this.filter('bandpass', 1200 * k, 1.4);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.004, 0.1, 0.1);
    src.start(t0);
    src.stop(t0 + 0.14);
  }

  land(impact = 0.5) {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('sine', 120, 0.16, 0.1 + impact * 0.16, t0, 42);
    const src = this.noiseSource();
    const f = this.filter('lowpass', 700, 0.7);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.003, 0.14, 0.08 + impact * 0.2);
    src.start(t0);
    src.stop(t0 + 0.2);
  }

  dash() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    const src = this.noiseSource();
    const f = this.filter('bandpass', 500, 0.9);
    const g = this.gainNode(0);
    f.frequency.setValueAtTime(380, t0);
    f.frequency.exponentialRampToValueAtTime(3400, t0 + 0.11);
    f.frequency.exponentialRampToValueAtTime(700, t0 + 0.34);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.02, 0.32, 0.34);
    src.start(t0);
    src.stop(t0 + 0.4);
    this.osc('sine', 90, 0.28, 0.16, t0, 60);
  }

  slideStart() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    const src = this.noiseSource();
    const f = this.filter('bandpass', 900, 0.7);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.02, 0.4, 0.22);
    src.start(t0);
    src.stop(t0 + 0.45);
  }

  slideLoop(on) {
    if (!this.ctx || !this.enabled) return;
    if (on && !this.slideSource) {
      const src = this.noiseSource(true);
      const f = this.filter('bandpass', 1300, 0.8);
      const g = this.gainNode(0);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      g.gain.linearRampToValueAtTime(0.07, this.t + 0.08);
      src.start();
      this.slideSource = src;
      this.slideGain = g;
      this.slideFilter = f;
    } else if (!on && this.slideSource) {
      const src = this.slideSource;
      const g = this.slideGain;
      g.gain.cancelScheduledValues(this.t);
      g.gain.setValueAtTime(g.gain.value, this.t);
      g.gain.exponentialRampToValueAtTime(0.0001, this.t + 0.2);
      src.stop(this.t + 0.25);
      this.slideSource = null;
      this.slideGain = null;
    }
  }

  grappleFire() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('sawtooth', 220, 0.16, 0.09, t0, 1500);
    const src = this.noiseSource();
    const f = this.filter('highpass', 1400, 0.8);
    const g = this.gainNode(0);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.004, 0.12, 0.16);
    src.start(t0);
    src.stop(t0 + 0.16);
  }

  grappleAttach() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('sine', 1750, 0.3, 0.14, t0, 1500);
    this.osc('sine', 2600, 0.18, 0.06, t0);
    this.osc('triangle', 240, 0.2, 0.1, t0, 180);
  }

  grappleRelease() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    const src = this.noiseSource();
    const f = this.filter('bandpass', 1600, 1.1);
    const g = this.gainNode(0);
    f.frequency.setValueAtTime(2200, t0);
    f.frequency.exponentialRampToValueAtTime(400, t0 + 0.2);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.004, 0.18, 0.18);
    src.start(t0);
    src.stop(t0 + 0.22);
  }

  perfect() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('sine', 880, 0.09, 0.1, t0);
    this.osc('sine', 1320, 0.14, 0.08, t0 + 0.055);
  }

  kill() {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.t;
    this.osc('square', 880, 0.3, 0.14, t0, 120);
    const src = this.noiseSource();
    const f = this.filter('lowpass', 2600, 0.8);
    const g = this.gainNode(0);
    f.frequency.setValueAtTime(4000, t0);
    f.frequency.exponentialRampToValueAtTime(300, t0 + 0.45);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    this.env(g, t0, 0.005, 0.45, 0.32);
    src.start(t0);
    src.stop(t0 + 0.5);
  }

  setVolume(v) {
    if (!this.master) return;
    this.volume = v;
    this.master.gain.setTargetAtTime(v, this.t, 0.05);
  }
}
