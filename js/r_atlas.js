/* APEX GT — 2048x1024 sponsor atlas: 16 wide 1024x128 strips (aspect 8:1) */
(function (global) {
  'use strict';
  const TAU = Math.PI * 2;
  const R = global.RProps;
  const BRANDS = [
    { n: 'ADI SHERAZ', s: 'LEAD DEVELOPER', bg: ['#0b1018', '#152030'], fg: '#ffffff', ac: '#f4c150' },
    { n: 'APEX LABS', s: 'ADIBINSHERAZ.COM', bg: ['#11141a', '#242a38'], fg: '#f4c150', ac: '#55dcff' },
    { n: 'HELIX', s: 'TYRES', bg: ['#e0b000', '#ffd21f'], fg: '#141414', ac: '#141414' },
    { n: 'SOLARIS', s: 'PETROLEUM', bg: ['#0b3a24', '#17764a'], fg: '#f3f6e8', ac: '#ffd23f' },
    { n: 'KINETIC', s: 'AERO', bg: ['#e9e9e6', '#ffffff'], fg: '#101215', ac: '#e01b2e' },
    { n: 'STRATOS', s: 'TECH', bg: ['#12152e', '#2a3270'], fg: '#cfd9ff', ac: '#6f8cff' },
    { n: 'AERO', s: 'DYNAMICS', bg: ['#c94b02', '#ff7415'], fg: '#ffffff', ac: '#101010' },
    { n: 'TURBO+', s: 'LUBRICANTS', bg: ['#0c0e10', '#1d2126'], fg: '#ffcf33', ac: '#ff4d2e' },
    { n: 'ORBITAL', s: 'SYSTEMS', bg: ['#27063f', '#5b1a94'], fg: '#f5d0ff', ac: '#ff7ad9' },
    { n: 'RIVIERA', s: 'GRAND HOTEL', bg: ['#efe2c6', '#fbf5e6'], fg: '#16324f', ac: '#c8a24a' },
    { n: 'VELOCITY', s: 'SPORT', bg: ['#7c0b1b', '#c4162c'], fg: '#ffffff', ac: '#ffd23f' },
    { n: 'ARGENT', s: 'WATCHES', bg: ['#c3cbd4', '#eef2f6'], fg: '#10161c', ac: '#2e6bff' },
    { n: 'MIRAGE', s: 'ENERGY', bg: ['#062a40', '#0e5f8a'], fg: '#a6f1ff', ac: '#ff8a3d' }
  ];

  R.atlasRects = function () {
    const strips = [];
    for (let i = 0; i < 16; i++) {
      const x = (i % 2) * 1024, y = Math.floor(i / 2) * 128;
      strips.push({ u0: x / 2048, v0: y / 1024, u1: (x + 1024) / 2048, v1: (y + 128) / 1024, aspect: 8 });
    }
    return { strips, chequer: strips[13], hero: strips[14], apex: strips[15] };
  };

  R.buildAtlasCanvas = function () {
    const W = 2048, H = 1024, CW = 1024, CH = 128;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0b0c0f'; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'middle';
    const FONT = '"Arial Black", Impact, "Segoe UI", sans-serif';
    const CELLS = BRANDS.concat([{ special: 'chequer' }, { special: 'circuit' }, { special: 'apex' }]);

    CELLS.forEach((d, i) => {
      const x = (i % 2) * CW, y = Math.floor(i / 2) * CH;
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, CW, CH); ctx.clip();
      if (d.special === 'chequer') {
        const cell = CH / 4;
        for (let r = 0; r < 4; r++) for (let c = 0; c < CW / cell; c++) {
          ctx.fillStyle = (r + c) % 2 ? '#f1f1ee' : '#101014'; ctx.fillRect(x + c * cell, y + r * cell, cell, cell);
        }
        ctx.fillStyle = '#d21c2a'; ctx.fillRect(x, y, CW, 5); ctx.fillRect(x, y + CH - 5, CW, 5);
        ctx.restore(); return;
      }
      if (d.special === 'circuit') {
        const g = ctx.createLinearGradient(x, y, x + CW, y + CH); g.addColorStop(0, '#08172e'); g.addColorStop(0.6, '#123061'); g.addColorStop(1, '#091324');
        ctx.fillStyle = g; ctx.fillRect(x, y, CW, CH);
        ctx.strokeStyle = '#d9b25a'; ctx.lineWidth = 5; ctx.strokeRect(x + 7, y + 7, CW - 14, CH - 14);
        for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
          ctx.fillStyle = (r + c) % 2 ? '#f1f1ee' : '#0c0c0f'; ctx.fillRect(x + 26 + c * 22, y + 38 + r * 22, 22, 22); ctx.fillRect(x + CW - 70 + c * 22, y + 46 + r * 22, 22, 22);
        }
        ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
        ctx.font = `italic 900 70px ${FONT}`; ctx.fillText('AURELIA COAST CIRCUIT', x + CW / 2, y + CH / 2 - 6);
        ctx.fillStyle = '#ffd680'; ctx.font = '700 21px "Segoe UI", Arial, sans-serif';
        ctx.fillText('D E V E L O P E D   B Y   A D I   B I N   S H E R A Z   ·   A P E X   G T', x + CW / 2, y + CH - 24);
        ctx.restore(); return;
      }
      if (d.special === 'apex') {
        const g = ctx.createLinearGradient(x, y, x + CW, y); g.addColorStop(0, '#0d0508'); g.addColorStop(0.45, '#a90f1c'); g.addColorStop(1, '#e32230');
        ctx.fillStyle = g; ctx.fillRect(x, y, CW, CH);
        ctx.fillStyle = 'rgba(0,0,0,0.32)'; ctx.beginPath(); ctx.moveTo(x + 600, y); ctx.lineTo(x + 760, y); ctx.lineTo(x + 660, y + CH); ctx.lineTo(x + 500, y + CH); ctx.closePath(); ctx.fill();
        ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff'; ctx.font = `italic 900 96px ${FONT}`; ctx.fillText('APEX GT', x + 44, y + CH / 2 - 8);
        ctx.fillStyle = '#ffd680'; ctx.font = '700 25px "Segoe UI", Arial, sans-serif'; ctx.fillText('G R A N D   P R I X   ·   O F F I C I A L', x + 382, y + CH / 2 + 14);
        ctx.restore(); return;
      }
      // sponsor strip
      const g = ctx.createLinearGradient(x, y, x + CW, y + CH); g.addColorStop(0, d.bg[0]); g.addColorStop(1, d.bg[1]);
      ctx.fillStyle = g; ctx.fillRect(x, y, CW, CH);
      const st = i % 4;
      if (st === 0) {
        ctx.fillStyle = d.ac; ctx.beginPath(); ctx.moveTo(x + 760, y); ctx.lineTo(x + 900, y); ctx.lineTo(x + 820, y + CH); ctx.lineTo(x + 680, y + CH); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 0.25; ctx.fillStyle = '#fff'; ctx.fillRect(x, y + 10, CW, 5); ctx.fillRect(x, y + CH - 15, CW, 5); ctx.globalAlpha = 1;
      } else if (st === 1) {
        ctx.strokeStyle = d.ac; ctx.lineWidth = 7; ctx.strokeRect(x + 8, y + 8, CW - 16, CH - 16);
        ctx.globalAlpha = 0.18; ctx.fillStyle = d.fg; ctx.beginPath(); ctx.arc(x + CW - 90, y + CH / 2, 92, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
      } else if (st === 2) {
        ctx.fillStyle = d.ac; ctx.fillRect(x, y + CH - 26, CW, 26);
        for (let k = 0; k < 6; k++) { ctx.globalAlpha = 0.28; ctx.beginPath(); ctx.moveTo(x + 640 + k * 44, y); ctx.lineTo(x + 664 + k * 44, y); ctx.lineTo(x + 604 + k * 44, y + CH); ctx.lineTo(x + 580 + k * 44, y + CH); ctx.closePath(); ctx.fill(); } ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = d.ac; ctx.beginPath(); ctx.moveTo(x + 730, y); ctx.lineTo(x + 800, y); ctx.lineTo(x + 730, y + CH); ctx.lineTo(x + 660, y + CH); ctx.closePath(); ctx.fill();
        ctx.fillStyle = d.fg; ctx.globalAlpha = 0.16; ctx.beginPath(); ctx.arc(x + 96, y + CH / 2, 86, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
      }
      ctx.textAlign = 'left'; ctx.fillStyle = d.fg;
      const label = d.n + ' ' + d.s;
      ctx.font = `italic 900 84px ${FONT}`;
      let size = 84; while (ctx.measureText(d.n + '  ').width > 600 && size > 30) { size -= 4; ctx.font = `italic 900 ${size}px ${FONT}`; }
      ctx.fillText(d.n, x + 50, y + CH / 2 - 2);
      const nw = ctx.measureText(d.n + '  ').width;
      ctx.fillStyle = d.ac; ctx.font = `700 ${Math.round(size * 0.42)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText(d.s, x + 50 + nw, y + CH / 2 + 12);
      ctx.restore();
      void label;
    });
    return cv;
  };
})(window);
