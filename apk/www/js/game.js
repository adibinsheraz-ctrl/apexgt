/* APEX GT — game orchestration: sessions, race rules, timing, input, AI, loop */
(function (global) {
  'use strict';
  const { clamp, mod } = global.MathX;
  const { Vehicle, AIDriver, collideVehicles } = global.Physics;
  const STORE_KEY = 'apexgt_settings_v1';
  const NAME_KEY = 'apexgt_player_name_v1';
  const DEFAULTS = { mode: 'gp', laps: 3, difficulty: 'pro', theme: 'golden', gearbox: 'auto', quality: 'high', livery: 0, carModel: 0, muted: false, camMode: 'chase', playerName: '' };
  const FIXED_DT = 1 / 60;
  const COUNTDOWN = 3.6;
  const SHOWROOM_SLOT = 2;
  const AI_OFFSETS = [0.004, 0.001, -0.003, -0.007, -0.011];

  function cleanPlayerName(raw) {
    const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9_ -]/g, '').trim().slice(0, 8);
    return cleaned.length >= 3 ? cleaned : '';
  }

  function loadSettings() {
    const s = Object.assign({}, DEFAULTS);
    try {
      const raw = global.localStorage.getItem(STORE_KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (['gp', 'ta', 'practice'].indexOf(o.mode) >= 0) s.mode = o.mode;
        if ([2, 3, 5, 7].indexOf(+o.laps) >= 0) s.laps = +o.laps;
        if (['rookie', 'pro', 'ace'].indexOf(o.difficulty) >= 0) s.difficulty = o.difficulty;
        if (['golden', 'midday', 'twilight'].indexOf(o.theme) >= 0) s.theme = o.theme;
        s.gearbox = 'auto';
        if (['high', 'ultra', '8k'].indexOf(o.quality) >= 0) s.quality = o.quality;
        if (o.livery >= 0 && o.livery < 8) s.livery = o.livery | 0;
        if (['chase', 'wide', 'hood', 'orbit'].indexOf(o.camMode) >= 0) s.camMode = o.camMode;
        if (o.carModel !== undefined && o.carModel >= 0 && o.carModel <= 3) s.carModel = o.carModel | 0;
        if (o.playerName) s.playerName = cleanPlayerName(o.playerName);
        s.muted = !!o.muted;
      }
      const savedName = global.localStorage.getItem(NAME_KEY);
      if (savedName) {
        const valid = cleanPlayerName(savedName);
        if (valid) s.playerName = valid;
      }
    } catch (e) { /* file:// storage can be unavailable — defaults are fine */ }
    return s;
  }

  function countdownLights(t) {
    const el = COUNTDOWN - t;
    if (el < 0.15) return 0;
    return Math.min(5, 1 + Math.floor((el - 0.15) / 0.62));
  }
  function fmt(t) {
    if (t == null || !isFinite(t) || t <= 0) return '—';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }

  class Game {
    constructor(track, renderer) {
      this.track = track;
      this.renderer = renderer;
      this.settings = loadSettings();
      this.screen = 'loading';
      this.paused = false;
      this.keys = {};
      this.touch = {};
      this.race = null;
      this.time = 0;
      this.fps = 60;
      this._fpsN = 0; this._fpsT = 0;
      this._acc = 0; this._last = 0;
      this._transitioning = false;
      this.goShown = false;

      this.audio = new global.GameAudio();
      this.audio.muted = !!this.settings.muted;
      if (this.settings.playerName) global.UI.CFG.player.name = this.settings.playerName;

      this.showroom = this._makeShowroom();
      this.renderState = {
        cars: [this.showroom], player: this.showroom, menu: true, camMode: 'chase', orbitAngle: 0.72,
        theme: this.settings.theme, quality: this.settings.quality, lights: { on: 0, green: false },
        fade: 1, paused: false, camSnap: true, fxFreeze: false
      };
      global.HUD.init(track);
      global.UI.init(this);
      global.HUD.setMuteIcon(this.audio.muted);
      this._bindEvents();
    }

    _makeShowroom() {
      const slot = this.track.grid[SHOWROOM_SLOT];
      const P = global.UI.CFG.player;
      const car = new Vehicle(this.track, {
        name: P.name, team: P.team, isPlayer: true, number: P.number, colorSet: this.settings.livery,
        carModel: this.settings.carModel,
        start: { x: slot.x, z: slot.z, heading: slot.heading }
      });
      car.isAI = false;
      return car;
    }

    // ------------------------------------------------------------------ events
    _bindEvents() {
      global.addEventListener('keydown', e => this._onKeyDown(e));
      global.addEventListener('keyup', e => { this.keys[e.code] = false; });
      global.addEventListener('blur', () => {
        this.keys = {}; this.touch = {};
        if (this._lockAutoPause) return;
        if (this.screen === 'race' && this.race && (this.race.state === 'racing' || this.race.state === 'countdown') && !this.paused && !this._transitioning) this.togglePause(true);
      });
      document.addEventListener('visibilitychange', () => {
        if (this._lockAutoPause) return;
        if (document.hidden && this.screen === 'race' && this.race && this.race.state !== 'finished' && !this.paused) this.togglePause(true);
      });
      global.addEventListener('pointerdown', () => { this.audio.init(); this.audio.resume(); }, { passive: true });
    }

    _onKeyDown(e) {
      const code = e.code;
      if (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Space') e.preventDefault();
      if (e.repeat) return;
      this.audio.init(); this.audio.resume();
      if (code === 'KeyM') { this.toggleMute(); return; }
      if (this.screen === 'menu') {
        if (code === 'Enter' || code === 'NumpadEnter') {
          const ov = document.getElementById('overlay-settings');
          if (ov && !ov.classList.contains('hidden')) {
            ov.classList.add('hidden');
            this.startRace();
          } else if (this.settings.playerName && this.settings.playerName.length >= 3) {
            global.UI.openSetupMenu(this);
          } else {
            global.UI.promptPlayerName(this);
          }
        }
        return;
      }
      if (this.screen === 'results') {
        if (code === 'Enter' || code === 'NumpadEnter') this.restartRace();
        else if (code === 'Escape') this.quitToMenu();
        return;
      }
      if (this.screen === 'race') {
        if (code === 'KeyP' || code === 'Escape') {
          if (this.race && this.race.state !== 'finished') this.togglePause();
          return;
        }
        if (this.paused) { this.keys[code] = true; return; }
        if (code === 'KeyC') {
          if (this.race && (this.race.state === 'countdown' || this.race.state === 'racing')) this.toggleCamera();
          return;
        }
        if (code === 'KeyR') { this.resetPlayer(); return; }
        this.keys[code] = true;
      }
    }

    inputForPlayer() {
      const k = this.keys, t = this.touch;
      const left = k.KeyA || k.ArrowLeft || t.left, right = k.KeyD || k.ArrowRight || t.right;
      const boost = !!(k.ShiftLeft || k.ShiftRight || t.boost);
      return {
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        // Boost automatically engages full forward throttle — no need to hold Gas
        throttle: (k.KeyW || k.ArrowUp || t.throttle || boost) ? 1 : 0,
        brake: (k.KeyS || k.ArrowDown || t.brake) ? 1 : 0,
        handbrake: !!(k.Space || t.handbrake),
        boost
      };
    }

    // ------------------------------------------------------------------ settings
    setSetting(key, val) {
      if (this.settings[key] === val) return;
      this.settings[key] = val;
      if (key === 'theme') this.renderState.theme = val;
      if (key === 'quality') this.renderState.quality = val;
      if (key === 'livery') { this.showroom.colorSet = val; }
      if (key === 'playerName') {
        const valid = cleanPlayerName(val);
        this.settings.playerName = valid;
        if (valid) {
          global.UI.CFG.player.name = valid;
          this.showroom.name = valid;
          if (this.race && this.race.player) this.race.player.name = valid;
          try { global.localStorage.setItem(NAME_KEY, valid); } catch (e) { /* ignore */ }
        }
      }
      if (key === 'carModel') {
        this.showroom.carModel = val;
        if (global.Physics && global.Physics.CAR_SPECS) this.showroom.spec = global.Physics.CAR_SPECS[val] || global.Physics.CAR_SPECS[0];
        this.audio.carModel = val;
      }
      this.saveSettings();
      global.UI.syncSettings(this.settings);
    }
    saveSettings() {
      try { global.localStorage.setItem(STORE_KEY, JSON.stringify(this.settings)); } catch (e) { /* ignore */ }
    }
    toggleMute() {
      this.audio.init();
      const m = this.audio.toggleMute();
      this.settings.muted = m;
      this.saveSettings();
      global.HUD.setMuteIcon(m);
      global.UI.refreshPauseAudio();
    }

    // ------------------------------------------------------------------ transitions
    fadeThrough(fn) {
      if (this._transitioning) return;
      this._transitioning = true;
      const f = global.UI.els.fade;
      f.classList.add('on');
      setTimeout(() => {
        try { fn(); } catch (e) { console.error(e); }
        requestAnimationFrame(() => requestAnimationFrame(() => {
          f.classList.remove('on'); this._transitioning = false;
        }));
      }, 280);
    }

    startRace() {
      if (this.screen !== 'menu' || this._transitioning) return;
      if (!this.settings.playerName || this.settings.playerName.length < 3) {
        global.UI.promptPlayerName(this);
        return;
      }
      this.audio.init();
      this.fadeThrough(() => this.beginRace());
    }
    restartRace() {
      if (this._transitioning) return;
      this.audio.init();
      this.fadeThrough(() => this.beginRace());
    }
    quitToMenu() {
      if (this._transitioning) return;
      this.fadeThrough(() => this.enterMenu());
    }

    enterMenu() {
      this.screen = 'menu';
      this.paused = false;
      this.race = null;
      this.keys = {}; this.touch = {};
      const s = this.settings, rs = this.renderState;
      this.showroom.colorSet = s.livery;
      this.showroom.carModel = s.carModel;
      rs.menu = true; rs.player = this.showroom; rs.cars = [this.showroom];
      rs.camMode = 'chase'; rs.orbitAngle = 0.72; rs.lights.on = 0; rs.lights.green = false;
      rs.paused = false; rs.fxFreeze = false; rs.camSnap = true;
      rs.theme = s.theme; rs.quality = s.quality;
      this.renderer.clearFx();
      global.HUD.resetBoard();
      global.UI.syncSettings(s);
      global.UI.showMenu();
    }

    // ------------------------------------------------------------------ race setup
    beginRace() {
      const s = this.settings, tr = this.track, CFG = global.UI.CFG;
      this.paused = false; this.goShown = false;
      this.keys = {}; this.touch = {};
      this._acc = 0; this._last = performance.now();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

      const mode = s.mode;
      const totalLaps = mode === 'gp' ? s.laps : (mode === 'ta' ? 5 : Infinity);
      const diff = CFG.diffParams[s.difficulty] || CFG.diffParams.pro;
      const playerSlot = mode === 'gp' ? 5 : (mode === 'ta' ? 0 : 3);
      const aiSlots = mode === 'ta' ? [] : (mode === 'gp' ? [0, 1, 2, 3, 4] : [0, 1, 2, 4, 5]);
      const driverAuto = true;

      const makeCar = (info, slotIdx, colorSet, isPlayer, aiIndex, carModel) => {
        const slot = tr.grid[slotIdx];
        const car = new Vehicle(tr, {
          name: info.name, team: info.team, isPlayer, number: info.number, colorSet,
          carModel: carModel | 0,
          auto: isPlayer ? driverAuto : true,
          start: { x: slot.x, z: slot.z, heading: slot.heading }
        });
        car.isAI = !isPlayer; car.isPlayer = isPlayer;
        car.gridSlot = slotIdx; car.lapsDone = 0; car.lap = 0; car.started = false;
        car.raceTime = 0; car.finishTime = 0; car.finishPlace = 0; car.lastLap = 0; car.bestLap = 0; car.lapTimes = [];
        car.lapStart = 0; car.wrongWayTime = 0;
        car.carModel = carModel || 0;
        if (!isPlayer) {
          const skill = Math.min(0.995, Math.max(0.80, diff.skill + (AI_OFFSETS[aiIndex] || 0)));
          car.driver = new AIDriver(car, tr, {
            name: info.name, team: info.team, number: info.number, colorSet,
            skill, lineScale: diff.lineScale, aggression: diff.aggression, boostSkill: diff.boostSkill,
            laneBias: [-0.25, 0.2, -0.1, 0.3, -0.2][aiIndex] || 0
          });
        }
        return car;
      };

      const cars = [];
      const P = CFG.player;
      const playerCar = makeCar(P, playerSlot, s.livery, true, -1, s.carModel);
      for (let i = 0; i < aiSlots.length; i++) {
        const info = CFG.roster[i];
        const colorSet = (s.livery + 1 + i) % 8;
        const ai = makeCar(info, aiSlots[i], colorSet, false, i, (s.carModel + 1 + i) % 4);
        ai.startOrder = aiSlots[i] + 1;
        cars.push(ai);
      }
      playerCar.startOrder = playerSlot + 1;
      cars.push(playerCar);
      cars.sort((a, b) => a.gridSlot - b.gridSlot);

      const race = {
        mode, lapsTotal: totalLaps, cars, player: playerCar, raceTime: 0,
        state: 'countdown', countdown: COUNTDOWN, results: null,
        finishDelay: 0, resultsShown: false, wrongWay: 0, wrongWarned: false,
        topSpeed: 0, goTimer: 0, resetCooldown: 0,
        gridOrder: cars.slice().sort((a, b) => a.gridSlot - b.gridSlot)
      };
      this.race = race;
      this.screen = 'race';
      this.renderer.clearFx();

      const rs = this.renderState;
      rs.menu = false; rs.player = playerCar; rs.cars = cars; rs.paused = false; rs.fxFreeze = false;
      rs.camMode = s.camMode; rs.orbitAngle = undefined; rs.camSnap = true;
      rs.lights.on = 0; rs.lights.green = false;
      rs.theme = s.theme; rs.quality = s.quality;

      global.HUD.resetBoard();
      global.HUD.setCam(CFG.camLabels[s.camMode] || 'CHASE');
      global.HUD.setMuteIcon(this.audio.muted);
      global.UI.showRace();
      global.UI.syncSettings(s);
    }

    // ------------------------------------------------------------------ rules & simulation
    progressOf(c) { return (c.lapsDone || 0) + c.trackU - (c.started ? 0 : 1); }

    standings() {
      const r = this.race; if (!r) return [];
      const prog = this.progressOf.bind(this);
      return r.cars.slice().sort((a, b) => {
        if (a.finished && b.finished) return a.finishTime - b.finishTime;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return prog(b) - prog(a);
      });
    }

    onLineCross(c) {
      const r = this.race;
      if (!c.started) {
        c.started = true; c.lap = 1; c.lapStart = c.raceTime;
        return;
      }
      const lt = c.raceTime - c.lapStart;
      if (lt <= 0.5) { c.lapStart = c.raceTime; return; }
      const prevBest = c.bestLap || 0;
      c.lastLap = lt; c.lapTimes.push(lt);
      const isBest = !prevBest || lt < prevBest;
      if (isBest) c.bestLap = lt;
      c.lapStart = c.raceTime;
      c.lapsDone++;
      const total = r.lapsTotal;
      const isFinal = c.lapsDone >= total;

      if (c.isPlayer && !isFinal) {
        const delta = prevBest ? (lt - prevBest) : 0;
        if (isBest) {
          this.audio.best();
          global.HUD.toast('LAP ' + c.lapsDone + ' · ' + fmt(lt) +
            '<small>' + (prevBest ? 'FASTEST LAP · ' + (delta >= 0 ? '+' : '−') + Math.abs(delta).toFixed(3) : 'FASTEST LAP · FIRST FLYER') + '</small>', 'purple', 2900);
        } else {
          this.audio.lap();
          global.HUD.toast('LAP ' + c.lapsDone + ' · ' + fmt(lt) + '<small>+' + delta.toFixed(3) + ' OFF BEST ' + fmt(prevBest) + '</small>', 'gold', 2500);
        }
      } else if (!c.isPlayer && isBest && c.finished === false && c.lapsDone === 1) {
        // no toast for rival opening laps
      }
      if (isFinal) {
        c.finished = true; c.finishTime = c.raceTime;
        if (c.isPlayer) this.onPlayerFinished();
      }
    }

    onPlayerFinished() {
      const r = this.race, p = r.player;
      r.state = 'finished';
      r.resultsShown = false;
      this.goShown = false;
      global.HUD.flashGo(false);
      global.HUD.setLights(0, false, false);
      this.fastForwardAI();
      r.results = this.buildResults();
      const me = r.results.rows.find(x => x.isPlayer);
      global.HUD.setBanner('CHEQUERED FLAG<small>FINISHED P' + (me ? me.pos : 1) + ' · ' + fmt(p.finishTime) + '</small>');
      this.audio.finish();
      r.finishDelay = 1.75;
      const rs = this.renderState;
      rs.camMode = 'orbit'; rs.orbitAngle = undefined; rs.camSnap = true;
    }

    fastForwardAI() {
      const r = this.race, dt = FIXED_DT;
      let guard = 0;
      while (guard++ < 60 * 200) {
        const active = [];
        for (const c of r.cars) {
          if (c.isPlayer || c.finished) continue;
          active.push(c);
          c.raceTime += dt;
          c.update(dt, c.driver.computeInput(dt, r.cars));
          if (c.prevU > 0.78 && c.trackU < 0.22) this.onLineCross(c);
        }
        if (!active.length) break;
        collideVehicles(active);
      }
      // anything still running when the clock runs out is classified as not finished
    }

    buildResults() {
      const r = this.race;
      const finished = r.cars.filter(c => c.finished).sort((a, b) => a.finishTime - b.finishTime);
      const prog = this.progressOf.bind(this);
      const unfinished = r.cars.filter(c => !c.finished).sort((a, b) => prog(b) - prog(a));
      const ordered = finished.concat(unfinished);
      const rows = ordered.map((c, i) => ({
        pos: i + 1, name: c.name, team: c.team, number: c.number, colorSet: c.colorSet, isPlayer: c === r.player,
        bestLap: c.bestLap || 0, lastLap: c.lastLap || 0, lapsDone: c.lapsDone || 0,
        finished: !!c.finished, totalTime: c.finished ? c.finishTime : 0, driver: c
      }));
      let fastestLap = null;
      for (const c of r.cars) {
        if (c.bestLap > 0 && (!fastestLap || c.bestLap < fastestLap.time)) fastestLap = { time: c.bestLap, driver: c };
      }
      return { rows, fastestLap, topSpeed: r.topSpeed || 0, order: ordered };
    }

    endSession() {
      const r = this.race;
      if (!r || r.mode !== 'practice' || r.state === 'finished') return;
      this.paused = false;
      this.renderState.paused = false;
      this.keys = {}; this.touch = {};
      const ordered = this.standings();
      const rows = ordered.map((c, i) => ({
        pos: i + 1, name: c.name, team: c.team, number: c.number, colorSet: c.colorSet, isPlayer: c === r.player,
        bestLap: c.bestLap || 0, lastLap: c.lastLap || 0, lapsDone: c.lapsDone || 0,
        finished: c.lapsDone > 0, totalTime: 0, driver: c
      }));
      let fastestLap = null;
      for (const c of r.cars) {
        if (c.bestLap > 0 && (!fastestLap || c.bestLap < fastestLap.time)) fastestLap = { time: c.bestLap, driver: c };
      }
      r.results = { rows, fastestLap, topSpeed: r.topSpeed || 0, order: ordered };
      r.state = 'finished'; r.resultsShown = true;
      this.screen = 'results';
      const rs = this.renderState;
      rs.camMode = 'orbit'; rs.orbitAngle = undefined; rs.camSnap = true; rs.fxFreeze = true;
      global.HUD.setLights(0, false, false);
      global.UI.showResults(this);
    }

    // ------------------------------------------------------------------ controls
    togglePause(force) {
      const r = this.race;
      if (!r || this.screen !== 'race' || r.state === 'finished') return;
      const np = force !== undefined ? !!force : !this.paused;
      if (np === this.paused) return;
      this.paused = np;
      this.renderState.paused = np;
      global.UI.setPaused(np, this);
      if (np) { this.keys = {}; this.touch = {}; this.audio.ui(); }
      this._last = performance.now();
    }

    toggleCamera() {
      const CFG = global.UI.CFG, s = this.settings;
      if (this.race && this.race.state === 'finished') return;
      const next = CFG.cams[(CFG.cams.indexOf(s.camMode) + 1) % CFG.cams.length];
      s.camMode = next;
      this.renderState.camMode = next;
      this.renderState.camSnap = true;
      global.HUD.setCam(CFG.camLabels[next]);
      this.saveSettings();
      this.audio.ui();
    }

    resetPlayer() {
      const r = this.race, tr = this.track;
      if (!r || r.state !== 'racing') return;
      const c = r.player;
      if (c.finished) return;
      const pose = tr.poseAtDistance(c.s, 0);
      c.x = pose.x; c.z = pose.z; c.heading = pose.heading;
      c.vx = 0; c.vz = 0; c.yawRate = 0; c.speed = 0; c.vLong = 0; c.vLat = 0;
      c.steer = 0; c.steerNorm = 0; c.frontWheelAngle = 0; c.gear = 1; c.rpm = global.Physics.CAR.idleRpm;
      c.shiftTimer = 0; c.reverseHold = 0; c.wheelLock = 0; c.wheelSpin = 0;
      c.axSmooth = 0; c.aySmooth = 0; c.wallImpact = 0; c.carImpact = 0;
      c.trackIdx = tr.indexOfU(pose.s / tr.length);
      c.proj = tr.project(c.x, c.z, c.trackIdx, 20);
      c.trackIdx = c.proj.idx; c.s = c.proj.s; c.trackU = c.proj.u; c.prevU = c.proj.u;
      r.wrongWay = 0; r.wrongWarned = false;
      global.HUD.setWarn(false);
      global.HUD.toast('CAR RESET<small>BACK ON TRACK</small>', '', 1100);
      this.audio.ui();
    }

    // ------------------------------------------------------------------ fixed step
    stepFixed(dt) {
      const r = this.race; if (!r) return;
      if (r.state === 'countdown') {
        const before = countdownLights(r.countdown);
        r.countdown -= dt;
        const after = countdownLights(Math.max(0, r.countdown));
        if (after > before) { this.audio.beep(); this.audio.countdownTick(); }
        if (r.countdown <= 0) {
          r.state = 'racing'; r.raceTime = 0;
          for (const c of r.cars) { c.raceTime = 0; c.lapStart = 0; }
          this.goShown = true; r.goTimer = 1.2;
          this.audio.go();
          global.HUD.flashGo(true);
        }
        return;
      }
      if (r.state !== 'racing') return;
      r.raceTime += dt;

      for (const c of r.cars) {
        if (c.isPlayer) {
          if (c.finished) continue;
          c.raceTime = r.raceTime;
          c.update(dt, this.inputForPlayer());
          if (c.prevU > 0.78 && c.trackU < 0.22) this.onLineCross(c);
        } else {
          // finished rivals keep circulating on a cool-down lap, untimed
          if (!c.finished) c.raceTime = r.raceTime;
          c.update(dt, c.driver.computeInput(dt, r.cars));
          if (!c.finished && c.prevU > 0.78 && c.trackU < 0.22) this.onLineCross(c);
          if (r.state !== 'racing') break;
        }
      }
      collideVehicles(r.cars);

      const p = r.player;
      if (!p.finished && r.state === 'racing') {
        const kmh = Math.abs(p.speed) * 3.6;
        if (kmh > r.topSpeed) r.topSpeed = Math.round(kmh);
        const fdot = Math.cos(p.heading) * p.proj.tx + Math.sin(p.heading) * p.proj.tz;
        if (p.speed > 3 && fdot < -0.25) r.wrongWay = Math.min(2.5, r.wrongWay + dt);
        else r.wrongWay = Math.max(0, r.wrongWay - dt * 3);
        if (r.wrongWay > 0.85 && !r.wrongWarned) { r.wrongWarned = true; this.audio.warn(); }
        if (r.wrongWay <= 0.4) r.wrongWarned = false;
      }
    }

    // ------------------------------------------------------------------ per-frame
    updateAudio(dt) {
      const a = this.audio;
      if (!a.ctx) return;
      let s;
      if (this.screen === 'menu') {
        s = { active: true, menu: true, carModel: this.settings.carModel, rpm: 980 + Math.sin(this.time * 1.4) * 35, throttle: 0, speed: 0, slip: 0, off: false, onKerb: 0, boosting: false, gear: 1 };
      } else if (this.race) {
        const r = this.race, c = r.player, k = this.keys, t = this.touch;
        const thrIn = (k.KeyW || k.ArrowUp || t.throttle || k.ShiftLeft || k.ShiftRight || t.boost) ? 1 : 0;
        const paused = this.paused;
        let rpm = c.rpm, thr = c.throttleOut || 0, spd = Math.abs(c.speed || 0), slip = Math.max((c.wheelSpin || 0) * 0.9, Math.abs(c.slipAngleR || 0) * 3.4);
        let off = !!c.offTrack, boosting = !!c.boosting;
        if (r.state === 'countdown') {
          thr = thrIn; rpm = 1150 + thrIn * (4800 + 420 * Math.sin(this.time * 6.5)); spd = 0; slip = 0; off = false; boosting = false;
        } else if (r.state === 'finished') {
          thr = 0; rpm = 1100 + Math.sin(this.time * 1.5) * 30; spd = 0; slip = 0; off = false; boosting = false;
        }
        if (paused) { thr = 0; spd = 0; slip = 0; off = false; boosting = false; }
        s = {
          active: !paused, paused, menu: false, carModel: c.carModel | 0, rpm, throttle: paused ? 0 : thr, speed: spd, slip, off, onKerb: paused ? 0 : (c.onKerb || 0), boosting,
          gear: c.gear,
          wallImpact: (paused || r.state !== 'racing') ? 0 : c.wallImpact,
          carImpact: (paused || r.state !== 'racing') ? 0 : c.carImpact
        };
      } else s = { active: false };
      a.update(s, dt);
    }

    frame(dt, now) {
      this.time += dt;
      this._fpsN++; this._fpsT += dt;
      if (this._fpsT >= 0.5) {
        this.fps = Math.round(this._fpsN / this._fpsT);
        this._fpsN = 0; this._fpsT = 0;
        if (global.UI.els.footFps) global.UI.els.footFps.textContent = this.fps + ' FPS';
      }
      const rs = this.renderState, s = this.settings;

      if (this.screen === 'menu') {
        rs.menu = true; rs.paused = false; rs.fxFreeze = false; rs.cars = [this.showroom]; rs.player = this.showroom;
        rs.orbitAngle = 0.72 + Math.sin(this.time * 0.2) * 0.44;
        rs.lights.on = 0; rs.lights.green = false;
        this.showroom.colorSet = s.livery;
        this.showroom.carModel = s.carModel;
      } else if (this.screen === 'race') {
        const r = this.race;
        if (!this.paused) {
          this._acc += dt;
          let steps = 0;
          while (this._acc >= FIXED_DT && steps < 5) { this.stepFixed(FIXED_DT); this._acc -= FIXED_DT; steps++; }
          if (steps >= 5) this._acc = 0;
          if (this.goShown) {
            r.goTimer -= dt;
            if (r.goTimer <= 0) { this.goShown = false; global.HUD.flashGo(false); }
          }
          if (r.state === 'finished' && !r.resultsShown) {
            r.finishDelay -= dt;
            if (r.finishDelay <= 0) {
              r.resultsShown = true; this.screen = 'results';
              global.HUD.setBanner('');
              global.UI.showResults(this);
            }
          }
        }
        rs.menu = false; rs.player = r.player; rs.cars = r.cars; rs.paused = this.paused;
        rs.fxFreeze = r.state === 'finished';
        if (r.state === 'countdown') {
          const on = countdownLights(r.countdown);
          rs.lights.on = on; rs.lights.green = false;
          global.HUD.setLights(on, false, true);
        } else if (r.state === 'racing' && r.raceTime < 1.25) {
          rs.lights.on = 0; rs.lights.green = true;
          global.HUD.setLights(0, true, true);
        } else {
          rs.lights.on = 0; rs.lights.green = false;
          global.HUD.setLights(0, false, false);
        }
        if (r.state !== 'finished') rs.orbitAngle = undefined;
        global.HUD.setWarn(r.state === 'racing' && r.wrongWay > 0.8);
        if (this.screen === 'race') global.HUD.update(this, now);
      } else if (this.screen === 'results') {
        const r = this.race;
        if (r) {
          rs.menu = false; rs.player = r.player; rs.cars = r.cars; rs.paused = false; rs.fxFreeze = true;
          rs.camMode = 'orbit'; rs.orbitAngle = undefined; rs.lights.on = 0; rs.lights.green = false;
        }
      }

      rs.theme = s.theme; rs.quality = s.quality;
      this.updateAudio(dt);
      this.renderer.render(rs, dt);
    }

    startLoop() {
      this._last = performance.now(); this._acc = 0;
      const loop = (now) => {
        const raw = (now - this._last) / 1000; this._last = now;
        const dt = Math.min(0.1, Math.max(0.0001, raw));
        try { this.frame(dt, now); } catch (e) {
          if (!this._errShown) { this._errShown = true; console.error('Frame error:', e); global.UI.loadError('Runtime error: ' + (e && e.message || e)); }
        }
        global.requestAnimationFrame(loop);
      };
      global.requestAnimationFrame(loop);
    }
  }

  // ------------------------------------------------------------------ bootstrap
  function raf() { return new Promise(r => global.requestAnimationFrame(() => setTimeout(r, 0))); }

  async function boot() {
    const UI = global.UI;
    try {
      UI.setLoading(8, 'LOADING CIRCUIT DATA…');
      await raf();
      const track = new Track();
      UI.setLoading(20, 'BUILDING COASTLINE, PROPS & LIGHTING…');
      await raf();
      const canvas = document.getElementById('gl');
      const renderer = new global.Renderer(canvas, track);
      UI.setLoading(86, 'WARMING UP SHADERS & HUD…');
      await raf();
      const game = new Game(track, renderer);
      global.APEX = game;
      UI.setLoading(100, 'READY TO RACE');
      await raf();
      UI.hideLoading();
      game.enterMenu();
      game.startLoop();
    } catch (e) {
      console.error(e);
      UI.loadError((e && e.message) ? e.message : String(e));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // Register local asset cache Service Worker on HTTP/HTTPS for smooth low-end & offline loads
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    global.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  global.Game = Game;
})(window);
