/* APEX GT — professional procedural WebAudio soundscape: per-car engine synthesis, induction, exhaust, tyres, kerbs & FX */
(function (global) {
  'use strict';
  const clamp = global.MathX.clamp;

  // Per-car acoustic profiles (0: GT-R Twin-Turbo V8, 1: Vortex RS V10, 2: Titan Supercharged V8, 3: Hyperion Electric)
  const CAR_SOUNDS = {
    0: {
      cylMul: 4 / 60, // V8 4-stroke firing
      ratios: [0.5, 1.0, 1.5, 2.0, 3.0, 1.007],
      types: ['sawtooth', 'sawtooth', 'square', 'triangle', 'sawtooth', 'sawtooth'],
      gains: [0.40, 0.48, 0.24, 0.28, 0.16, 0.22],
      filterBase: 320, filterRpm: 0.09, filterThr: 1450, filterQ: 1.7, drive: 0.35,
      whineMul: 0.32, whineGain: 0.085, whineType: 'bandpass', // turbo spool
      lopeAmt: 0.08, bovOnShift: true, popOnLift: false, electric: false
    },
    1: {
      cylMul: 5 / 60, // V10 screamer
      ratios: [0.5, 1.0, 1.25, 2.0, 2.5, 4.0],
      types: ['sawtooth', 'sawtooth', 'triangle', 'sawtooth', 'square', 'triangle'],
      gains: [0.22, 0.50, 0.34, 0.36, 0.22, 0.18],
      filterBase: 440, filterRpm: 0.14, filterThr: 1950, filterQ: 2.3, drive: 0.42,
      whineMul: 0, whineGain: 0, whineType: 'sine',
      lopeAmt: 0.04, bovOnShift: false, popOnLift: true, electric: false
    },
    2: {
      cylMul: 3.6 / 60, // deep big-block cross-plane V8
      ratios: [0.5, 0.75, 1.0, 1.5, 2.0, 1.012],
      types: ['square', 'sawtooth', 'sawtooth', 'triangle', 'sawtooth', 'sawtooth'],
      gains: [0.54, 0.26, 0.52, 0.30, 0.20, 0.24],
      filterBase: 240, filterRpm: 0.065, filterThr: 1150, filterQ: 1.4, drive: 0.52,
      whineMul: 0.48, whineGain: 0.11, whineType: 'sine', // Roots supercharger whine
      lopeAmt: 0.24, bovOnShift: false, popOnLift: true, electric: false
    },
    3: {
      cylMul: 1, // direct motor-speed inverter harmonics
      ratios: [1.0, 2.0, 3.0, 4.5, 1.004, 6.0],
      types: ['sine', 'triangle', 'sine', 'sine', 'sine', 'triangle'],
      gains: [0.42, 0.28, 0.20, 0.12, 0.32, 0.08],
      filterBase: 900, filterRpm: 0.25, filterThr: 1600, filterQ: 1.1, drive: 0.0,
      whineMul: 0.62, whineGain: 0.16, whineType: 'sine', // futuristic inverter harmonic
      lopeAmt: 0, bovOnShift: false, popOnLift: false, electric: true
    }
  };

  function makeDriveCurve(amount) {
    const n = 512, curve = new Float32Array(n), k = amount * 18;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = k > 0.01 ? ((1 + k) * x) / (1 + k * Math.abs(x)) : x;
    }
    return curve;
  }

  class GameAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.muted = false;
      this.lastWall = -9;
      this.lastCar = -9;
      this.lastKerb = -9;
      this.lastPop = -9;
      this.lastGear = undefined;
      this.prevThr = 0;
      this.carModel = 0;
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
        comp.threshold.value = -15; comp.knee.value = 18; comp.ratio.value = 5.5;
        comp.attack.value = 0.003; comp.release.value = 0.18;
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

        // --- engine bus: 6 harmonic oscillators -> waveshaper -> exhaust formant + lowpass -> master ---
        this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
        this.engShaper = ctx.createWaveShaper();
        this.engShaper.curve = makeDriveCurve(0.35);
        this.engShaper.oversample = '2x';
        this.engFormant = ctx.createBiquadFilter();
        this.engFormant.type = 'peaking'; this.engFormant.frequency.value = 180; this.engFormant.Q.value = 1.6; this.engFormant.gain.value = 4.5;
        this.engFilter = ctx.createBiquadFilter();
        this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 420; this.engFilter.Q.value = 1.6;
        this.engShaper.connect(this.engFormant);
        this.engFormant.connect(this.engFilter);
        this.engFilter.connect(this.engGain);
        this.engGain.connect(this.master);

        this.oscs = [];
        const prof = CAR_SOUNDS[this.carModel] || CAR_SOUNDS[0];
        for (let i = 0; i < 6; i++) {
          const o = ctx.createOscillator();
          o.type = prof.types[i];
          o.frequency.value = 70 * prof.ratios[i];
          const g = ctx.createGain();
          g.gain.value = prof.gains[i];
          o.connect(g); g.connect(this.engShaper);
          o.start();
          this.oscs.push({ o, g, ratio: prof.ratios[i] });
        }

        // --- cam lope LFO (idle rumble modulation) ---
        this.lopeOsc = ctx.createOscillator();
        this.lopeOsc.type = 'sine'; this.lopeOsc.frequency.value = 11;
        this.lopeGain = ctx.createGain(); this.lopeGain.gain.value = 0;
        this.lopeOsc.connect(this.lopeGain);
        this.lopeGain.connect(this.engGain.gain);
        this.lopeOsc.start();

        // --- forced induction / electric inverter layer ---
        this.whineOsc = ctx.createOscillator();
        this.whineOsc.type = 'sine'; this.whineOsc.frequency.value = 1200;
        this.whineGain = ctx.createGain(); this.whineGain.gain.value = 0;
        this.whineOsc.connect(this.whineGain); this.whineGain.connect(this.master);
        this.whineOsc.start();

        const tSrc = ctx.createBufferSource(); tSrc.buffer = buf; tSrc.loop = true;
        this.turboF = ctx.createBiquadFilter(); this.turboF.type = 'bandpass'; this.turboF.frequency.value = 2400; this.turboF.Q.value = 7.0;
        this.turboG = ctx.createGain(); this.turboG.gain.value = 0;
        tSrc.connect(this.turboF); this.turboF.connect(this.turboG); this.turboG.connect(this.master);
        tSrc.start();

        // --- noise channels ---
        const mkNoise = (type, freq, q) => {
          const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
          const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.8;
          const g = ctx.createGain(); g.gain.value = 0;
          src.connect(f); f.connect(g); g.connect(this.master); src.start();
          return { f, g };
        };
        this.squeal = mkNoise('bandpass', 1050, 6.2);
        this.wind = mkNoise('bandpass', 420, 0.55);
        this.boostN = mkNoise('highpass', 1900, 0.65);
        this.rumble = mkNoise('lowpass', 240, 0.9);

        // --- synthesized ambient soundscape (pure procedural synthesis: noise + biquads + sub-audio LFOs) ---
        const mkAmb = (type, freq, q, gain) => {
          const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
          const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
          const g = ctx.createGain(); g.gain.value = gain;
          src.connect(f); f.connect(g); g.connect(this.master); src.start();
          return { f, g, base: gain };
        };
        this.surf = mkAmb('lowpass', 430, 0.5, 0.045);      // Mediterranean surf washing the shore
        this.breeze = mkAmb('bandpass', 760, 0.55, 0.02);   // breeze through pines & palms
        this.crowd = mkAmb('bandpass', 430, 0.9, 0.018);    // distant grandstand murmur (body)
        this.crowdHi = mkAmb('bandpass', 1050, 1.3, 0.008); // crowd shimmer (upper formant)
        this.roll = mkAmb('lowpass', 170, 0.7, 0);          // tyre rolling contact on tarmac
        this.grit = mkAmb('bandpass', 2300, 0.85, 0);       // surface grain / gravel spray
        // slow surf sets, gusts and crowd swell: sub-audio oscillators summed into the layer gains
        const mkLfo = (freq, depth, param) => {
          const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
          const lg = ctx.createGain(); lg.gain.value = depth;
          o.connect(lg); lg.connect(param); o.start();
        };
        mkLfo(0.13, 0.028, this.surf.g.gain);
        mkLfo(0.08, 0.012, this.surf.g.gain);
        mkLfo(0.21, 0.011, this.breeze.g.gain);
        mkLfo(0.57, 0.007, this.crowd.g.gain);

        this._applyProfile(this.carModel);
        this.started = true;
      } catch (e) {
        console.warn('Audio init failed', e);
        this.ctx = null;
      }
    }

    _applyProfile(id) {
      this.carModel = CAR_SOUNDS[id] ? id : 0;
      if (!this.ctx || !this.oscs) return;
      const p = CAR_SOUNDS[this.carModel], t = this.ctx.currentTime;
      for (let i = 0; i < this.oscs.length; i++) {
        this.oscs[i].o.type = p.types[i];
        this.oscs[i].ratio = p.ratios[i];
        this.oscs[i].g.gain.setTargetAtTime(p.gains[i], t, 0.04);
      }
      this.engFilter.Q.setTargetAtTime(p.filterQ, t, 0.05);
      this.engShaper.curve = makeDriveCurve(p.drive);
      this.whineOsc.type = p.electric ? 'triangle' : 'sine';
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
      const model = (s.carModel | 0);
      if (model !== this.carModel) this._applyProfile(model);
      const prof = CAR_SOUNDS[this.carModel] || CAR_SOUNDS[0];

      const t = this.ctx.currentTime;
      const set = (p, v, k) => p.setTargetAtTime(v, t, k || 0.045);
      const rpm = clamp(s.rpm || 1050, 600, 9800);
      const thr = clamp(s.throttle || 0, 0, 1);
      const spdMs = Math.abs(s.speed || 0);
      const base = prof.electric ? (150 + spdMs * 9.5 + (rpm - 1000) * 0.028) : (rpm * prof.cylMul);

      const active = !!s.active;
      const live = active ? (s.paused ? 0.12 : (s.menu ? 0.44 : 1)) : 0;
      for (let i = 0; i < this.oscs.length; i++) {
        set(this.oscs[i].o.frequency, base * this.oscs[i].ratio, 0.03);
      }
      const boostK = s.boosting ? 1 : 0;
      set(this.engFilter.frequency, prof.filterBase + rpm * prof.filterRpm + thr * prof.filterThr + boostK * 540, 0.045);
      const baseGain = prof.electric ? (0.04 + thr * 0.12 + clamp(spdMs / 80, 0, 1) * 0.10) : (0.14 + thr * 0.25 + (rpm / 9000) * 0.11);
      set(this.engGain.gain, (baseGain + boostK * 0.05) * live, 0.045);

      // cam lope at idle (strongest on Titan Muscle V8)
      const idleAmt = clamp(1 - (rpm - 1050) / 1400, 0, 1);
      set(this.lopeOsc.frequency, 7 + rpm * 0.005, 0.06);
      set(this.lopeGain.gain, prof.lopeAmt * idleAmt * 0.18 * live, 0.06);

      // forced induction / electric inverter harmonic
      if (prof.electric) {
        set(this.whineOsc.frequency, 420 + spdMs * 32 + thr * 280, 0.03);
        set(this.whineGain.gain, (0.02 + clamp(spdMs / 75, 0, 1) * prof.whineGain + thr * 0.04) * live, 0.04);
        set(this.turboG.gain, 0, 0.05);
      } else if (prof.whineType === 'bandpass') {
        // twin-turbo spool whistle
        const spool = clamp((rpm - 2400) / 5600, 0, 1) * (0.25 + 0.75 * thr + 0.4 * boostK);
        set(this.turboF.frequency, 1900 + rpm * 0.34 + boostK * 800, 0.05);
        set(this.turboG.gain, spool * prof.whineGain * live, 0.05);
        set(this.whineGain.gain, 0, 0.05);
      } else if (prof.whineGain > 0) {
        // supercharger whine
        set(this.whineOsc.frequency, rpm * prof.whineMul, 0.03);
        set(this.whineGain.gain, (0.15 + 0.85 * thr + 0.35 * boostK) * clamp(rpm / 6500, 0, 1) * prof.whineGain * live, 0.04);
        set(this.turboG.gain, 0, 0.05);
      } else {
        set(this.whineGain.gain, 0, 0.05);
        set(this.turboG.gain, 0, 0.05);
      }

      const slip = clamp(s.slip || 0, 0, 1.5), spd = clamp(spdMs / 86, 0, 1.25);
      const squeal = (active && !s.menu && !s.off) ? clamp((slip - 0.24) * 0.42, 0, 0.24) * clamp(spdMs / 7, 0, 1) : 0;
      set(this.squeal.g.gain, squeal * live, 0.05);
      set(this.squeal.f.frequency, 880 + slip * 620 + Math.sin(t * 41.0) * 45, 0.04);
      const windG = active ? (spd * spd * 0.22 + spd * 0.025) * (s.menu ? 0 : 1) * (s.paused ? 0.1 : 1) : 0;
      set(this.wind.g.gain, windG, 0.09);
      set(this.wind.f.frequency, 310 + spd * 1020, 0.09);
      set(this.boostN.g.gain, (active && s.boosting && !s.menu) ? (prof.electric ? 0.08 : 0.15) : 0, 0.05);
      const rumbleG = (active && s.off && !s.menu) ? clamp(spdMs / 36, 0, 1) * 0.34 : 0;
      set(this.rumble.g.gain, rumbleG, 0.06);

      // synthesized ambient bed: surf, breeze, crowd murmur, tyre roll & surface grit
      const menuMode = !!s.menu, pausedS = !!s.paused;
      const ambK = active ? (pausedS ? 0.55 : 1) : 0.45;
      set(this.surf.g.gain, (menuMode ? 0.06 : 0.042) * (0.55 + 0.45 * spd) * ambK, 0.25);
      set(this.breeze.g.gain, (0.022 + spd * 0.05) * ambK, 0.2);
      set(this.breeze.f.frequency, 640 + spd * 520 + Math.sin(t * 0.23) * 140, 0.25);
      const excite = clamp(slip * 0.5 + (s.boosting ? 0.35 : 0), 0, 1);
      const crowdK = menuMode ? 0.016 : (0.022 + excite * 0.02 + spd * 0.012);
      set(this.crowd.g.gain, crowdK * ambK, 0.2);
      set(this.crowdHi.g.gain, crowdK * 0.45 * ambK, 0.2);
      const racing = active && !menuMode && !pausedS;
      set(this.roll.g.gain, racing ? Math.min(spd, 1.1) * 0.11 : 0, 0.06);
      set(this.roll.f.frequency, 120 + spd * 300, 0.06);
      set(this.grit.g.gain, racing ? spd * (s.off ? 0.075 : 0.028) : 0, 0.06);
      set(this.grit.f.frequency, (s.off ? 900 : 1900) + spd * 1500, 0.06);

      // kerb strip thump
      if (active && !s.menu && !s.paused && (s.onKerb || 0) > 0.15 && spdMs > 8) {
        const kerbInterval = clamp(0.95 / Math.max(spdMs, 8), 0.028, 0.12);
        if (t - this.lastKerb > kerbInterval) {
          this.lastKerb = t;
          this.tone(92 + Math.random() * 18, 0.032, 'triangle', 0.055 * clamp(spdMs / 45, 0.3, 1), 0, 58);
        }
      }

      // throttle lift overrun crackle / BOV flutter
      if (active && !s.menu && !s.paused && this.prevThr > 0.55 && thr < 0.12 && rpm > 4200 && t - this.lastPop > 0.22) {
        this.lastPop = t;
        if (prof.bovOnShift) this.bovFlutter();
        else if (prof.popOnLift) this.exhaustCrackle();
      }
      this.prevThr = thr;

      // impacts
      const wi = s.wallImpact || 0, ci = s.carImpact || 0;
      if (active && !s.menu && wi > 0.42 && t - this.lastWall > 0.16) {
        this.lastWall = t; this.impact(clamp(wi, 0.25, 1), 0.85);
      }
      if (active && !s.menu && ci > 0.35 && t - this.lastCar > 0.18) {
        this.lastCar = t; this.impact(clamp(ci, 0.25, 1), 0.55);
      }
      // gearshift sound
      if (s.gear !== undefined && this.lastGear !== undefined && s.gear !== this.lastGear && active && !s.menu && s.gear > 0 && this.lastGear > 0) {
        this.shiftPop(this.carModel);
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

    bovFlutter() {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, t = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const t0 = t + i * 0.042;
        const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3400 - i * 450; f.Q.value = 4.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.095 - i * 0.025, t0 + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.04);
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(t0, Math.random()); src.stop(t0 + 0.05);
      }
    }

    exhaustCrackle() {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, t = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const t0 = t + i * (0.04 + Math.random() * 0.05);
        const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 780 + Math.random() * 520;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.14 - i * 0.03, t0 + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.06);
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(t0, Math.random()); src.stop(t0 + 0.07);
      }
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

    shiftPop(model) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      if (model === 3) { this.tone(620, 0.055, 'sine', 0.045, 0, 880); return; }
      if (model === 0) this.bovFlutter();
      const ctx = this.ctx, t = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
      src.playbackRate.value = model === 2 ? 0.9 : 1.4;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = model === 2 ? 850 : 1350; f.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(model === 2 ? 0.20 : 0.16, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.08);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t, Math.random()); src.stop(t + 0.1);
    }

    // Synthesized crowd cheer swell: three band-passed noise bursts with rising/falling envelopes
    cheer(power) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, t = ctx.currentTime, pw = clamp(power || 0.6, 0.1, 1);
      for (let i = 0; i < 3; i++) {
        const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
        src.playbackRate.value = 0.8 + i * 0.18;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass';
        f.frequency.setValueAtTime(380 + i * 260, t); f.frequency.linearRampToValueAtTime(760 + i * 320, t + 0.5);
        f.Q.value = 1.1 + i * 0.3;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.085 * pw * (1 - i * 0.22), t + 0.35 + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.0004, t + 1.5 + i * 0.25);
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(t, Math.random() * 1.2); src.stop(t + 1.9);
      }
    }

    ui() { this.tone(760, 0.055, 'triangle', 0.06); }
    select() { this.tone(980, 0.045, 'triangle', 0.05); }
    beep() { this.tone(620, 0.17, 'square', 0.10); this.tone(310, 0.17, 'sine', 0.08); }
    go() { this.tone(1180, 0.55, 'sawtooth', 0.11); this.tone(590, 0.55, 'square', 0.07); this.cheer(0.9); }
    lap() { this.tone(988, 0.12, 'triangle', 0.10); this.tone(1318, 0.26, 'triangle', 0.10, 0.1); this.cheer(0.55); }
    best() { this.tone(784, 0.1, 'triangle', 0.10); this.tone(1046, 0.1, 'triangle', 0.10, 0.08); this.tone(1568, 0.3, 'triangle', 0.09, 0.16); this.cheer(0.85); }
    warn() { this.tone(440, 0.12, 'square', 0.05); this.tone(330, 0.12, 'square', 0.05, 0.14); }
    finish() {
      const notes = [523, 659, 784, 1047, 1318, 1568];
      for (let i = 0; i < notes.length; i++) this.tone(notes[i], 0.42, 'triangle', 0.10, i * 0.09);
      this.tone(261, 0.9, 'sawtooth', 0.05, 0.1);
      this.cheer(1.0);
    }
    countdownTick() { this.tone(700, 0.08, 'square', 0.08); }
  }

  global.GameAudio = GameAudio;
})(window);
