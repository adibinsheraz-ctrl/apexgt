/* APEX GT — renderer shared helpers: themes, quality presets, procedural atlas, mesh utilities */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep } = global.MathX;
  const { col, shade, MeshBuilder } = global.GL;
  const TAU = Math.PI * 2;
  const SEA_Y = -2.4;

  const V3 = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: a => Math.hypot(a[0], a[1], a[2]),
    norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  };
  function rng32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const QUALITY = {
    high: { key: 'high', label: 'HIGH', ssaa: 1.0, maxW: 1920, dprMax: 1.5, shadow: 2048, particles: 0.62, aniso: 4, bloomLevels: 5, fx: 0.65, refl: 1, reflScale: 0.5, godray: 1, raysSteps: 20 },
    ultra: { key: 'ultra', label: 'ULTRA', ssaa: 1.5, maxW: 3840, dprMax: 1.5, shadow: 3072, particles: 0.85, aniso: 8, bloomLevels: 6, fx: 0.85, refl: 1, reflScale: 0.6, godray: 1, raysSteps: 28 },
    '8k': { key: '8k', label: '8K ULTRA', ssaa: 2.0, maxW: 7680, dprMax: 2.0, shadow: 4096, particles: 1.0, aniso: 16, bloomLevels: 6, fx: 1.0, refl: 1, reflScale: 0.75, godray: 1, raysSteps: 36 }
  };

  // LUT params are baked into a 32^3 3D colour-grading cube per theme (see r_pbr.js buildLut)
  const THEMES = {
    golden: {
      sunDir: V3.norm([-0.66, 0.27, 0.62]),
      sunLight: [4.3, 1.85, 0.72],
      skyZenith: [0.042, 0.085, 0.26], skyHorizon: [0.92, 0.39, 0.15], skyGround: [0.14, 0.08, 0.07],
      sunGlow: [1.0, 0.34, 0.09], fogDensity: 0.00080,
      ambientSky: [0.17, 0.22, 0.40], ambientGround: [0.17, 0.10, 0.06],
      cloudLit: [2.1, 0.88, 0.42], cloudDark: [0.12, 0.09, 0.23], cloudCover: 0.62, cloudScale: 0.95, cloudSpeed: 1.0,
      stars: 0.0, sunDisc: 1.0, nightLights: 0.35, headlamp: 0.0, headLight: 1.15, tailLight: 1.0,
      exposure: 1.08, bloom: 0.095, bloomThreshold: 0.98, saturation: 1.12, contrast: 0.36, vignette: 0.40, grain: 0.03,
      shadowTint: [-0.010, 0.006, 0.030], highlightTint: [0.040, 0.020, -0.012], chromatic: 0.0006, flare: 1.0, shadowRange: 58,
      wetness: 0.52, reflStrength: 0.88, godray: 0.85, beam: 1.0,
      lut: { contrast: 0.44, pivot: 0.40, sat: 1.15, shadowTint: [-0.030, 0.010, 0.055], shadowAmt: 1.0, highTint: [0.050, 0.026, -0.032], highAmt: 1.0, midTint: [0.018, 0.006, -0.012], midAmt: 0.55, gain: [1.03, 1.0, 0.955], lift: [0.004, 0.006, 0.012], gamma: [0.97, 1.0, 1.03] }
    },
    midday: {
      sunDir: V3.norm([-0.38, 0.80, 0.46]),
      sunLight: [5.2, 4.85, 4.35],
      skyZenith: [0.035, 0.12, 0.44], skyHorizon: [0.34, 0.54, 0.86], skyGround: [0.16, 0.16, 0.16],
      sunGlow: [0.62, 0.54, 0.42], fogDensity: 0.00048,
      ambientSky: [0.24, 0.36, 0.60], ambientGround: [0.21, 0.19, 0.15],
      cloudLit: [2.3, 2.25, 2.15], cloudDark: [0.30, 0.36, 0.52], cloudCover: 0.55, cloudScale: 0.9, cloudSpeed: 1.1,
      stars: 0.0, sunDisc: 1.0, nightLights: 0.12, headlamp: 0.0, headLight: 0.95, tailLight: 0.9,
      exposure: 0.92, bloom: 0.06, bloomThreshold: 1.10, saturation: 1.08, contrast: 0.38, vignette: 0.30, grain: 0.02,
      shadowTint: [-0.006, 0.004, 0.018], highlightTint: [0.02, 0.012, -0.004], chromatic: 0.0005, flare: 0.55, shadowRange: 56,
      wetness: 0.30, reflStrength: 0.72, godray: 0.55, beam: 0.0,
      lut: { contrast: 0.42, pivot: 0.44, sat: 1.11, shadowTint: [-0.018, 0.006, 0.032], shadowAmt: 0.9, highTint: [0.022, 0.014, -0.006], highAmt: 0.85, midTint: [0.004, 0.006, 0.002], midAmt: 0.4, gain: [1.012, 1.01, 1.0], lift: [0.002, 0.004, 0.008], gamma: [1.0, 1.0, 1.0] }
    },
    twilight: {
      sunDir: V3.norm([-0.64, 0.075, 0.70]),
      sunLight: [0.85, 0.32, 0.26],
      skyZenith: [0.020, 0.036, 0.115], skyHorizon: [0.42, 0.17, 0.20], skyGround: [0.035, 0.035, 0.06],
      sunGlow: [0.75, 0.20, 0.16], fogDensity: 0.00095,
      ambientSky: [0.085, 0.12, 0.29], ambientGround: [0.06, 0.05, 0.095],
      cloudLit: [0.55, 0.26, 0.30], cloudDark: [0.035, 0.04, 0.09], cloudCover: 0.48, cloudScale: 0.95, cloudSpeed: 0.8,
      stars: 1.0, sunDisc: 0.65, nightLights: 1.15, headlamp: 1.0, headLight: 1.6, tailLight: 1.4,
      exposure: 1.55, bloom: 0.19, bloomThreshold: 0.82, saturation: 1.08, contrast: 0.34, vignette: 0.46, grain: 0.045,
      shadowTint: [-0.012, 0.004, 0.04], highlightTint: [0.03, 0.014, -0.01], chromatic: 0.0007, flare: 0.8, shadowRange: 60,
      wetness: 0.78, reflStrength: 0.95, godray: 0.70, beam: 1.0,
      lut: { contrast: 0.40, pivot: 0.36, sat: 1.17, shadowTint: [-0.032, 0.014, 0.085], shadowAmt: 1.0, highTint: [0.070, 0.020, -0.012], highAmt: 1.0, midTint: [0.020, 0.0, 0.030], midAmt: 0.5, gain: [1.02, 0.99, 1.02], lift: [0.008, 0.008, 0.018], gamma: [1.0, 0.98, 1.0] }
    }
  };

  // ---------------------------------------------------------------- atlas (sponsors / banners)
  const SPONSORS = [
    { n: 'VORTEX', s: 'ENERGY', bg: '#0b1c2c', fg: '#36dcff', ac: '#ffd23f' },
    { n: 'NITRO', s: 'FUEL', bg: '#d81f2a', fg: '#ffffff', ac: '#1a1a1a' },
    { n: 'HELIX', s: 'TYRES', bg: '#f2c200', fg: '#141414', ac: '#141414' },
    { n: 'SOLARIS', s: 'PETROLEUM', bg: '#0f5132', fg: '#f3f6e8', ac: '#ffd23f' },
    { n: 'KINETIC', s: 'AERO', bg: '#f4f4f2', fg: '#101215', ac: '#e01b2e' },
    { n: 'STRATOS', s: 'TECH', bg: '#1c1f3a', fg: '#c8d4ff', ac: '#6f8cff' },
    { n: 'AERO', s: 'DYNAMICS', bg: '#e85d04', fg: '#ffffff', ac: '#101010' },
    { n: 'TURBO+', s: 'LUBRICANTS', bg: '#101214', fg: '#ffcf33', ac: '#ff4d2e' },
    { n: 'ORBITAL', s: 'SYSTEMS', bg: '#3b0a63', fg: '#f5d0ff', ac: '#ff7ad9' },
    { n: 'RIVIERA', s: 'GRAND HOTEL', bg: '#f5ead4', fg: '#16324f', ac: '#c8a24a' },
    { n: 'VELOCITY', s: 'SPORT', bg: '#b3122a', fg: '#ffffff', ac: '#ffd23f' },
    { n: 'APEX', s: 'RACING', bg: '#111418', fg: '#ffffff', ac: '#e11d2e' },
    { n: 'ARGENT', s: 'WATCHES', bg: '#d7dde3', fg: '#141a20', ac: '#2e6bff' },
    { n: 'MIRAGE', s: 'ENERGY', bg: '#0b3d5c', fg: '#9ef0ff', ac: '#ff8a3d' },
    { n: 'CORSA', s: 'OILS', bg: '#efe2bd', fg: '#7a1010', ac: '#7a1010' },
    { n: 'LUMEN', s: 'LIGHTING', bg: '#1d2b16', fg: '#c9ff6b', ac: '#ffffff' }
  ];

  // atlas layout (2048 x 1024): 16 sponsor tiles 256px (rows 0-1), 8 mini boards 256x128 (y 512-640),
  // chequer band 2048x128 (y 640-768), two hero banners 1024x256 (y 768-1024)
  function atlasRects() {
    const R = (x, y, w, h) => ({ u0: x / 2048, v0: y / 1024, u1: (x + w) / 2048, v1: (y + h) / 1024, aspect: w / h });
    const rects = { sponsor: [], mini: [], banner: [] };
    for (let i = 0; i < 16; i++) rects.sponsor.push(R((i % 8) * 256, Math.floor(i / 8) * 256, 256, 256));
    for (let i = 0; i < 8; i++) rects.mini.push(R(i * 256, 512, 256, 128));
    rects.chequer = R(0, 640, 2048, 128);
    rects.banner.push(R(0, 768, 1024, 256), R(1024, 768, 1024, 256));
    return rects;
  }

  function fitFont(ctx, text, maxW, size, weight, style, family) {
    let s = size;
    do {
      ctx.font = `${style || 'italic'} ${weight || 900} ${s}px ${family || '"Arial Black", Impact, "Segoe UI", sans-serif'}`;
      if (ctx.measureText(text).width <= maxW) break;
      s -= 2;
    } while (s > 8);
    return s;
  }

  function buildAtlasCanvas() {
    const W = 2048, H = 1024;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0c0d10'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    SPONSORS.forEach((d, i) => {
      const x = (i % 8) * 256, y = Math.floor(i / 8) * 256, w = 256, h = 256;
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.fillStyle = d.bg; ctx.fillRect(x, y, w, h);
      const st = i % 4;
      if (st === 0) { // diagonal bands
        ctx.fillStyle = d.ac; ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + 70, y + h); ctx.lineTo(x + w, y); ctx.lineTo(x + w - 70, y); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 0.18; ctx.fillStyle = '#fff'; ctx.fillRect(x, y + 14, w, 6); ctx.fillRect(x, y + h - 20, w, 6); ctx.globalAlpha = 1;
      } else if (st === 1) { // frame + circle
        ctx.strokeStyle = d.ac; ctx.lineWidth = 10; ctx.strokeRect(x + 10, y + 10, w - 20, h - 20);
        ctx.globalAlpha = 0.22; ctx.fillStyle = d.fg; ctx.beginPath(); ctx.arc(x + w - 40, y + 40, 70, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
      } else if (st === 2) { // bottom block
        ctx.fillStyle = d.ac; ctx.fillRect(x, y + h - 58, w, 58);
        ctx.fillStyle = d.bg; ctx.fillRect(x, y, w, 10);
      } else { // speed slashes
        ctx.fillStyle = d.ac; for (let k = 0; k < 4; k++) { ctx.globalAlpha = 0.9 - k * 0.18; ctx.beginPath(); ctx.moveTo(x + w - 30 - k * 26, y); ctx.lineTo(x + w - 6 - k * 26, y); ctx.lineTo(x + w - 60 - k * 26, y + 62); ctx.lineTo(x + w - 84 - k * 26, y + 62); ctx.closePath(); ctx.fill(); } ctx.globalAlpha = 1;
      }
      ctx.fillStyle = d.fg;
      const big = fitFont(ctx, d.n, w - 44, 74, 900, 'italic');
      ctx.font = `italic 900 ${big}px "Arial Black", Impact, "Segoe UI", sans-serif`;
      ctx.fillText(d.n, x + w / 2, y + h / 2 - (st === 2 ? 22 : 10));
      ctx.fillStyle = d.ac;
      ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText(d.s, x + w / 2, y + h / 2 + 52 - (st === 2 ? 4 : 0));
      ctx.restore();
    });

    // mini boards
    for (let i = 0; i < 8; i++) {
      const d = SPONSORS[i], x = i * 256, y = 512, w = 256, h = 128;
      ctx.fillStyle = d.bg; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = d.ac; ctx.fillRect(x, y + h - 16, w, 16); ctx.fillRect(x, y, 14, h);
      ctx.fillStyle = d.fg;
      const sz = fitFont(ctx, d.n, w - 54, 62, 900, 'italic');
      ctx.font = `italic 900 ${sz}px "Arial Black", Impact, "Segoe UI", sans-serif`;
      ctx.fillText(d.n, x + w / 2 + 4, y + h / 2 - 6);
    }

    // chequer band
    {
      const y = 640, cell = 32;
      for (let r = 0; r < 4; r++) for (let c = 0; c < W / cell; c++) {
        ctx.fillStyle = (r + c) % 2 ? '#e9e9e6' : '#111114'; ctx.fillRect(c * cell, y + r * cell, cell, cell);
      }
      ctx.fillStyle = '#d21c2a'; ctx.fillRect(0, y, W, 6); ctx.fillRect(0, y + 122, W, 6);
    }

    // hero banner 1: circuit name
    {
      const x = 0, y = 768, w = 1024, h = 256;
      const g = ctx.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, '#0a1a33'); g.addColorStop(0.55, '#122b52'); g.addColorStop(1, '#0a1220');
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#d9b25a'; ctx.lineWidth = 10; ctx.strokeRect(x + 14, y + 14, w - 28, h - 28);
      ctx.fillStyle = '#d9b25a'; ctx.fillRect(x, y + 34, 70, 8); ctx.fillRect(x + w - 70, y + 214, 70, 8);
      // chequered ends
      for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) { ctx.fillStyle = (r + c) % 2 ? '#f1f1ee' : '#0c0c0f'; ctx.fillRect(x + 36 + c * 26, y + 92 + r * 26, 26, 26); ctx.fillRect(x + w - 88 + c * 26, y + 112 + r * 26, 26, 26); }
      ctx.fillStyle = '#ffd680'; ctx.font = '700 30px "Segoe UI", Arial, sans-serif'; ctx.fillText('R O U N D  0 7   ·   R I V I E R A', x + w / 2, y + 62);
      ctx.fillStyle = '#ffffff';
      const sz = fitFont(ctx, 'AURELIA COAST CIRCUIT', w - 170, 86, 900, 'italic');
      ctx.font = `italic 900 ${sz}px "Arial Black", Impact, "Segoe UI", sans-serif`;
      ctx.fillText('AURELIA COAST CIRCUIT', x + w / 2, y + 138);
      ctx.fillStyle = '#d9b25a'; ctx.font = '600 26px "Segoe UI", Arial, sans-serif'; ctx.fillText('A P E X   G T   W O R L D   S E R I E S', x + w / 2, y + 204);
    }
    // hero banner 2: APEX GT
    {
      const x = 1024, y = 768, w = 1024, h = 256;
      const g = ctx.createLinearGradient(x, y, x + w, y); g.addColorStop(0, '#13060a'); g.addColorStop(0.5, '#b3121f'); g.addColorStop(1, '#e0202e');
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.moveTo(x + 560, y); ctx.lineTo(x + 760, y); ctx.lineTo(x + 640, y + h); ctx.lineTo(x + 440, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
      const sz = fitFont(ctx, 'APEX GT', w - 150, 150, 900, 'italic');
      ctx.font = `italic 900 ${sz}px "Arial Black", Impact, "Segoe UI", sans-serif`;
      ctx.fillText('APEX GT', x + 70, y + 124);
      ctx.fillStyle = '#ffd680'; ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
      ctx.fillText('G R A N D   P R I X   ·   O F F I C I A L', x + 76, y + 214);
      ctx.textAlign = 'center';
    }
    return cv;
  }

  // ---------------------------------------------------------------- mesh utilities
  // smooth-shaded grid (rows x cols). opts: closedCols, outward (bool), centerFn(rowIndex), upNormal, color, colorFn
  function addSmoothGrid(mb, P, opts = {}) {
    const rows = P.length, cols = P[0].length, closed = !!opts.closedCols;
    const N = []; for (let i = 0; i < rows; i++) { const r = []; for (let j = 0; j < cols; j++) r.push([0, 0, 0]); N.push(r); }
    const jmax = closed ? cols : cols - 1;
    const acc = (a, b, c, idxs, n) => {
      for (const [i, j] of idxs) { const t = N[i][j]; t[0] += n[0]; t[1] += n[1]; t[2] += n[2]; }
    };
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < jmax; j++) {
      const j2 = (j + 1) % cols;
      const a = P[i][j], b = P[i][j2], c = P[i + 1][j2], d = P[i + 1][j];
      acc(a, b, c, [[i, j], [i, j2], [i + 1, j2]], V3.cross(V3.sub(b, a), V3.sub(c, a)));
      acc(a, c, d, [[i, j], [i + 1, j2], [i + 1, j]], V3.cross(V3.sub(c, a), V3.sub(d, a)));
    }
    let flip = 1;
    if (opts.outward && opts.centerFn) {
      let s = 0, cnt = 0;
      for (let i = 0; i < rows; i += Math.max(1, Math.floor(rows / 6))) {
        const c = opts.centerFn(i);
        for (let j = 0; j < cols; j++) { const p = P[i][j], n = N[i][j]; s += n[0] * (p[0] - c[0]) + n[1] * (p[1] - c[1]) + n[2] * (p[2] - c[2]); cnt++; }
      }
      if (s < 0) flip = -1;
    } else if (opts.upNormal) {
      let s = 0; for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) s += N[i][j][1];
      if (s < 0) flip = -1;
    }
    const base = mb.vertexCount;
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const n = V3.norm([N[i][j][0] * flip, N[i][j][1] * flip, N[i][j][2] * flip]);
      const c = opts.colorFn ? opts.colorFn(i, j, P[i][j], n) : (opts.color || [1, 1, 1]);
      mb._v(P[i][j], n, j / (cols - 1), i / (rows - 1), c, opts.mat || [0.5, 0, 0, 0]);
    }
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < jmax; j++) {
      const j2 = (j + 1) % cols;
      const a = base + i * cols + j, b = base + i * cols + j2, c = base + (i + 1) * cols + j2, d = base + (i + 1) * cols + j;
      if (flip > 0) mb.idx.push(a, b, c, a, c, d); else mb.idx.push(a, c, b, a, d, c);
    }
  }

  function addLoft(mb, rings, opts = {}) {
    const centers = rings.map(r => { let x = 0, y = 0, z = 0; for (const p of r) { x += p[0]; y += p[1]; z += p[2]; } const n = r.length; return [x / n, y / n, z / n]; });
    addSmoothGrid(mb, rings, { closedCols: true, outward: true, centerFn: i => centers[i], color: opts.color || [1, 1, 1], mat: opts.mat || [0, 0, 0, 0] });
    if (opts.caps) {
      for (const end of [0, rings.length - 1]) {
        const ring = rings[end], c = centers[end], other = centers[end === 0 ? 1 : rings.length - 2];
        // Newell normal
        let nx = 0, ny = 0, nz = 0;
        for (let j = 0; j < ring.length; j++) {
          const a = ring[j], b = ring[(j + 1) % ring.length];
          nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
        }
        let n = V3.norm([nx, ny, nz]);
        const away = V3.sub(c, other);
        if (V3.dot(n, away) < 0) n = V3.mul(n, -1);
        const ci = mb._v(c, n, 0.5, 0.5, opts.color || [1, 1, 1], opts.mat || [0, 0, 0, 0]);
        const start = mb.vertexCount;
        for (let j = 0; j < ring.length; j++) mb._v(ring[j], n, 0.5, 0.5, opts.color || [1, 1, 1], opts.mat || [0, 0, 0, 0]);
        for (let j = 0; j < ring.length; j++) mb.idx.push(ci, start + j, start + (j + 1) % ring.length);
      }
    }
  }

  function addAnnulus(mb, x, r0, r1, segs, color, mat, sign) {
    const base = mb.vertexCount, n = [sign, 0, 0];
    for (let s = 0; s <= segs; s++) {
      const a = s / segs * TAU, cy = Math.cos(a), sy = Math.sin(a);
      mb._v([x, cy * r0, sy * r0], n, 0, 0, color, mat);
      mb._v([x, cy * r1, sy * r1], n, 0, 0, color, mat);
    }
    for (let s = 0; s < segs; s++) { const a = base + s * 2; mb.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }

  // frame local coords: lx along (rx,rz), lz along (tx,tz), y up
  function frameAt(tr, s, lat, side = 1) {
    const p = tr.poseAtDistance(s, lat);
    return { ox: p.x, oz: p.z, rx: p.rx * side, rz: p.rz * side, tx: p.tx, tz: p.tz, side, p };
  }
  function fp(F, lx, ly, lz) { return [F.ox + F.rx * lx + F.tx * lz, ly, F.oz + F.rz * lx + F.tz * lz]; }

  function addFrameBox(mb, F, c, size, color, mat, opts = {}) {
    const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2, cx = c[0], cy = c[1], cz = c[2];
    const R = [F.rx, 0, F.rz], T = [F.tx, 0, F.tz], Y = [0, 1, 0];
    const neg = v => [-v[0], -v[1], -v[2]];
    const topC = opts.topColor || color;
    const quad = (pts, n, colr) => {
      const wp = pts.map(p => fp(F, cx + p[0], cy + p[1], cz + p[2]));
      const wn = V3.norm(R.map((v, i) => v * n[0] + T[i] * n[2] + Y[i] * n[1]));
      mb.addQuad(wp[0], wp[1], wp[2], wp[3], colr, mat, { normal: wn, uvs: opts.uvs || [[0, 0], [1, 0], [1, 1], [0, 1]] });
    };
    quad([[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], [1, 0, 0], color);
    quad([[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], [-1, 0, 0], color);
    quad([[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [0, 0, 1], color);
    quad([[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], [0, 0, -1], color);
    quad([[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [0, 1, 0], topC);
    quad([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], [0, -1, 0], color);
  }

  // textured board quad centred at frame-local (cx,cy,cz); normalLocal = [nr, nt]
  function addBoard(mb, F, cx, cy, cz, w, h, nr, nt, rect, opts = {}) {
    const n = [F.rx * nr + F.tx * nt, 0, F.rz * nr + F.tz * nt];
    const nl = Math.hypot(n[0], n[2]) || 1; n[0] /= nl; n[2] /= nl;
    const C = fp(F, cx, cy, cz);
    const tx = n[2], tz = -n[0], hw = w / 2, hh = h / 2;
    const p0 = [C[0] - tx * hw, C[1] - hh, C[2] - tz * hw], p1 = [C[0] + tx * hw, C[1] - hh, C[2] + tz * hw];
    const p2 = [C[0] + tx * hw, C[1] + hh, C[2] + tz * hw], p3 = [C[0] - tx * hw, C[1] + hh, C[2] - tz * hw];
    const color = opts.color || [1, 1, 1];
    mb.addQuad(p0, p1, p2, p3, color, [opts.rough ?? 0.55, 0, opts.emis ?? 0.16, 1.0], {
      normal: n, uvs: [[rect.u0, rect.v1], [rect.u1, rect.v1], [rect.u1, rect.v0], [rect.u0, rect.v0]]
    });
    if (opts.back !== false) {
      const b = 0.06, nbx = C[0] - n[0] * b, nbz = C[2] - n[2] * b;
      const bc = opts.backColor || [0.03, 0.032, 0.04];
      mb.addQuad([nbx - tx * hw, C[1] - hh, nbz - tz * hw], [nbx - tx * hw, C[1] + hh, nbz - tz * hw], [nbx + tx * hw, C[1] + hh, nbz + tz * hw], [nbx + tx * hw, C[1] - hh, nbz + tz * hw],
        bc, [0.5, 0.6, 0, 0], { normal: [-n[0], 0, -n[2]] });
    }
  }

  // distance to nearest centreline sample + signed info
  function trackInfo(tr, x, z) {
    const idx = tr.nearestGlobal(x, z);
    const dx = x - tr.cx[idx], dz = z - tr.cz[idx];
    return { idx, dist: Math.hypot(dx, dz), lat: dx * tr.rx[idx] + dz * tr.rz[idx] };
  }

  global.RProps = { V3, rng32, TAU, SEA_Y, QUALITY, THEMES, SPONSORS, atlasRects, buildAtlasCanvas, addSmoothGrid, addLoft, addAnnulus, frameAt, fp, addFrameBox, addBoard, trackInfo };
})(window);
