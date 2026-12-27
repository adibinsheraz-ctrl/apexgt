/* APEX GT — procedural WebAudio soundscape: V8 engine, tyres, wind, boost, impacts, UI cues */
(function (global) {
  'use strict';
  const clamp = global.MathX.clamp;

  class GameAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.muted = false;
      this.lastWall = -9;
      this.lastCar = -9;
      this.lastGear = undefined;
      this.volume = 0.72;
    }

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return;
      try {
        const ctx = this.ctx = new AC();
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 5;
        comp.attack.value = 0.004; comp.release.value = 0.2;
        this.master.connect(comp); comp.connect(ctx.destination);

        // shared white-noise buffer
        const len = Math.floor(ctx.sampleRate * 2);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        let seed = 1337;
        for (let i = 0; i < len; i++) {
          seed = (seed * 16807) % 2147483647;
          d[i] = (seed / 1073741823.5 - 1) * 0.85;
        }
        this.noiseBuf = buf;

        // --- engine: stacked oscillators through a resonant low-pass ---
        this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
        this.engFilter = ctx.createBiquadFilter();
        this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 420; this.engFilter.Q.value = 1.4;
        this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
        const mkOsc = (type, gain, ratio, detune) => {
          const o = ctx.createOscillator(); o.type = type; o.frequency.value = 70 * ratio; o.detune.value = detune;
          const g = ctx.createGain(); g.gain.value = gain;
          o.connect(g); g.connect(this.engFilter); o.start();
          return { o, ratio };
        };
        this.oscs = [
          mkOsc('sawtooth', 0.50, 1.0, 0),
          mkOsc('square', 0.30, 0.5, 0),
          mkOsc('sawtooth', 0.20, 1.006, 0),
          mkOsc('sawtooth', 0.16, 0.994, 0),
          mkOsc('triangle', 0.34, 2.0, 0)
        ];

        // --- noise channels ---
        const mkNoise = (type, freq, q) => {
          const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
          const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.8;
          const g = ctx.createGain(); g.gain.value = 0;
          src.connect(f); f.connect(g); g.connect(this.master); src.start();
          return { f, g };
        };
        this.squeal = mkNoise('bandpass', 1000, 6.5);
        this.wind = mkNoise('bandpass', 420, 0.55);
        this.boostN = mkNoise('highpass', 1900, 0.6);
        this.rumble = mkNoise('lowpass', 240, 0.9);
        this.started = true;
      } catch (e) {
        console.warn('Audio init failed', e);
        this.ctx = null;
      }
    }

    resume() {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    }

    setMuted(m) {
      this.muted = !!m;
      if (this.master) {
        const t = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(t);
        this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, t, 0.04);
      }
    }
    toggleMute() { this.setMuted(!this.muted); return this.muted; }

    // ------------------------------------------------------------------ continuous mix
    update(s, dt) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const t = this.ctx.currentTime;
      const set = (p, v, k) => p.setTargetAtTime(v, t, k || 0.045);
      const rpm = clamp(s.rpm || 1050, 600, 9000);
      const thr = clamp(s.throttle || 0, 0, 1);
      const base = rpm / 60 * 4; // V8 firing frequency
      const active = !!s.active;
      const live = active ? (s.paused ? 0.12 : (s.menu ? 0.46 : 1)) : 0;
      for (let i = 0; i < this.oscs.length; i++) {
        const os = this.oscs[i];
        set(os.o.frequency, base * os.ratio, 0.03);
      }
      const boostK = s.boosting ? 1 : 0;
      set(this.engFilter.frequency, 340 + rpm * 0.085 + thr * 1350 + boostK * 520, 0.05);
      const load = (0.15 + thr * 0.25 + (rpm / 8400) * 0.11 + boostK * 0.05) * live;
      set(this.engGain.gain, load, 0.05);

      const slip = clamp(s.slip || 0, 0, 1.5), speed = Math.abs(s.speed || 0), spd = clamp(speed / 86, 0, 1.25);
      const squeal = (active && !s.menu && !s.off) ? clamp((slip - 0.24) * 0.42, 0, 0.24) * clamp(speed / 7, 0, 1) : 0;
      set(this.squeal.g.gain, squeal * live, 0.05);
      set(this.squeal.f.frequency, 860 + slip * 640 + Math.sin(t * 41.0) * 45, 0.04);
      const windG = active ? (spd * spd * 0.20 + spd * 0.02) * (s.menu ? 0 : 1) * (s.paused ? 0.1 : 1) : 0;
      set(this.wind.g.gain, windG, 0.09);
      set(this.wind.f.frequency, 300 + spd * 980, 0.09);
      set(this.boostN.g.gain, (active && s.boosting && !s.menu) ? 0.15 : 0, 0.05);
      const rumbleG = (active && s.off && !s.menu) ? clamp(speed / 38, 0, 1) * 0.34 : 0;
      set(this.rumble.g.gain, rumbleG, 0.06);

      // impacts
      const wi = s.wallImpact || 0, ci = s.carImpact || 0;
      if (active && !s.menu && wi > 0.42 && t - this.lastWall > 0.16) {
        this.lastWall = t; this.impact(clamp(wi, 0.25, 1), 0.85);
      }
      if (active && !s.menu && ci > 0.35 && t - this.lastCar > 0.18) {
        this.lastCar = t; this.impact(clamp(ci, 0.25, 1), 0.55);
      }
      // gearshift pop
      if (s.gear !== undefined && this.lastGear !== undefined && s.gear !== this.lastGear && active && !s.menu && s.gear > 0 && this.lastGear > 0) {
        this.shiftPop();
      }
      this.lastGear = s.gear;
    }

    // ------------------------------------------------------------------ one-shots
    tone(freq, dur, type, vol, delay, slideTo) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, t0 = ctx.currentTime + (delay || 0);
      const o = ctx.createOscillator(); o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.1), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(this.master);
      o.start(t0); o.stop(t0 + dur + 0.03);
    }

    impact(power, weight) {
      const ctx = this.ctx, t = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
      src.playbackRate.value = 0.65 + Math.random() * 0.5;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520 + power * 1500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.55 * power * weight, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.26);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t, Math.random() * 1.2); src.stop(t + 0.32);

      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(105, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(0.5 * power * weight, t + 0.008);
      og.gain.exponentialRampToValueAtTime(0.0005, t + 0.24);
      o.connect(og); og.connect(this.master); o.start(t); o.stop(t + 0.28);
    }

    shiftPop() {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, t = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
      src.playbackRate.value = 1.4;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1300; f.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.075);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t, Math.random()); src.stop(t + 0.1);
    }

    ui() { this.tone(760, 0.055, 'triangle', 0.06); }
    select() { this.tone(980, 0.045, 'triangle', 0.05); }
    beep() { this.tone(620, 0.17, 'square', 0.10); this.tone(310, 0.17, 'sine', 0.08); }
    go() { this.tone(1180, 0.55, 'sawtooth', 0.11); this.tone(590, 0.55, 'square', 0.07); }
    lap() { this.tone(988, 0.12, 'triangle', 0.10); this.tone(1318, 0.26, 'triangle', 0.10, 0.1); }
    best() { this.tone(784, 0.1, 'triangle', 0.10); this.tone(1046, 0.1, 'triangle', 0.10, 0.08); this.tone(1568, 0.3, 'triangle', 0.09, 0.16); }
    warn() { this.tone(440, 0.12, 'square', 0.05); this.tone(330, 0.12, 'square', 0.05, 0.14); }
    finish() {
      const notes = [523, 659, 784, 1047, 1318, 1568];
      for (let i = 0; i < notes.length; i++) this.tone(notes[i], 0.42, 'triangle', 0.10, i * 0.09);
      this.tone(261, 0.9, 'sawtooth', 0.05, 0.1);
    }
    countdownTick() { this.tone(700, 0.08, 'square', 0.08); }
  }

  global.GameAudio = GameAudio;
})(window);
