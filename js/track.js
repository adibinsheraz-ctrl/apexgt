/* APEX GT — circuit definition, geometry sampling and racing line analysis
 * World convention: +X east, +Z south, +Y up. Heading theta: forward = (cos t, 0, sin t).
 * Right-hand normal of travel direction = (-sin t, 0, cos t).
 */
(function (global) {
  'use strict';
  const { clamp, lerp, mod, angleDiff } = global.MathX;

  // Clothoid-style closed circuit "Aurelia Coast Circuit" (clockwise)
  const CTRL = [
    [-425, 430], [-425, 345], [-425, 255], [-423, 180], [-414, 120],
    [-400, 92], [-372, 68], [-340, 63], [-316, 66], [-292, 48],
    [-240, 34], [-165, 40], [-95, 64], [-48, 100], [-18, 125],
    [18, 136], [50, 113], [92, 120], [148, 136], [218, 152],
    [288, 180], [342, 230], [370, 298], [377, 372], [374, 448],
    [358, 515], [326, 556], [280, 568], [240, 540], [192, 541],
    [150, 571], [90, 578], [10, 578], [-70, 581], [-150, 575],
    [-235, 558], [-315, 525], [-380, 480]
  ];

  function dist2(a, b) { const dx = a[0] - b[0], dz = a[1] - b[1]; return Math.sqrt(dx * dx + dz * dz); }

  // Centripetal Catmull-Rom (no cusps / self intersections with uneven spacing)
  function crPoint(p0, p1, p2, p3, t) {
    const t0 = 0;
    const t1 = t0 + Math.pow(dist2(p0, p1) || 1, 0.5);
    const t2 = t1 + Math.pow(dist2(p1, p2) || 1, 0.5);
    const t3 = t2 + Math.pow(dist2(p2, p3) || 1, 0.5);
    const tt = lerp(t1, t2, t);
    function mix(a, b, ta, tb) {
      const w = (tt - ta) / (tb - ta || 1);
      return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
    }
    const A1 = mix(p0, p1, t0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3);
    const B1 = mix(A1, A2, t0, t2), B2 = mix(A2, A3, t1, t3);
    return mix(B1, B2, t1, t2);
  }

  function circularSmooth(arr, radius, passes) {
    const n = arr.length; let a = arr.slice();
    for (let p = 0; p < passes; p++) {
      const b = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let k = -radius; k <= radius; k++) s += a[mod(i + k, n)];
        b[i] = s / (2 * radius + 1);
      }
      a = b;
    }
    return a;
  }

  class Track {
    constructor() {
      this.halfWidth = 8.0;
      this.kerbWidth = 1.25;
      this.wallOffset = this.halfWidth + 6.2; // barrier face
      this.name = 'AURELIA COAST CIRCUIT';
      this.location = 'RIVIERA · 2.34 KM · CLOCKWISE';
      this._buildCenterline();
      this._rotateToStart(-425, 372);
      this._analyze();
      this._buildRaceLine();
      this._buildGrid();
    }

    _buildCenterline() {
      const n = CTRL.length;
      // dense sampling for arc-length parameterisation
      const dense = [];
      const sub = 48;
      for (let i = 0; i < n; i++) {
        const p0 = CTRL[mod(i - 1, n)], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
        for (let j = 0; j < sub; j++) dense.push(crPoint(p0, p1, p2, p3, j / sub));
      }
      const m = dense.length;
      const cum = new Float64Array(m + 1);
      for (let i = 0; i < m; i++) {
        const a = dense[i], b = dense[(i + 1) % m];
        cum[i + 1] = cum[i] + dist2(a, b);
      }
      const L = cum[m];
      const N = Math.round(L / 2.35);
      const ds = L / N;
      const cx = new Float64Array(N), cz = new Float64Array(N);
      let j = 0;
      for (let i = 0; i < N; i++) {
        const s = i * ds;
        while (j < m - 1 && cum[j + 1] < s) j++;
        const seg = cum[j + 1] - cum[j] || 1;
        const f = (s - cum[j]) / seg;
        const a = dense[j], b = dense[(j + 1) % m];
        cx[i] = lerp(a[0], b[0], f);
        cz[i] = lerp(a[1], b[1], f);
      }
      this.N = N; this.ds = ds; this.length = L;
      this.cx = cx; this.cz = cz;
    }

    _rotateToStart(sx, sz) {
      const N = this.N;
      let best = 0, bd = Infinity;
      for (let i = 0; i < N; i++) {
        const d = (this.cx[i] - sx) ** 2 + (this.cz[i] - sz) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      const rot = (arr) => {
        const out = new Float64Array(N);
        for (let i = 0; i < N; i++) out[i] = arr[(i + best) % N];
        return out;
      };
      this.cx = rot(this.cx); this.cz = rot(this.cz);
      this.startIndex = 0;
    }

    _analyze() {
      const N = this.N, cx = this.cx, cz = this.cz, ds = this.ds;
      const tx = new Float64Array(N), tz = new Float64Array(N);
      const hd = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const a = mod(i - 1, N), b = (i + 1) % N;
        let x = cx[b] - cx[a], z = cz[b] - cz[a];
        const l = Math.hypot(x, z) || 1;
        tx[i] = x / l; tz[i] = z / l; hd[i] = Math.atan2(tz[i], tx[i]);
      }
      let curv = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        curv[i] = angleDiff(hd[(i + 1) % N], hd[mod(i - 1, N)]) / (2 * ds);
      }
      curv = circularSmooth(curv, 2, 2);
      // kerb zones around real corners
      const rawCorner = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (Math.abs(curv[i]) > 0.0068) rawCorner[i] = 1;
      const kerb = new Uint8Array(N);
      const pad = 9;
      for (let i = 0; i < N; i++) {
        if (!rawCorner[i]) continue;
        for (let k = -pad; k <= pad; k++) kerb[mod(i + k, N)] = 1;
      }
      // soften strip ends slightly (visual + physics)
      this.cx = cx; this.cz = cz; this.tx = tx; this.tz = tz; this.heading = hd;
      this.rx = new Float64Array(N); this.rz = new Float64Array(N);
      for (let i = 0; i < N; i++) { this.rx[i] = -tz[i]; this.rz[i] = tx[i]; }
      this.curvature = curv; this.kerb = kerb;
    }

    _buildRaceLine() {
      const N = this.N, hw = this.halfWidth;
      const maxOff = hw - 2.1;
      let off = new Float64Array(N);
      for (let i = 0; i < N; i++) off[i] = clamp(this.curvature[i] * 265, -maxOff, maxOff);
      off = circularSmooth(off, 11, 3);
      const lx = new Float64Array(N), lz = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        off[i] = clamp(off[i], -maxOff, maxOff);
        lx[i] = this.cx[i] + this.rx[i] * off[i];
        lz[i] = this.cz[i] + this.rz[i] * off[i];
      }
      // raceline heading & curvature
      const lhd = new Float64Array(N), lcurv = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const a = mod(i - 1, N), b = (i + 1) % N;
        lhd[i] = Math.atan2(lz[b] - lz[a], lx[b] - lx[a]);
      }
      for (let i = 0; i < N; i++) lcurv[i] = angleDiff(lhd[(i + 1) % N], lhd[mod(i - 1, N)]) / (2 * this.ds);
      const lcurvS = circularSmooth(lcurv, 2, 3);
      // AI speed profile (lateral grip + downforce model, braking backwards pass)
      const mu = 1.22, aero = 0.00112, g = 9.81, topSpeed = 84.0, brakeA = 11.2;
      let speed = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const k = Math.abs(lcurvS[i]);
        const denom = k - mu * aero;
        if (denom <= 0.00025) speed[i] = topSpeed;
        else speed[i] = Math.min(topSpeed, Math.sqrt(mu * g / denom));
        speed[i] = Math.max(16, speed[i]);
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = N - 1; i >= 0; i--) {
          const nx = (i + 1) % N;
          const vNext = speed[nx];
          const vAllowed = Math.sqrt(vNext * vNext + 2 * brakeA * this.ds);
          if (speed[i] > vAllowed) speed[i] = vAllowed;
        }
      }
      this.race = { offset: off, x: lx, z: lz, curvature: lcurvS, speed, speedFactor: 1.0 };
    }

    _buildGrid() {
      const slots = [];
      for (let r = 0; r < 6; r++) {
        const back = 9.0 + r * 7.4;
        const lat = (r % 2 === 0) ? -2.55 : 2.55;
        const p = this.poseAtDistance(this.length - back, lat);
        slots.push({ s: this.length - back, back, lat, x: p.x, z: p.z, heading: p.heading });
      }
      this.grid = slots;
    }

    wrapS(s) { return mod(s, this.length); }
    wrapU(u) { return mod(u, 1); }
    indexOfU(u) { return mod(Math.floor(mod(u, 1) * this.N), this.N); }

    poseAtDistance(s, lat = 0) {
      const N = this.N, L = this.length;
      s = mod(s, L);
      const f = s / this.ds;
      const i0 = Math.floor(f) % N, i1 = (i0 + 1) % N, t = f - Math.floor(f);
      let x = lerp(this.cx[i0], this.cx[i1], t), z = lerp(this.cz[i0], this.cz[i1], t);
      let tx = lerp(this.tx[i0], this.tx[i1], t), tz = lerp(this.tz[i0], this.tz[i1], t);
      const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const rx = -tz, rz = tx;
      return { x: x + rx * lat, z: z + rz * lat, tx, tz, rx, rz, heading: Math.atan2(tz, tx), s };
    }

    // interpolated raceline data at arc-distance s
    raceAt(s) {
      const N = this.N, R = this.race;
      s = mod(s, this.length);
      const f = s / this.ds, i0 = Math.floor(f) % N, i1 = (i0 + 1) % N, t = f - Math.floor(f);
      return {
        x: lerp(R.x[i0], R.x[i1], t),
        z: lerp(R.z[i0], R.z[i1], t),
        offset: lerp(R.offset[i0], R.offset[i1], t),
        curvature: lerp(R.curvature[i0], R.curvature[i1], t),
        speed: lerp(R.speed[i0], R.speed[i1], t)
      };
    }

    nearestGlobal(x, z) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < this.N; i++) {
        const d = (this.cx[i] - x) ** 2 + (this.cz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }

    // Project a world position onto the centreline near `hint`.
    project(x, z, hint = 0, windowSize = 16) {
      const N = this.N, cx = this.cx, cz = this.cz;
      let best = hint, bd = Infinity;
      for (let k = -windowSize; k <= windowSize; k++) {
        const i = mod(hint + k, N);
        const dx = x - cx[i], dz = z - cz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      // refine on both adjacent segments
      let bestRes = null;
      for (const s0 of [mod(best - 1, N), best]) {
        const s1 = (s0 + 1) % N;
        const ex = cx[s1] - cx[s0], ez = cz[s1] - cz[s0];
        const len2 = ex * ex + ez * ez || 1;
        const t = clamp(((x - cx[s0]) * ex + (z - cz[s0]) * ez) / len2, 0, 1);
        const px = cx[s0] + ex * t, pz = cz[s0] + ez * t;
        const d2 = (x - px) ** 2 + (z - pz) ** 2;
        if (!bestRes || d2 < bestRes.dist2) {
          const len = Math.sqrt(len2), tx = ex / len, tz = ez / len;
          const rx = -tz, rz = tx;
          const lat = (x - px) * rx + (z - pz) * rz;
          const s = (s0 + t) * this.ds;
          bestRes = { idx: best, seg: s0, t, s, u: s / this.length, x: px, z: pz, tx, tz, rx, rz, lat, heading: Math.atan2(tz, tx), dist2: d2 };
        }
      }
      return bestRes;
    }

    // road surface at projected location
    surfaceAt(proj) {
      const a = Math.abs(proj.lat), hw = this.halfWidth, kw = this.kerbWidth;
      if (a <= hw) return { mu: 1.0, type: 'asphalt', drag: 0.0, rumble: 0 };
      if (a <= hw + kw && this.kerb[proj.idx]) return { mu: 0.93, type: 'kerb', drag: 0.02, rumble: clamp((a - hw) / kw, 0, 1) };
      return { mu: 0.56, type: 'runoff', drag: 0.55, rumble: 0.15 };
    }
  }

  global.Track = Track;
})(window);
