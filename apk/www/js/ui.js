/* APEX GT — menus, setup controls, pause & results overlays, touch controls */
(function (global) {
  'use strict';

  const CFG = {
    modes: [
      { id: 'gp', label: 'GRAND PRIX' },
      { id: 'ta', label: 'TIME ATTACK' },
      { id: 'practice', label: 'PRACTICE' }
    ],
    laps: [{ value: 2, label: '2' }, { value: 3, label: '3' }, { value: 5, label: '5' }, { value: 7, label: '7' }],
    difficulties: [
      { id: 'rookie', label: 'ROOKIE' }, { id: 'pro', label: 'PRO' }, { id: 'ace', label: 'ACE' }
    ],
    diffParams: {
      rookie: { skill: 0.868, aggression: 0.25, lineScale: 0.82, boostSkill: false },
      pro: { skill: 0.928, aggression: 0.55, lineScale: 0.88, boostSkill: true },
      ace: { skill: 0.974, aggression: 0.82, lineScale: 0.925, boostSkill: true }
    },
    themes: [
      { id: 'golden', label: 'GOLDEN HOUR', pill: '18:42 GOLDEN HOUR' },
      { id: 'midday', label: 'MIDDAY', pill: '13:15 MIDDAY SUN' },
      { id: 'twilight', label: 'TWILIGHT', pill: '21:40 TWILIGHT' }
    ],
    qualities: [{ id: 'high', label: 'HIGH' }, { id: 'ultra', label: 'ULTRA' }, { id: '8k', label: '8K ULTRA' }],
    qualityNotes: {
      high: '<b>HIGH</b> Native internal resolution · 2048 shadows · FXAA · tuned for smooth frame rates on integrated GPUs.',
      ultra: '<b>ULTRA</b> 1.5× supersampling up to 4K · 3072 shadow map · full bloom chain & particle FX.',
      '8k': '<b>8K ULTRA</b> 2× SSAA target up to 7680 px wide · 4096 shadows · full FX. HDR supersampling — needs a high-end GPU.'
    },
    liveryNames: ['STRIPE', 'FLAME', 'SPLINTER', 'CHEVRON', 'SUNBURST', 'CAMO', 'LIGHTNING', 'SWOOSH'],
    cams: ['chase', 'wide', 'hood', 'orbit'],
    camLabels: { chase: 'CHASE', wide: 'WIDE', hood: 'HOOD', orbit: 'ORBIT' },
    roster: [
      { name: 'VEGA', team: 'SOLARIS', number: 11 },
      { name: 'KOBE', team: 'KESTREL', number: 23 },
      { name: 'ROSSI', team: 'CORSA NERA', number: 44 },
      { name: 'HALL', team: 'NORTHSTAR', number: 16 },
      { name: 'MOREN', team: 'AURELIA', number: 63 }
    ],
    player: { name: 'DRIVER', team: 'APEX FACTORY', number: 7 }
  };

  const $ = id => document.getElementById(id);
  function fmtT(t) {
    if (t == null || !isFinite(t) || t <= 0) return '—';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  const UI = {
    CFG,
    isTouch: (('ontouchstart' in global) || (navigator.maxTouchPoints > 0)) && !(global.matchMedia && global.matchMedia('(hover: hover) and (pointer: fine)').matches),
    _portraitDismissed: false,
    els: {},

    requestLandscapeFullscreen() {
      const docEl = document.documentElement;
      const reqFs = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.msRequestFullscreen;
      const lockOri = () => {
        try {
          if (global.screen && global.screen.orientation && global.screen.orientation.lock) {
            return global.screen.orientation.lock('landscape').catch(() => {});
          }
        } catch (e) { /* ignore */ }
        return Promise.resolve();
      };
      if (reqFs && !document.fullscreenElement && !document.webkitFullscreenElement) {
        try {
          const p = reqFs.call(docEl, { navigationUI: 'hide' });
          if (p && typeof p.then === 'function') {
            p.then(lockOri).catch(() => lockOri());
          } else {
            lockOri();
          }
        } catch (e) {
          lockOri();
        }
      } else {
        lockOri();
      }
    },

    _isPortrait() {
      if (global.visualViewport) return global.visualViewport.height > global.visualViewport.width;
      return global.innerHeight > global.innerWidth;
    },

    _forceResizeSoon() {
      const r = this.game && this.game.renderer;
      if (!r) return;
      global.requestAnimationFrame(() => r.resizeIfNeeded(true));
      clearTimeout(this._oriTimer1);
      clearTimeout(this._oriTimer2);
      this._oriTimer1 = setTimeout(() => r.resizeIfNeeded(true), 160);
      this._oriTimer2 = setTimeout(() => r.resizeIfNeeded(true), 380);
    },

    _syncOrientation() {
      const portrait = this._isPortrait();
      document.body.classList.toggle('is-portrait', portrait);
      document.body.classList.toggle('is-landscape', !portrait);
      // Clear dismissal when user switches back to landscape so future switches behave consistently
      if (!portrait) this._portraitDismissed = false;
      if (this.isTouch) {
        const showPrompt = portrait && !this._portraitDismissed && this.game && this.game.screen === 'menu';
        document.body.classList.toggle('portrait-prompt', !!showPrompt);
      } else {
        document.body.classList.remove('portrait-prompt');
      }
      this._forceResizeSoon();
    },

    init(game) {
      this.game = game;
      const tr = game.track, R = game.renderer;
      this.els = {
        loading: $('loading'), loadFill: $('load-fill'), loadMsg: $('load-msg'), loadErr: $('load-err'),
        menu: $('menu'), hud: $('hud'), fade: $('fade'), touch: $('touch'),
        pause: $('overlay-pause'), results: $('overlay-results'),
        tcLen: $('tc-len'), tcTurns: $('tc-turns'), qnote: $('qnote'), startSub: $('start-sub'),
        pill: document.querySelector('.pill'), livName: null,
        footFps: $('foot-fps'), startBtn: $('btn-start'),
        startLights: $('start-lights'), resBody: $('results-body')
      };
      if (this.isTouch) document.body.classList.add('touch');

      // track card data
      this.els.tcLen.textContent = (tr.length / 1000).toFixed(2) + ' KM';
      let turns = 0, inTurn = false;
      for (let i = 0; i < tr.N; i++) {
        const s = Math.abs(tr.curvature[i]) > 0.0085 ? Math.sign(tr.curvature[i]) : 0;
        if (s !== 0 && !inTurn) { turns++; inTurn = true; } else if (s === 0) inTurn = false;
      }
      this.els.tcTurns.textContent = turns + ' TURNS';

      // ---- setup controls
      const buildSeg = (id, items, key, mapVal) => {
        const box = $(id); box.innerHTML = '';
        items.forEach(it => {
          const b = document.createElement('button');
          b.type = 'button'; b.dataset.value = String(it.value !== undefined ? it.value : it.id);
          b.textContent = it.label;
          b.addEventListener('click', () => {
            const v = mapVal ? mapVal(it) : (it.value !== undefined ? it.value : it.id);
            game.audio.ui();
            game.setSetting(key, v);
          });
          box.appendChild(b);
        });
      };
      buildSeg('opt-mode', CFG.modes, 'mode');
      buildSeg('opt-laps', CFG.laps, 'laps', it => it.value);
      buildSeg('opt-difficulty', CFG.difficulties, 'difficulty');
      buildSeg('opt-theme', CFG.themes, 'theme');
      buildSeg('opt-quality', CFG.qualities, 'quality');
      // car model (4 unique silhouettes, physics & audio profiles)
      buildSeg('opt-carModel', [
        { id: 0, label: 'GT-R' },
        { id: 1, label: 'VORTEX' },
        { id: 2, label: 'TITAN' },
        { id: 3, label: 'HYPERION' }
      ], 'carModel');

      // liveries (each index has its own procedural tattoo / graphic design in carFS)
      const sw = $('opt-livery'); sw.innerHTML = '';
      const LIV = global.RCar.LIVERIES;
      for (let i = 0; i < LIV.length; i++) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'swatch'; b.dataset.value = String(i);
        b.title = CFG.liveryNames[i] || ('LIVERY ' + (i + 1));
        b.style.background = LIV[i].a;
        b.style.boxShadow = 'inset 0 -5px 0 ' + LIV[i].b + ', inset 0 2px 0 ' + LIV[i].c;
        const markStyle = [
          'inset 4px 0 0 ' + LIV[i].b + ', inset -4px 0 0 ' + LIV[i].b,
          'inset 0 -6px 0 ' + LIV[i].b + ', inset 0 -9px 0 ' + LIV[i].c,
          'inset -9px -9px 0 ' + LIV[i].b + ', inset 0 3px 0 ' + LIV[i].c,
          'inset 0 6px 0 ' + LIV[i].b + ', inset 0 -4px 0 ' + LIV[i].c,
          'inset 0 0 0 4px ' + LIV[i].b + ', inset 0 0 0 6px ' + LIV[i].c,
          'inset 8px 8px 0 ' + LIV[i].b + ', inset -4px -4px 0 ' + LIV[i].c,
          'inset 3px 0 0 ' + LIV[i].c + ', inset -6px -4px 0 ' + LIV[i].b,
          'inset 0 -3px 0 ' + LIV[i].b + ', inset 0 3px 0 ' + LIV[i].c
        ][i] || '';
        b.style.boxShadow = markStyle;
        b.addEventListener('click', () => { game.audio.ui(); game.setSetting('livery', i); });
        sw.appendChild(b);
      }
      const nm = document.createElement('span'); nm.className = 'liv-name'; nm.id = 'liv-name'; sw.appendChild(nm);
      this.els.livName = nm;

      // driver name input on Menu 1
      const optName = $('opt-name');
      const menuNameErr = $('menu-name-err');
      const validateMenuName = () => {
        if (!optName) return game.settings.playerName || '';
        const clean = optName.value.toUpperCase().replace(/[^A-Z0-9_ -]/g, '').trim().slice(0, 8);
        if (clean.length >= 3) {
          optName.value = clean;
          game.setSetting('playerName', clean);
          if (menuNameErr) menuNameErr.classList.add('hidden');
          return clean;
        }
        return '';
      };
      if (optName) {
        optName.value = game.settings.playerName || '';
        optName.addEventListener('change', () => { validateMenuName(); });
        optName.addEventListener('input', () => {
          if (menuNameErr && optName.value.trim().length >= 3) menuNameErr.classList.add('hidden');
        });
        optName.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            if (validateMenuName()) this.openSetupMenu(game);
            else if (menuNameErr) menuNameErr.classList.remove('hidden');
          }
        });
      }

      // pre-race driver name prompt modal
      const nameSaveBtn = $('btn-name-save');
      const nameInput = $('input-player-name');
      const nameErr = $('name-err');
      const submitName = () => {
        if (!nameInput) return;
        const clean = nameInput.value.toUpperCase().replace(/[^A-Z0-9_ -]/g, '').trim().slice(0, 8);
        if (clean.length < 3) {
          if (nameErr) nameErr.classList.remove('hidden');
          nameInput.focus();
          return;
        }
        if (nameErr) nameErr.classList.add('hidden');
        game.setSetting('playerName', clean);
        if ($('overlay-name')) $('overlay-name').classList.add('hidden');
        game.audio.ui();
        game.startRace();
      };
      if (nameSaveBtn) nameSaveBtn.addEventListener('click', submitName);
      if (nameInput) {
        nameInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); submitName(); }
        });
        nameInput.addEventListener('input', () => {
          if (nameErr && nameInput.value.trim().length >= 3) nameErr.classList.add('hidden');
        });
      }

      // 2-step menu: Menu 1 START -> Menu 2 SETUP/SETTINGS -> Direct Race
      const settingsOverlay = $('overlay-settings');
      if ($('btn-settings-close') && settingsOverlay) {
        $('btn-settings-close').addEventListener('click', () => {
          game.audio.ui();
          settingsOverlay.classList.add('hidden');
        });
      }
      if (settingsOverlay) {
        settingsOverlay.addEventListener('click', (e) => {
          if (e.target === settingsOverlay) {
            game.audio.ui();
            settingsOverlay.classList.add('hidden');
          }
        });
      }
      if ($('btn-go-race')) {
        $('btn-go-race').addEventListener('click', () => {
          if (this.isTouch) this.requestLandscapeFullscreen();
          if (settingsOverlay) settingsOverlay.classList.add('hidden');
          game.audio.ui();
          game.startRace();
        });
      }

      // ---- button bindings (Menu 1 START opens Menu 2 Setup/Settings)
      this.els.startBtn.addEventListener('click', () => {
        if (this.isTouch) this.requestLandscapeFullscreen();
        game.audio.ui();
        if (validateMenuName()) {
          this.openSetupMenu(game);
        } else {
          if (menuNameErr) menuNameErr.classList.remove('hidden');
          if (optName) optName.focus();
        }
      });
      $('hud-pause').addEventListener('click', () => game.togglePause());
      $('hud-mute').addEventListener('click', () => game.toggleMute());
      if ($('hud-reset')) $('hud-reset').addEventListener('click', () => { game.audio.ui(); game.resetPlayer(); });
      if ($('hud-fs')) $('hud-fs').addEventListener('click', () => { game.audio.ui(); this.requestLandscapeFullscreen(); });
      if ($('hud-cam')) $('hud-cam').addEventListener('click', () => { game.audio.ui(); game.toggleCamera(); });
      $('btn-resume').addEventListener('click', () => { game.audio.ui(); game.togglePause(false); });
      $('btn-restart').addEventListener('click', () => {
        if (this.isTouch) this.requestLandscapeFullscreen();
        game.audio.ui(); game.restartRace();
      });
      $('btn-endsession').addEventListener('click', () => { game.audio.ui(); game.endSession(); });
      $('btn-pause-audio').addEventListener('click', () => { game.toggleMute(); });
      $('btn-quit').addEventListener('click', () => { game.audio.ui(); game.quitToMenu(); });
      $('btn-again').addEventListener('click', () => {
        if (this.isTouch) this.requestLandscapeFullscreen();
        game.audio.ui(); game.restartRace();
      });
      $('btn-res-menu').addEventListener('click', () => { game.audio.ui(); game.quitToMenu(); });

      if ($('btn-landscape')) {
        $('btn-landscape').addEventListener('click', () => {
          game.audio.ui();
          this.requestLandscapeFullscreen();
          this._syncOrientation();
        });
      }
      if ($('btn-portrait-ok')) {
        $('btn-portrait-ok').addEventListener('click', () => {
          game.audio.ui();
          this._portraitDismissed = true;
          this._syncOrientation();
        });
      }

      // unlock audio on first user interaction
      document.addEventListener('pointerdown', () => { game.audio.init(); game.audio.resume(); }, { passive: true });

      // Keep portrait/landscape layout, popups & WebGL canvas in sync on every device
      global.addEventListener('resize', () => this._syncOrientation());
      global.addEventListener('orientationchange', () => this._syncOrientation());
      document.addEventListener('fullscreenchange', () => this._syncOrientation());
      document.addEventListener('webkitfullscreenchange', () => this._syncOrientation());
      if (global.screen && global.screen.orientation && global.screen.orientation.addEventListener) {
        global.screen.orientation.addEventListener('change', () => this._syncOrientation());
      }
      if (global.visualViewport) {
        global.visualViewport.addEventListener('resize', () => this._syncOrientation());
      }
      this._syncOrientation();

      if (this.isTouch) {
        // ---- multi-touch controls with pointer capture (no dropped/stuck inputs)
        const t = this.els.touch;
        t.querySelectorAll('[data-touch]').forEach(btn => {
          const key = btn.dataset.touch;
          const activeIds = new Set();
          const sync = () => {
            const pressed = activeIds.size > 0;
            game.touch[key] = pressed;
            btn.classList.toggle('on', pressed);
          };
          const on = e => {
            e.preventDefault();
            activeIds.add(e.pointerId);
            if (btn.setPointerCapture) {
              try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
            }
            sync();
            game.audio.init();
          };
          const off = e => {
            activeIds.delete(e.pointerId);
            sync();
          };
          btn.addEventListener('pointerdown', on);
          btn.addEventListener('pointerup', off);
          btn.addEventListener('pointercancel', off);
          btn.addEventListener('lostpointercapture', off);
          btn.addEventListener('contextmenu', e => e.preventDefault());
        });
      }
      this.syncSettings(game.settings);
    },

    syncSettings(s) {
      const mark = (id, val) => {
        const box = $(id); if (!box) return;
        box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === String(val)));
      };
      mark('opt-mode', s.mode);
      mark('opt-laps', s.mode === 'gp' ? s.laps : (s.mode === 'ta' ? 5 : -1));
      mark('opt-difficulty', s.mode === 'ta' ? -1 : s.difficulty);
      mark('opt-theme', s.theme);
      mark('opt-quality', s.quality);
      if ($('opt-name') && document.activeElement !== $('opt-name')) $('opt-name').value = s.playerName || '';
      mark('opt-carModel', s.carModel);
      const sw = $('opt-livery');
      if (sw) sw.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === String(s.livery)));
      $('opt-laps').classList.toggle('locked', s.mode !== 'gp');
      $('opt-difficulty').classList.toggle('locked', s.mode === 'ta');
      if (this.els.qnote) this.els.qnote.innerHTML = CFG.qualityNotes[s.quality] || '';
      if (this.els.livName) this.els.livName.textContent = CFG.liveryNames[s.livery] || '';
      const th = CFG.themes.find(t => t.id === s.theme) || CFG.themes[0];
      if (this.els.pill) this.els.pill.innerHTML = 'RIVIERA COAST <i>·</i> ' + th.pill;
      let sub;
      const carNames = ['APEX GT-R', 'VORTEX RS', 'TITAN V8', 'HYPERION E-GT'];
      const carTags = [
        'TWIN-TURBO V8 · 690 BHP · ACTIVE AERO',
        '9000 RPM V10 · 640 BHP · ULTRA-LIGHT',
        'SUPERCHARGED V8 · 780 BHP · DRIFT TORQUE',
        'TRI-MOTOR AWD · 860 BHP · REGEN BOOST'
      ];
      if ($('car-spec-line')) $('car-spec-line').textContent = carTags[s.carModel] || carTags[0];
      if (s.mode === 'gp') sub = 'GRAND PRIX · ' + s.laps + ' LAPS · 6 CARS · ' + s.difficulty.toUpperCase() + ' · ' + (carNames[s.carModel] || 'GT-R');
      else if (s.mode === 'ta') sub = 'TIME ATTACK · 5 LAPS · SOLO · ' + (carNames[s.carModel] || 'GT-R');
      else sub = 'PRACTICE · FREE RUNNING · 5 RIVALS · ' + (carNames[s.carModel] || 'GT-R');
      this.els.startSub.textContent = sub;
    },

    openSetupMenu(game) {
      const ov = $('overlay-settings');
      if (ov) ov.classList.remove('hidden');
    },

    promptPlayerName(game) {
      const optName = $('opt-name');
      const menuNameErr = $('menu-name-err');
      if (optName) {
        if (menuNameErr) menuNameErr.classList.remove('hidden');
        optName.focus();
        return;
      }
      const ov = $('overlay-name');
      const inp = $('input-player-name');
      const err = $('name-err');
      if (!ov || !inp) return;
      inp.value = game.settings.playerName || '';
      if (err) err.classList.add('hidden');
      ov.classList.remove('hidden');
      setTimeout(() => inp.focus(), 40);
    },

    // ---------------------------------------------------------------- loading & screens
    setLoading(pct, msg) {
      if (msg) $('load-msg').textContent = msg;
      $('load-fill').style.width = Math.max(0, Math.min(100, pct)) + '%';
    },
    hideLoading() {
      $('loading').classList.add('out');
      setTimeout(() => { $('loading').classList.add('hidden'); }, 600);
    },
    loadError(msg) {
      $('load-err').textContent = msg; $('load-err').classList.remove('hidden');
      $('load-msg').textContent = 'UNABLE TO START';
      $('loading').classList.remove('hidden', 'out');
    },
    showMenu() {
      this.els.menu.classList.remove('hidden'); this.els.hud.classList.add('hidden');
      this.els.pause.classList.add('hidden'); this.els.results.classList.add('hidden');
      this.els.touch.classList.add('hidden');
      if ($('overlay-settings')) $('overlay-settings').classList.add('hidden');
      HUD.setLights(0, false, false); HUD.flashGo(false);
      this._syncOrientation();
    },
    showRace() {
      this.els.menu.classList.add('hidden'); this.els.hud.classList.remove('hidden');
      this.els.pause.classList.add('hidden'); this.els.results.classList.add('hidden');
      if ($('overlay-settings')) $('overlay-settings').classList.add('hidden');
      document.body.classList.remove('portrait-prompt');
      this.els.touch.classList.toggle('hidden', !this.isTouch);
      this._forceResizeSoon();
    },
    setPaused(show, game) {
      this.els.pause.classList.toggle('hidden', !show);
      this.els.touch.classList.toggle('hidden', show || !this.isTouch);
      if (show) {
        const s = game.settings, mode = game.race.mode;
        const modeLbl = mode === 'gp' ? 'GRAND PRIX' : (mode === 'ta' ? 'TIME ATTACK' : 'PRACTICE');
        const laps = mode === 'gp' ? s.laps + ' LAPS' : (mode === 'ta' ? '5 LAPS' : 'FREE RUNNING');
        $('pause-sub').textContent = modeLbl + ' · ' + laps + (mode === 'ta' ? '' : ' · ' + s.difficulty.toUpperCase()) + ' · AURELIA COAST';
        $('btn-endsession').classList.toggle('hidden', mode !== 'practice');
        $('btn-restart').textContent = mode === 'practice' ? 'RESTART SESSION' : 'RESTART RACE';
        $('btn-pause-audio').textContent = 'SOUND: ' + (game.audio.muted ? 'OFF' : 'ON');
      }
    },
    refreshPauseAudio() {
      $('btn-pause-audio').textContent = 'SOUND: ' + (this.game.audio.muted ? 'OFF' : 'ON');
    },

    // ---------------------------------------------------------------- results
    showResults(game) {
      const race = game.race, res = race.results, s = game.settings;
      const mode = race.mode;
      const modeLbl = mode === 'gp' ? 'GRAND PRIX' : (mode === 'ta' ? 'TIME ATTACK' : 'PRACTICE');
      if ($('res-kicker')) $('res-kicker').textContent = mode === 'gp' ? 'CHEQUERED FLAG' : (mode === 'ta' ? 'TIME ATTACK' : 'PRACTICE SESSION');
      $('res-title').textContent = mode === 'gp' ? 'RACE COMPLETE' : 'SESSION COMPLETE';
      const lapTxt = mode === 'gp' ? s.laps + ' LAPS' : (mode === 'ta' ? '5 LAPS' : 'FREE RUNNING');
      $('res-sub').textContent = 'AURELIA COAST CIRCUIT · ' + modeLbl + ' · ' + lapTxt + (mode === 'ta' ? '' : ' · ' + s.difficulty.toUpperCase());

      const me = res.rows.find(r => r.isPlayer);
      const myPos = res.rows.indexOf(me) + 1;
      if (mode === 'ta') {
        $('res-pos').textContent = fmtT(me.bestLap);
        $('res-pos-label').textContent = 'FASTEST LAP';
      } else {
        $('res-pos').textContent = 'P' + myPos;
        $('res-pos-label').textContent = mode === 'gp' ? 'FINISHING POSITION' : 'CLASSIFICATION';
      }

      const best = res.fastestLap, bestAll = best ? best.time : 0;
      let html = '';
      for (let i = 0; i < res.rows.length; i++) {
        const r = res.rows[i];
        const liv = global.RCar.LIVERIES[((r.colorSet | 0) % 8 + 8) % 8];
        const posCls = i === 0 ? 'gold' : (i === 1 ? 'silver' : (i === 2 ? 'bronze' : ''));
        let last;
        if (mode === 'practice') {
          last = r.lapsDone + (r.lapsDone === 1 ? ' LAP' : ' LAPS');
        } else if (r.isPlayer && mode === 'ta') {
          last = fmtT(r.totalTime);
        } else if (!r.finished) {
          last = 'DNF';
        } else if (i === 0) {
          last = fmtT(r.totalTime);
        } else if (r.lapsDone < res.rows[0].lapsDone) {
          last = '+' + (res.rows[0].lapsDone - r.lapsDone) + (res.rows[0].lapsDone - r.lapsDone === 1 ? ' LAP' : ' LAPS');
        } else {
          last = '+' + Math.max(0.001, r.totalTime - res.rows[0].totalTime).toFixed(3);
        }
        let tags = '';
        if (best && r === best.driver) tags += '<span class="r-tag">FASTEST LAP</span>';
        html += '<tr class="' + (r.isPlayer ? 'r-me' : '') + '">' +
          '<td class="r-pos ' + posCls + '">' + (i + 1) + '</td>' +
          '<td><span class="r-chip" style="background:' + liv.a + ';border-bottom:3px solid ' + liv.b + '"></span>' +
          '<span class="r-name">' + esc(r.name) + '</span>' + tags + '</td>' +
          '<td class="r-team">' + esc(r.team) + ' · #' + r.number + '</td>' +
          '<td class="r-best">' + fmtT(r.bestLap) + '</td>' +
          '<td class="r-gap">' + last + '</td></tr>';
      }
      this.els.resBody.innerHTML = html;
      const colTxt = mode === 'practice' ? 'LAPS COMPLETED' : 'TIME / GAP';
      $('res-col-time').textContent = colTxt;

      const fl = res.fastestLap;
      let stats = '<div>FASTEST LAP <b>' + (fl && fl.time ? fmtT(fl.time) + ' · ' + esc(fl.driver.name) : '—') + '</b></div>' +
        '<div>YOUR BEST <b>' + fmtT(me.bestLap) + '</b> · TOP SPEED <b>' + (res.topSpeed || 0) + ' KM/H</b> · LAPS <b>' + me.lapsDone + '</b></div>';
      $('res-stats').innerHTML = stats;
      $('btn-again').innerHTML = (mode === 'practice' ? 'RESTART SESSION' : 'RACE AGAIN') + ' <kbd>ENTER</kbd>';

      this.els.results.classList.remove('hidden');
      this.els.hud.classList.add('hidden');
      this.els.pause.classList.add('hidden');
      this.els.touch.classList.add('hidden');
    }
  };

  global.UI = UI;
})(window);
