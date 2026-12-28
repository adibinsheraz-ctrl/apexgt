/* APEX GT — HUD drawing: analogue tachometer cluster, circuit minimap, live timing board */
(function (global) {
  'use strict';
  const { clamp } = global.MathX;
  const TAU = Math.PI * 2;

  function fmtTime(t) {
    if (t == null || !isFinite(t) || t <= 0) return '—';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }
  function fmtTimer(t) {
    if (t == null || !isFinite(t) || t < 0) t = 0;
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }
  function fmtShort(t) {
    if (t == null || !isFinite(t) || t <= 0) return '—';
    return t.toFixed(1);
  }

  const HUD = {
    init(track) {
      this.track = track;
      this.mini = document.getElementById('minimap');
      this.mctx = this.mini.getContext('2d');
      this.tach = document.getElementById('tach');
      this.tctx = this.tach.getContext('2d');
      const $ = id => document.getElementById(id);
      this.els = {
        pos: $('hud-pos'), posTotal: $('hud-pos-total'), mode: $('hud-mode'), lap: $('hud-lap'), laps: $('hud-laps'),
        timer: $('hud-timer'), cur: $('hud-cur'), best: $('hud-best'), last: $('hud-last'),
        board: $('hud-board'), boardWrap: document.querySelector('.hud-tr'), boardGap: $('hud-board-gap'),
        cam: $('hud-cam'), warn: $('hud-warn'), banner: $('hud-banner'),
        lights: $('start-lights'), go: $('hud-go'), toasts: $('toasts'),
        pauseBtn: $('hud-pause'), muteBtn: $('hud-mute'), lapWrap: document.querySelector('.hud-lapinfo')
      };
      this._buildMiniBg();
      this._buildTachBg();
      this._lastBoard = '';
      this._lightsState = '';
      this._miniFrame = 0;
      this._prev = {};
    },

    // ---------------------------------------------------------------- minimap
    _buildMiniBg() {
      const tr = this.track, S = 420, pad = 46;
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (let i = 0; i < tr.N; i++) {
        const x = tr.cx[i], z = tr.cz[i];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const sc = Math.min((S - pad * 2) / (maxX - minX), (S - pad * 2) / (maxZ - minZ));
      const ox = S / 2 - (minX + maxX) / 2 * sc, oz = S / 2 - (minZ + maxZ) / 2 * sc;
      this._miniMap = (x, z) => [x * sc + ox, z * sc + oz];
      this._miniScale = sc;
      const off = document.createElement('canvas'); off.width = S; off.height = S;
      const c = off.getContext('2d');
      const path = () => {
        c.beginPath();
        for (let i = 0; i <= tr.N; i += 3) {
          const k = i % tr.N, p = this._miniMap(tr.cx[k], tr.cz[k]);
          if (i === 0) c.moveTo(p[0], p[1]); else c.lineTo(p[0], p[1]);
        }
        c.closePath();
      };
      c.lineJoin = 'round'; c.lineCap = 'round';
      // glow + ribbon
      path(); c.lineWidth = 26; c.strokeStyle = 'rgba(244,193,80,.06)'; c.stroke();
      path(); c.lineWidth = 17; c.strokeStyle = 'rgba(8,11,16,.55)'; c.stroke();
      path(); c.lineWidth = 10.5; c.strokeStyle = 'rgba(255,255,255,.78)'; c.stroke();
      path(); c.lineWidth = 7.2; c.strokeStyle = '#0e141c'; c.stroke();
      // kerb dashes on apexes (inside edges)
      c.setLineDash([5, 7]);
      path(); c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.22)'; c.stroke();
      c.setLineDash([]);
      // start/finish line
      const p0 = this._miniMap(tr.cx[0], tr.cz[0]);
      const rx = -tr.tz[0], rz = tr.tx[0];
      const dx = rx, dz = rz, L = 11;
      c.save();
      c.translate(p0[0], p0[1]);
      c.rotate(Math.atan2(dz, dx));
      for (let k = -2; k < 2; k++) {
        c.fillStyle = (k % 2 === 0) ? '#ffffff' : '#1a1e26';
        c.fillRect(k * 2.8, -2.6, 2.8, 5.2);
      }
      c.restore();
      // corner markers (apex dots)
      const R = tr.race;
      let lastMark = -999;
      for (let i = 0; i < tr.N; i++) {
        if (Math.abs(R.curvature[i]) > 0.012) {
          const idx = i % tr.N;
          if (idx - lastMark > 40) {
            const p = this._miniMap(R.x[idx], R.z[idx]);
            c.beginPath(); c.arc(p[0], p[1], 2.2, 0, TAU);
            c.fillStyle = 'rgba(244,193,80,.55)'; c.fill();
            lastMark = idx;
          }
        }
      }
      this._miniBg = off;
    },

    drawMini(cars, player) {
      const c = this.mctx, S = 420;
      c.clearRect(0, 0, S, S);
      if (this._miniBg) c.drawImage(this._miniBg, 0, 0);
      const LIV = global.RCar.LIVERIES;
      // AI first
      for (const car of cars) {
        if (car === player) continue;
        const p = this._miniMap(car.x, car.z);
        const liv = LIV[((car.colorSet | 0) % 8 + 8) % 8];
        c.beginPath(); c.arc(p[0], p[1], 7.5, 0, TAU);
        c.fillStyle = liv.a; c.fill();
        c.lineWidth = 2.4; c.strokeStyle = 'rgba(5,7,10,.92)'; c.stroke();
        c.beginPath(); c.arc(p[0], p[1], 2.4, 0, TAU); c.fillStyle = 'rgba(255,255,255,.9)'; c.fill();
      }
      if (player) {
        const p = this._miniMap(player.x, player.z);
        c.beginPath(); c.arc(p[0], p[1], 14, 0, TAU); c.fillStyle = 'rgba(244,193,80,.28)'; c.fill();
        c.beginPath(); c.arc(p[0], p[1], 9.5, 0, TAU); c.fillStyle = '#ffd35c'; c.fill();
        c.beginPath(); c.arc(p[0], p[1], 9.5, 0, TAU); c.lineWidth = 3; c.strokeStyle = '#ffffff'; c.stroke();
        c.beginPath(); c.arc(p[0], p[1], 3.2, 0, TAU); c.fillStyle = '#171006'; c.fill();
      }
    },

    // ---------------------------------------------------------------- tachometer
    _buildTachBg() {
      const S = 560, cx = 280, cy = 280, R = 256;
      const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5, MAXR = 9000, RED = 7600;
      const ang = r => A0 + SWEEP * clamp(r / MAXR, 0, 1);
      const off = document.createElement('canvas'); off.width = S; off.height = S;
      const c = off.getContext('2d');

      // glass disc
      const g = c.createRadialGradient(cx, cy - 70, 30, cx, cy, R);
      g.addColorStop(0, 'rgba(20,27,38,.86)'); g.addColorStop(.68, 'rgba(9,12,18,.8)'); g.addColorStop(1, 'rgba(5,7,11,.88)');
      c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fillStyle = g; c.fill();
      c.lineWidth = 2.5; c.strokeStyle = 'rgba(255,255,255,.16)'; c.stroke();
      c.beginPath(); c.arc(cx, cy, R - 10, 0, TAU); c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.06)'; c.stroke();

      // outer scale ring
      c.beginPath(); c.arc(cx, cy, R - 20, A0, A0 + SWEEP); c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.12)'; c.stroke();

      // red zone + rpm track
      const rArc = R - 40;
      c.beginPath(); c.arc(cx, cy, rArc, A0, A0 + SWEEP); c.lineWidth = 11; c.lineCap = 'butt'; c.strokeStyle = 'rgba(255,255,255,.08)'; c.stroke();
      c.beginPath(); c.arc(cx, cy, rArc, ang(RED), ang(MAXR + 200)); c.lineWidth = 11; c.strokeStyle = 'rgba(255,66,50,.42)'; c.stroke();

      // ticks + numerals
      c.textAlign = 'center'; c.textBaseline = 'middle';
      for (let i = 0; i <= 9; i++) {
        const a = ang(i * 1000), ca = Math.cos(a), sa = Math.sin(a);
        c.beginPath();
        c.moveTo(cx + ca * (R - 62), cy + sa * (R - 62));
        c.lineTo(cx + ca * (R - 82), cy + sa * (R - 82));
        c.lineWidth = 4.5; c.strokeStyle = i >= 8 ? 'rgba(255,116,96,.95)' : 'rgba(255,255,255,.82)'; c.stroke();
        c.font = '600 25px Bahnschrift, "Arial Narrow", sans-serif';
        c.fillStyle = i >= 8 ? '#ff9584' : 'rgba(255,255,255,.66)';
        c.fillText(String(i), cx + ca * (R - 106), cy + sa * (R - 106) + 1);
        if (i < 9) {
          for (let k = 1; k < 4; k++) {
            const am = ang(i * 1000 + k * 250), cm = Math.cos(am), sm = Math.sin(am);
            const l = k === 2 ? 14 : 9;
            c.beginPath();
            c.moveTo(cx + cm * (R - 64), cy + sm * (R - 64));
            c.lineTo(cx + cm * (R - 64 - l), cy + sm * (R - 64 - l));
            c.lineWidth = k === 2 ? 2.6 : 1.8; c.strokeStyle = 'rgba(255,255,255,.32)'; c.stroke();
          }
        }
      }

      // boost ring track + unit label
      c.beginPath(); c.arc(cx, cy, 138, A0, A0 + SWEEP); c.lineWidth = 4.5; c.strokeStyle = 'rgba(255,255,255,.07)'; c.stroke();
      c.font = '600 19px Bahnschrift, "Arial Narrow", sans-serif';
      c.fillStyle = 'rgba(255,255,255,.48)';
      c.fillText('K M / H', cx, cy + 80);

      // cached gear badge gradients
      const gy = cy + 104, gh = 50;
      const gGold = c.createLinearGradient(0, gy, 0, gy + gh);
      gGold.addColorStop(0, 'rgba(244,193,80,.96)'); gGold.addColorStop(1, 'rgba(207,146,32,.94)');
      const gBoost = c.createLinearGradient(0, gy, 0, gy + gh);
      gBoost.addColorStop(0, 'rgba(85,220,255,.95)'); gBoost.addColorStop(1, 'rgba(38,150,196,.92)');

      this._tachBg = off;
      this._gearGradGold = gGold;
      this._gearGradBoost = gBoost;
    },

    drawTach(car, race, now) {
      const c = this.tctx, S = 560, cx = 280, cy = 280, R = 256;
      c.clearRect(0, 0, S, S);
      if (this._tachBg) c.drawImage(this._tachBg, 0, 0);
      const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5, MAXR = 9000;
      const ang = r => A0 + SWEEP * clamp(r / MAXR, 0, 1);
      const rpm = clamp(car.rpm || 1050, 0, 8800);
      const kmh = Math.max(0, Math.round(Math.abs(car.speed || 0) * 3.6));
      const gear = car.gear === -1 ? 'R' : (car.gear > 0 ? String(car.gear) : 'N');

      // rpm progress arc (layered glow instead of costly shadowBlur)
      const rArc = R - 40;
      const hot = rpm > 7600;
      const ha = ang(rpm);
      c.lineCap = 'round';
      c.beginPath(); c.arc(cx, cy, rArc, A0, ha);
      c.lineWidth = hot ? 21 : 18;
      c.strokeStyle = hot ? 'rgba(255,80,55,.24)' : 'rgba(244,193,80,.20)';
      c.stroke();
      c.beginPath(); c.arc(cx, cy, rArc, A0, ha);
      c.lineWidth = 11;
      c.strokeStyle = hot ? '#ff5a44' : '#f7c75a';
      c.stroke();
      // bright head marker
      c.beginPath(); c.arc(cx + Math.cos(ha) * rArc, cy + Math.sin(ha) * rArc, hot ? 9 : 7.5, 0, TAU);
      c.fillStyle = '#fff6df'; c.fill();

      // boost ring (inner)
      const bR = 138;
      const boost = clamp(car.boost || 0, 0, 1);
      if (boost > 0.01) {
        const ba = ang(boost * MAXR);
        if (car.boosting) {
          c.beginPath(); c.arc(cx, cy, bR, A0, ba); c.lineWidth = 10; c.strokeStyle = 'rgba(85,220,255,.25)'; c.stroke();
        }
        c.beginPath(); c.arc(cx, cy, bR, A0, ba); c.lineWidth = 4.5;
        c.strokeStyle = car.boosting ? '#b8f1ff' : '#55dcff'; c.stroke();
      }
      c.lineCap = 'butt';

      // shift lights
      const thr = [5900, 6200, 6500, 6800, 7100, 7400, 7700, 8000];
      const blink = rpm > 8150 && Math.floor(now / 75) % 2 === 0;
      for (let i = 0; i < 8; i++) {
        const lit = rpm >= thr[i] && !blink;
        const x = cx - 54 + i * 15.4, y = cy - 66;
        if (lit) {
          const col = i < 3 ? '#3ce47f' : (i < 5 ? '#ffc53d' : '#ff4b38');
          c.fillStyle = i < 3 ? 'rgba(60,228,127,.26)' : (i < 5 ? 'rgba(255,197,61,.26)' : 'rgba(255,75,56,.28)');
          c.beginPath(); c.arc(x, y, 8.5, 0, TAU); c.fill();
          c.fillStyle = col;
        } else {
          c.fillStyle = 'rgba(255,255,255,.1)';
        }
        c.beginPath();
        if (c.roundRect) c.roundRect(x - 5, y - 5, 10, 10, 3); else c.rect(x - 5, y - 5, 10, 10);
        c.fill();
      }

      c.textAlign = 'center'; c.textBaseline = 'middle';
      // rpm readout
      c.font = '600 19px Bahnschrift, "Arial Narrow", sans-serif';
      c.fillStyle = 'rgba(255,255,255,.5)';
      c.fillText(Math.round(rpm / 10) * 10 + ' RPM', cx, cy - 40);

      // speed (subtle drop shadow via offset fill, zero Gaussian blur cost)
      c.font = 'italic 800 122px Bahnschrift, "DIN Alternate", "Arial Narrow", sans-serif';
      c.fillStyle = 'rgba(0,0,0,.45)';
      c.fillText(String(kmh), cx, cy + 20);
      c.fillStyle = '#ffffff';
      c.fillText(String(kmh), cx, cy + 16);

      // gear badge
      const gw = 92, gh = 50, gx = cx - gw / 2, gy = cy + 104;
      c.beginPath();
      if (c.roundRect) c.roundRect(gx, gy, gw, gh, 11); else c.rect(gx, gy, gw, gh);
      c.fillStyle = car.boosting ? this._gearGradBoost : this._gearGradGold; c.fill();
      c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,255,255,.35)'; c.stroke();
      c.font = 'italic 800 36px Bahnschrift, "DIN Alternate", "Arial Narrow", sans-serif';
      c.fillStyle = '#171006';
      c.fillText(gear, cx, gy + gh / 2 + 2);

      // throttle / brake micro bars in the bottom wedge corners
      const bar = (x, val, colr) => {
        const h = 34, w = 7, y0 = cy + 108;
        c.fillStyle = 'rgba(255,255,255,.09)';
        c.beginPath(); if (c.roundRect) c.roundRect(x, y0, w, h, 3.5); else c.rect(x, y0, w, h); c.fill();
        const fh = h * clamp(val, 0, 1);
        c.fillStyle = colr;
        c.beginPath(); if (c.roundRect) c.roundRect(x, y0 + h - fh, w, fh, 3.5); else c.rect(x, y0 + h - fh, w, fh); c.fill();
      };
      bar(cx - 72, car.throttleOut || 0, '#3ce47f');
      bar(cx + 65, car.brakeOut || 0, '#ff4b38');

      // surface / telemetry chip top inside
      const surf = car.offTrack ? 'GRAVEL' : (car.onKerb > 0.15 ? 'KERB' : 'ASPHALT');
      c.font = '600 12px Bahnschrift, "Arial Narrow", sans-serif';
      c.fillStyle = car.offTrack ? '#ffb37a' : (car.onKerb > 0.15 ? '#ffd76e' : 'rgba(255,255,255,.38)');
      c.fillText(surf, cx, cy - 92);
    },

    // ---------------------------------------------------------------- text + board
    update(game, now) {
      const race = game.race; if (!race) return;
      const car = race.player, els = this.els, prev = this._prev;
      const setTxt = (k, el, val) => { if (prev[k] !== val) { prev[k] = val; el.textContent = val; } };
      const order = game.standings();
      const place = order.indexOf(car) + 1;
      setTxt('pos', els.pos, String(place));
      setTxt('posTotal', els.posTotal, '/' + order.length);
      const total = race.lapsTotal;
      const lapNow = Math.min((car.lapsDone || 0) + 1, isFinite(total) ? total : 999);
      setTxt('lap', els.lap, String(lapNow));
      setTxt('laps', els.laps, isFinite(total) ? String(total) : '∞');
      setTxt('timer', els.timer, fmtTimer(race.state === 'countdown' ? 0 : race.raceTime));

      let cur = 0;
      if (race.state === 'countdown') cur = 0;
      else if (car.finished) cur = car.lastLap || 0;
      else if (car.started) cur = Math.max(0, race.raceTime - car.lapStart);
      setTxt('cur', els.cur, car.started ? fmtTimer(cur) : '—');
      setTxt('best', els.best, fmtTime(car.bestLap));
      setTxt('last', els.last, fmtTime(car.lastLap));

      // live board
      const multi = race.cars.length > 1;
      if (!multi) { if (prev.boardOn !== false) { prev.boardOn = false; els.boardWrap.style.display = 'none'; } }
      else {
        if (prev.boardOn !== true) { prev.boardOn = true; els.boardWrap.style.display = ''; }
        const leader = order[0];
        const progOf = (c) => (c.lapsDone || 0) + c.trackU - (c.started ? 0 : 1);
        const leaderProg = progOf(leader);
        let html = '';
        for (let i = 0; i < order.length; i++) {
          const c = order[i], liv = global.RCar.LIVERIES[((c.colorSet | 0) % 8 + 8) % 8];
          let gap = '';
          if (i === 0) gap = c.finished ? 'FIN' : 'LEADER';
          else if (c.finished && leader.finished) gap = '+' + (c.finishTime - leader.finishTime).toFixed(1);
          else {
            const dl = leaderProg - progOf(c);
            if (dl >= 0.995) gap = '+' + Math.floor(dl) + ' LAP' + (dl >= 1.995 ? 'S' : '');
            else gap = '+' + Math.max(0.1, dl * 42).toFixed(1);
          }
          html += '<li class="brow' + (c === car ? ' me' : '') + (c.finished ? ' fl' : '') + '">' +
            '<span class="p">' + (i + 1) + '</span>' +
            '<span class="chip" style="background:linear-gradient(180deg,' + liv.a + ' 0 62%,' + liv.b + ' 62% 82%,' + liv.c + ' 82%)"></span>' +
            '<span class="n">' + c.name + '</span><span class="g">' + gap + '</span></li>';
        }
        if (html !== this._lastBoard) { els.board.innerHTML = html; this._lastBoard = html; }
      }

      // tach + minimap
      this.drawTach(car, race, now);
      if (game.screen !== 'results') {
        const touch = global.UI && global.UI.isTouch;
        if (!touch || (this._miniFrame++ & 1) === 0) this.drawMini(race.cars, car);
      }
    },

    // countdown light pods: mode 'hidden' | 'count' | 'green'
    setLights(on, green, visible) {
      const els = this.els, key = (visible ? 1 : 0) + '|' + on + '|' + (green ? 1 : 0);
      if (key === this._lightsState) return;
      this._lightsState = key;
      els.lights.classList.toggle('show', visible);
      els.lights.classList.toggle('green', !!green);
      const pods = els.lights.children;
      for (let i = 0; i < pods.length; i++) pods[i].classList.toggle('on', !green && i < on);
    },
    flashGo(show) { this.els.go.classList.toggle('show', !!show); },

    setWarn(show) { this.els.warn.classList.toggle('hidden', !show); },
    setBanner(html) {
      const b = this.els.banner;
      if (!html) { b.classList.remove('show'); return; }
      b.innerHTML = html; b.classList.add('show');
    },
    setCam(label) { this.els.cam.textContent = 'CAM · ' + label; },
    setMuteIcon(muted) { this.els.muteBtn.classList.toggle('muted', !!muted); },

    // ---------------------------------------------------------------- toasts
    toast(html, kind, ms) {
      const box = this.els.toasts;
      const el = document.createElement('div');
      el.className = 'toast ' + (kind || '');
      el.innerHTML = html;
      box.appendChild(el);
      while (box.children.length > 3) box.removeChild(box.firstChild);
      setTimeout(() => { el.classList.add('out'); setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 380); }, ms || 2400);
    },
    clearToasts() { this.els.toasts.innerHTML = ''; },
    resetBoard() { this._lastBoard = ''; this._lightsState = ''; this.setBanner(''); this.setWarn(false); this.flashGo(false); this.setLights(0, false, false); }
  };

  global.HUD = HUD;
})(window);
