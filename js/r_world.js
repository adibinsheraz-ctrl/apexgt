/* APEX GT — procedural circuit world: terrain, coast, ocean, mountains, road, run-off, kerbs, barriers,
 * grandstands, pit complex, start gantry, sponsor boards, tyre walls, trees and light poles. */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep } = global.MathX;
  const { col, shade, MeshBuilder } = global.GL;
  const P = global.RProps;
  const { V3, TAU, SEA_Y, rng32, addSmoothGrid, frameAt, fp, addFrameBox, addBoard, trackInfo } = P;

  function landField(x, z) {
    const ce = 640 + 70 * Math.sin(z * 0.0052 + 1.1) + 26 * Math.sin(z * 0.0145 + 0.3);
    const cs = 760 + 75 * Math.sin(x * 0.0045 + 0.5) + 24 * Math.sin(x * 0.012 + 2.1);
    return Math.min(ce - x, cs - z);
  }
  function rawHeight(x, z, d) {
    const wall = 14.2, lf = landField(x, z);
    const hills = 2.4 + 4.6 * Math.sin(x * 0.0051 + 0.7) * Math.cos(z * 0.0043 - 0.4) + 2.2 * Math.sin(x * 0.012 + z * 0.008) + 1.1 * Math.sin(x * 0.027 - z * 0.019 + 1.7);
    const far = smoothstep(70, 280, d);
    const ridge = smoothstep(-40, -520, z) * (46 + 28 * Math.sin(x * 0.0037 + 1.2) + 14 * Math.sin(x * 0.009 + z * 0.004));
    let h = 0.55 + hills * (0.35 + 0.65 * far) + ridge * smoothstep(60, 200, d);
    h = lerp(-0.09, Math.max(h, 0.15), smoothstep(wall + 1.5, wall + 60, d));
    return lerp(-8.5, h, smoothstep(-30, 95, lf));
  }

  const C_GRASS_A = col('#5d6b38'), C_GRASS_B = col('#7d7a46'), C_GRASS_C = col('#46562e'), C_SAND = col('#c9b182'), C_ROCK = col('#8b8475'), C_UNDER = col('#16282e');
  function terrainColor(x, z, h, lf) {
    const n = 0.5 + 0.5 * Math.sin(x * 0.021 + Math.sin(z * 0.017) * 1.7) * Math.cos(z * 0.024 - x * 0.006);
    const n2 = 0.5 + 0.5 * Math.sin(x * 0.071 + z * 0.053);
    let c = V3.mix(C_GRASS_C, C_GRASS_A, clamp(n * 1.25, 0, 1));
    c = V3.mix(c, C_GRASS_B, clamp((n2 - 0.5) * 1.5, 0, 0.72));
    c = V3.mix(c, C_ROCK, smoothstep(16, 44, h) * 0.8);
    c = V3.mix(c, C_SAND, (1 - smoothstep(18, 78, lf)) * clamp(0.72 + 0.3 * n2, 0, 1));
    if (h < SEA_Y + 0.3) c = V3.mix(c, C_UNDER, smoothstep(SEA_Y + 0.3, SEA_Y - 3.5, h));
    return c;
  }

  // ---------------------------------------------------------------- spatially chunked static world
  // Static props are authored into small MeshBuilders and routed into 128 m grid cells so the
  // renderer can frustum-cull + occlusion-test them with tight AABBs. Big linear builders
  // (kerbs / barriers) pick their chunk per segment.
  const CHUNK_SIZE = 128;
  function _mergeMB(dst, src) {
    const base = dst.vertexCount, sv = src.verts, si = src.idx;
    for (let i = 0; i < sv.length; i++) dst.verts.push(sv[i]);
    for (let i = 0; i < si.length; i++) dst.idx.push(si[i] + base);
  }
  function makeChunks() {
    const map = new Map();
    return {
      map,
      at(x, z) {
        const key = Math.floor(x / CHUNK_SIZE) + ',' + Math.floor(z / CHUNK_SIZE);
        let mb = map.get(key);
        if (!mb) { mb = new MeshBuilder(); mb._key = key; map.set(key, mb); }
        return mb;
      },
      add(x, z, tmp) { _mergeMB(this.at(x, z), tmp); }
    };
  }

  // ---------------------------------------------------------------- static light bake
  // One-time voxel occupancy rasterisation of the static world + per-vertex hemisphere cone AO and
  // sky-visibility rays. Results live in the quantised vertex bake channel (r = AO, g = sky).
  const LIGHT_CELL = 3.0;
  function _occKey(ix, iy, iz) { return ((ix + 2048) * 4096 + (iz + 2048)) * 256 + (iy + 64); }
  function bakeStatic(chunks, terrain) {
    const occ = new Set(), inv = 1 / LIGHT_CELL;
    const mark = (x, y, z) => {
      const iy = Math.floor(y * inv);
      if (iy < -64 || iy > 190) return;
      occ.add(_occKey(Math.floor(x * inv), iy, Math.floor(z * inv)));
    };
    const markTri = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
      const lab = Math.hypot(bx - ax, by - ay, bz - az), lbc = Math.hypot(cx - bx, cy - by, cz - bz), lca = Math.hypot(ax - cx, ay - cy, az - cz);
      const steps = Math.max(1, Math.min(48, Math.ceil(Math.max(lab, lbc, lca) / 2.6)));
      for (let p = 0; p <= steps; p++) {
        const u = p / steps, v = (1 - u);
        for (let q = 0; q <= steps - p; q++) {
          const w = q / steps, t = (1 - u - w);
          // barycentric: A*(1-u-w) + B*u + C*w  (p along AB, q along AC)
          mark(ax * (1 - u - w) + bx * u + cx * w, ay * (1 - u - w) + by * u + cy * w, az * (1 - u - w) + bz * u + cz * w);
        }
        void v;
      }
    };
    const markMB = (mb) => {
      const v = mb.verts, ix = mb.idx;
      for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t] * 15, b = ix[t + 1] * 15, c = ix[t + 2] * 15;
        markTri(v[a], v[a + 1], v[a + 2], v[b], v[b + 1], v[b + 2], v[c], v[c + 1], v[c + 2]);
      }
    };
    for (const mb of chunks.map.values()) markMB(mb);

    const hit = (x, y, z) => occ.has(_occKey(Math.floor(x * inv), Math.floor(y * inv), Math.floor(z * inv)));
    const aoD = [0.9, 2.0, 3.8, 6.4, 10.0], skyD = [2.2, 4.5, 8.0, 13.0, 20.0, 30.0, 44.0];
    const rayAO = (ox, oy, oz, dx, dy, dz) => {
      for (let k = 0; k < aoD.length; k++) {
        const d = aoD[k] + 0.4;
        if (hit(ox + dx * d, oy + dy * d, oz + dz * d)) return 1.0 - k * 0.13;
      }
      return 0;
    };
    const bakeMB = (mb, terrainMode) => {
      const v = mb.verts, n = (v.length / 15) | 0;
      if (mb.bakes.length < n * 4) mb.bakes = new Array(n * 4);
      const sampleH = terrainMode ? terrain.sampleH : null;
      for (let i = 0; i < n; i++) {
        const o = i * 15, x = v[o], y = v[o + 1], z = v[o + 2], nx = v[o + 3], ny = v[o + 4], nz = v[o + 5];
        let r, g;
        if (terrainMode) {
          // horizon scan over the terrain height field -> valley / slope sky visibility
          let maxTan = -1;
          for (let a = 0; a < 8; a++) {
            const ang = a * 0.7853981634, dx = Math.cos(ang), dz = Math.sin(ang);
            for (let k = 0; k < 6; k++) {
              const d = [9, 18, 32, 52, 82, 125][k];
              const t = (sampleH(x + dx * d, z + dz * d) - y - 0.25) / d;
              if (t > maxTan) maxTan = t;
            }
          }
          g = clamp(1 - Math.max(0, maxTan) * 1.15, 0.30, 1.0);
          r = clamp(0.56 + 0.44 * g * smoothstep(0.12, 0.92, ny) + 0.10 * ny, 0.35, 1.0);
        } else {
          let tx, ty, tz;
          if (Math.abs(ny) < 0.92) { tx = -nz; ty = 0; tz = nx; } else { tx = 1; ty = 0; tz = 0; }
          const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
          const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
          const s = 0.55, c = 0.835;
          let occSum = rayAO(x + nx * 0.5, y + ny * 0.5, z + nz * 0.5, nx, ny, nz);
          const tilt = [
            [tx * s + nx * c, ty * s + ny * c, tz * s + nz * c], [-tx * s + nx * c, -ty * s + ny * c, -tz * s + nz * c],
            [bx * s + nx * c, by * s + ny * c, bz * s + nz * c], [-bx * s + nx * c, -by * s + ny * c, -bz * s + nz * c]
          ];
          for (let k = 0; k < 4; k++) {
            const d = tilt[k];
            occSum += 0.72 * rayAO(x + d[0] * 0.5, y + d[1] * 0.5, z + d[2] * 0.5, d[0], d[1], d[2]);
          }
          let skyOcc = 0;
          const sx = nx * 0.35, sz = nz * 0.35;
          for (let k = 0; k < skyD.length; k++) {
            const d = skyD[k];
            if (hit(x + sx * d, y + d, z + sz * d)) { skyOcc = 1 - k * 0.11; break; }
          }
          r = clamp(1.0 - (occSum / 3.88) * 0.72, 0.42, 1.0);
          g = clamp(1.0 - skyOcc * 0.75, 0.40, 1.0);
        }
        mb.bakes[i * 4] = r; mb.bakes[i * 4 + 1] = g; mb.bakes[i * 4 + 2] = 0; mb.bakes[i * 4 + 3] = 1;
      }
    };
    for (const mb of chunks.map.values()) bakeMB(mb, false);
    for (const part of terrain.parts) bakeMB(part.mb, true);
    return occ.size;
  }

  // Oriented bounding boxes of big solid structures (pit bays, grandstand back walls + roofs,
  // Riviera building volumes). The renderer uses them as conservative CPU occluders.
  function addOccBox(occ, F, cx, cy, cz, sx, sy, sz) {
    occ.push({
      c: fp(F, cx, cy, cz),
      ax: [F.rx, 0, F.rz], az: [F.tx, 0, F.tz],
      h: [sx * 0.5, sy * 0.5, sz * 0.5]
    });
  }

  // ---------------------------------------------------------------- road / run-off / kerbs / barriers
  function buildRoad(mb, tr) {
    const N = tr.N, hw = tr.halfWidth, L = tr.length, ds = tr.ds, cols = [-1, 0, 1];
    for (let i = 0; i <= N; i++) {
      const k = i % N, s = i === N ? L : i * ds;
      for (let c = 0; c < 3; c++) {
        const lat = cols[c] * hw, y = 0.024 + (c === 1 ? 0.012 : 0);
        mb._v([tr.cx[k] + tr.rx[k] * lat, y, tr.cz[k] + tr.rz[k] * lat], [0, 1, 0], cols[c], s, [1, 1, 1], [0, 0, 0, 0]);
      }
    }
    for (let i = 0; i < N; i++) for (let c = 0; c < 2; c++) {
      const a = i * 3 + c, b = a + 1, d = a + 3, e = d + 1;
      mb.idx.push(a, b, d, b, e, d);
    }
  }
  function buildRunoff(mb, tr) {
    const N = tr.N, hw = tr.halfWidth, L = tr.length, ds = tr.ds, wall = tr.wallOffset;
    for (const side of [-1, 1]) {
      const base = mb.vertexCount;
      for (let i = 0; i <= N; i++) {
        const k = i % N, s = i === N ? L : i * ds;
        for (let c = 0; c <= 3; c++) {
          const f = c / 3, lat = side * (hw + f * (wall + 0.8 - hw));
          mb._v([tr.cx[k] + tr.rx[k] * lat, 0.006, tr.cz[k] + tr.rz[k] * lat], [0, 1, 0], f, s, [1, 1, 1], [0, 0, 0, 0]);
        }
      }
      for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) {
        const a = base + i * 4 + c, b = a + 1, d = a + 4, e = d + 1;
        mb.idx.push(a, b, d, b, e, d);
      }
    }
  }
  function buildKerbs(wbAt, tr) {
    const N = tr.N, hw = tr.halfWidth, kw = tr.kerbWidth, cR = col('#c01822'), cW = col('#e9e7e2'), mK = [0.62, 0, 0, 0];
    const W = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!tr.kerb[i]) continue;
      let run = 1;
      for (let k = 1; k <= 3; k++) { if (tr.kerb[(i - k + N) % N]) run++; else break; }
      for (let k = 1; k <= 3; k++) { if (tr.kerb[(i + k) % N]) run++; else break; }
      W[i] = kw * clamp((run - 0.5) / 5.2, 0.3, 1);
    }
    for (let i = 0; i < N; i++) {
      const i1 = (i + 1) % N;
      if (!tr.kerb[i] || !tr.kerb[i1]) continue;
      const c = i % 2 ? cR : cW;
      const wb = wbAt((tr.cx[i] + tr.cx[i1]) * 0.5, (tr.cz[i] + tr.cz[i1]) * 0.5);
      for (const side of [-1, 1]) {
        const p = (k, lat, y) => [tr.cx[k] + tr.rx[k] * side * lat, y, tr.cz[k] + tr.rz[k] * side * lat];
        wb.addQuad(p(i, hw - 0.02, 0.028), p(i1, hw - 0.02, 0.028), p(i1, hw + W[i1], 0.072), p(i, hw + W[i], 0.072), c, mK, { normal: [0, 1, 0], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] });
        const nOut = [-side * tr.rx[i], 0.3, -side * tr.rz[i]];
        wb.addQuad(p(i, hw + W[i] + 0.01, 0.004), p(i1, hw + W[i1] + 0.01, 0.004), p(i1, hw + W[i1], 0.072), p(i, hw + W[i], 0.072), c, mK, { normal: nOut });
      }
    }
  }
  function inPitZone(tr, s) { return s > tr.length - 22 || s < 150; }
  function buildBarriers(wbAt, tr) {
    const N = tr.N, ds = tr.ds, wall = tr.wallOffset, L = tr.length;
    const cConc = col('#a9a7a2'), cConcD = col('#7b7975'), cTop = col('#8d8b86'), cRed = col('#b3121f'), cWht = col('#e8e6e0'), mB = [0.88, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      const i1 = (i + 1) % N, sMid = (i + 0.5) * ds;
      const stripe = Math.floor(sMid / 7.0) % 2 ? cRed : cWht;
      const wb = wbAt((tr.cx[i] + tr.cx[i1]) * 0.5, (tr.cz[i] + tr.cz[i1]) * 0.5);
      for (const side of [-1, 1]) {
        if (side === -1 && inPitZone(tr, sMid)) continue;
        const p = (k, off, y) => [tr.cx[k] + tr.rx[k] * side * off, y, tr.cz[k] + tr.rz[k] * side * off];
        const nIn = [-side * (tr.rx[i] + tr.rx[i1]) * 0.5, 0, -side * (tr.rz[i] + tr.rz[i1]) * 0.5];
        const a = wall + 0.22, b = wall + 0.66;
        wb.addQuad(p(i, a, -0.05), p(i1, a, -0.05), p(i1, a, 0.80), p(i, a, 0.80), cConc, mB, { normal: nIn });
        wb.addQuad(p(i, a, 0.80), p(i1, a, 0.80), p(i1, a, 1.03), p(i, a, 1.03), stripe, mB, { normal: nIn });
        wb.addQuad(p(i, a, 1.03), p(i1, a, 1.03), p(i1, b, 1.03), p(i, b, 1.03), cTop, mB, { normal: [0, 1, 0] });
        wb.addQuad(p(i, b, -0.05), p(i, b, 1.03), p(i1, b, 1.03), p(i1, b, -0.05), cConcD, mB, { normal: [side * tr.rx[i], 0, side * tr.rz[i]] });
      }
    }
  }
  function buildGridMarks(wb, tr) {
    const cW = col('#dedcd6'), m = [0.6, 0, 0, 0];
    for (const g of tr.grid) {
      const fx = Math.cos(g.heading), fz = Math.sin(g.heading), rx = -fz, rz = fx;
      const pt = (f, l) => [g.x + fx * f + rx * l, 0.043, g.z + fz * f + rz * l];
      const quad = (f0, f1, l0, l1) => wb.addQuad(pt(f0, l0), pt(f1, l0), pt(f1, l1), pt(f0, l1), cW, m, { normal: [0, 1, 0] });
      quad(2.62, 2.76, -1.28, 1.28); quad(1.75, 2.76, -1.28, -1.14); quad(1.75, 2.76, 1.14, 1.28);
      quad(-3.05, -2.93, -1.28, 1.28);
    }
  }

  // ---------------------------------------------------------------- buildings
  function addStand(tr, rects, chunks, sCenter, length, side, latInner, tiers, exclusions, inst, occ) {
    const wb = new MeshBuilder();
    const bodies = [], heads = [];
    const F = frameAt(tr, sCenter, 0, side);
    const yaw = Math.atan2(-F.rz, F.rx);
    const segs = Math.max(2, Math.round(length / 14)), segLen = length / segs, depth = tiers * 0.92;
    const mConc = [0.85, 0, 0, 0], mMatte = [0.9, 0, 0, 0], mMetal = [0.35, 0.55, 0, 0];
    const cWallA = col('#cbc9c3'), cWallB = col('#b9b7b1'), cSeat = [col('#8c8a85'), col('#7d7b76')];
    const cRoof = col('#dedcd6'), cSteel = col('#2a2e36');
    const crowdCols = ['#d8262e', '#1f6feb', '#f2c230', '#f2f2ee', '#27a35a', '#ff7a1a', '#8f3fe0', '#e85d8a', '#2cc3d9', '#222428', '#f5f5f0', '#c41a24', '#f2f2ee', '#1f6feb'].map(h => col(h));
    const skinCols = [col('#c98e6a'), col('#a36b48'), col('#e0b08c'), col('#7a4f36')].map(c => shade(c, 0.85));
    const rnd = rng32(1000 + Math.round(sCenter * 7 + side * 13));
    for (let si = 0; si < segs; si++) {
      const lz = -length / 2 + (si + 0.5) * segLen;
      addFrameBox(wb, F, [latInner + depth / 2, 0.05, lz], [depth + 1.4, 0.34, segLen], col('#6a6862'), mConc, { topColor: col('#5c5a55') });
      for (let k = 0; k < tiers; k++) {
        const topY = 0.30 + (k + 1) * 0.44, lx = latInner + k * 0.92 + 0.46;
        addFrameBox(wb, F, [lx, (topY - 0.1) / 2, lz], [0.92, topY + 0.1, segLen], k % 2 ? cWallA : cWallB, mConc, { topColor: cSeat[k % 2] });
        const cnt = Math.floor(segLen / 0.92);
        for (let c = 0; c < cnt; c++) {
          if (rnd() < 0.13) continue;
          const zz = lz - segLen / 2 + (c + 0.5) * 0.92 + (rnd() - 0.5) * 0.16;
          const xx = lx + (rnd() - 0.5) * 0.22;
          const shirt = crowdCols[Math.floor(rnd() * crowdCols.length)];
          const hh = 0.46 + rnd() * 0.16;
          // crowd are GPU instances: body box + optional head box share transforms, tint = shirt / skin
          const wp = fp(F, xx, topY, zz);
          const ph = rnd();
          const bob = -(0.55 + rnd() * 0.55);
          bodies.push(wp[0], wp[1], wp[2], yaw, 1, hh, 1, ph, shirt[0], shirt[1], shirt[2], bob);
          if (rnd() < 0.55) {
            const sk = skinCols[Math.floor(rnd() * skinCols.length)];
            const hs = 0.56 + rnd() * 0.10;
            heads.push(wp[0], wp[1] + hh - 0.005, wp[2], yaw, hs, 0.20 + rnd() * 0.04, hs * 0.74, ph, sk[0] * 1.2, sk[1] * 1.2, sk[2] * 1.2, bob);
          }
        }
      }
    }
    const backLat = latInner + depth + 0.85, wallH = 0.30 + tiers * 0.44 + 3.2;
    addFrameBox(wb, F, [backLat, wallH / 2 - 0.1, 0], [0.5, wallH, length], cWallB, mConc, { topColor: col('#d8d6d1') });
    addFrameBox(wb, F, [latInner - 0.45, 0.55, 0], [0.32, 1.15, length], col('#b3b1ac'), mConc);
    const nb = Math.max(2, Math.round(length / 11)), bw = length / nb;
    for (let b = 0; b < nb; b++) {
      const lz = -length / 2 + (b + 0.5) * bw;
      addBoard(wb, F, latInner - 0.63, 0.88, lz, bw - 0.25, 1.1, -1, 0, rects.strips[(b * 3 + Math.abs(Math.round(sCenter))) % 13], { back: false, emis: 0.22 });
    }
    const roofY = 0.30 + tiers * 0.44 + 5.1, roofFront = latInner - 1.6, roofBack = latInner + depth + 1.6;
    addFrameBox(wb, F, [(roofFront + roofBack) / 2, roofY, 0], [roofBack - roofFront, 0.26, length + 1.6], cRoof, mMetal, { topColor: col('#efeeea') });
    addFrameBox(wb, F, [roofFront - 0.02, roofY - 0.3, 0], [0.14, 0.52, length + 1.6], col('#3a3e48'), mMetal);
    addFrameBox(wb, F, [roofFront + 0.3, roofY - 0.22, 0], [0.22, 0.07, length * 0.94], col('#fff2d8'), [0.4, 0, 0.85, 0]);
    for (let si = 0; si <= segs; si++) addFrameBox(wb, F, [roofFront + 0.42, (roofY - 0.1) / 2, -length / 2 + si * segLen], [0.36, roofY - 0.1, 0.36], cSteel, mMetal);
    addFrameBox(wb, F, [backLat, roofY - 0.75, 0], [0.4, 1.5, length], col('#4b4f5a'), [0.5, 0.3, 0, 0]);
    exclusions.push({ x: F.ox + F.rx * (latInner + depth / 2), z: F.oz + F.rz * (latInner + depth / 2), r: length / 2 + depth + 12 });
    _mergeMB(chunks.at(F.ox, F.oz), wb);
    if (bodies.length) inst.crowd.push({ bodies, heads, x: F.ox, z: F.oz });
    // solid occluders: back wall slab + roof slab (both are full boxes of the stand)
    addOccBox(occ, F, backLat, wallH / 2 - 0.1, 0, 0.5, wallH, length);
    addOccBox(occ, F, (roofFront + roofBack) / 2, roofY, 0, roofBack - roofFront, 0.26, length + 1.6);
  }

  function addPit(tr, rects, exclusions, chunks, occ) {
    const wall = tr.wallOffset, side = -1, latInner = wall + 4.8, depth = 11.2, H = 6.9, bays = 12, bayLen = 13.2, s0 = -15.2;
    const mConc = [0.82, 0, 0, 0], mMetal = [0.35, 0.5, 0, 0], mAsph = [0.82, 0, 0, 0], mMatte = [0.9, 0, 0, 0];
    const cWallA = col('#e2e0da'), cWallB = col('#c9c7c1'), cRoof = col('#eceae5'), cSteel = col('#2a2e36'), cGarage = col('#0b0e13');
    const teamCols = ['#d81e2a', '#1156d6', '#f0b400', '#12894b', '#f05a0a', '#e8e8ec', '#5b2bd9', '#14161a', '#d81e2a', '#1156d6', '#f0b400', '#12894b'].map(h => col(h));
    const emit = (cx, cz, fn) => { const tmp = new MeshBuilder(); fn(tmp); _mergeMB(chunks.at(cx, cz), tmp); };
    for (let b = 0; b < bays; b++) {
      const s = s0 + (b + 0.5) * bayLen, F = frameAt(tr, s, 0, side);
      addOccBox(occ, F, latInner + depth / 2, H / 2 + 0.06, 0, depth, H, bayLen - 0.06);
      emit(F.ox, F.oz, wb => {
        addFrameBox(wb, F, [(wall + latInner) / 2 + 0.1, 0.03, 0], [latInner - wall + 0.4, 0.05, bayLen + 0.4], col('#55585d'), mAsph, { topColor: col('#606368') });
        addFrameBox(wb, F, [latInner + depth / 2, H / 2 + 0.06, 0], [depth, H, bayLen - 0.06], b % 2 ? cWallA : cWallB, mConc, { topColor: cRoof });
        addFrameBox(wb, F, [latInner - 0.03, 2.12, 0], [0.2, 4.05, bayLen - 2.4], cGarage, [0.6, 0.2, 0.14, 0]);
        addFrameBox(wb, F, [latInner + 0.04, 3.98, 0], [0.16, 0.12, bayLen - 3.4], col('#dfe9ff'), [0.3, 0, 1.1, 0]);
        for (const sz of [-1, 1]) {
          addFrameBox(wb, F, [latInner - 0.12, 2.08, sz * (bayLen / 2 - 0.85)], [0.42, 4.2, 0.42], cWallB, mConc);
          addFrameBox(wb, F, [latInner - 0.45, H + 0.22, sz * (bayLen / 2 - 1.04)], [0.18, 2.1, 0.18], cSteel, mMetal);
        }
        addFrameBox(wb, F, [latInner - 0.12, 4.22, 0], [0.46, 0.42, bayLen - 1.4], cWallB, mConc);
        addFrameBox(wb, F, [latInner - 0.1, 4.62, 0], [0.16, 0.2, bayLen - 2.2], teamCols[b % 12], [0.4, 0.2, 0.15, 0]);
        addBoard(wb, F, latInner - 0.22, 5.12, 0, bayLen - 2.6, 0.78, -1, 0, rects.strips[(b * 5 + 3) % 13], { back: false, emis: 0.2 });
        addFrameBox(wb, F, [latInner - 0.04, 6.12, 0], [0.14, 1.0, bayLen - 1.2], col('#0e1c30'), [0.08, 0.14, -2.0, 0]);
        for (let m = 0; m <= 4; m++) addFrameBox(wb, F, [latInner - 0.13, 6.12, -(bayLen - 1.2) / 2 + m * (bayLen - 1.2) / 4], [0.1, 1.12, 0.09], col('#aeb6c2'), [0.3, 0.7, 0, 0]);
        addFrameBox(wb, F, [latInner + depth / 2 - 1.1, H + 0.22, 0], [depth + 3.4, 0.36, bayLen + 0.04], cRoof, mConc, { topColor: col('#f4f3ef') });
        addFrameBox(wb, F, [latInner - 2.75, H + 0.54, 0], [0.22, 0.46, bayLen + 0.04], cSteel, mMetal);
      });
    }
    // rooftop billboards
    for (const [s, rect, w] of [[36, rects.hero, 12.6], [94, rects.apex, 12.6]]) {
      const F = frameAt(tr, s, 0, side), h = w / 8;
      emit(F.ox, F.oz, wb => {
        addBoard(wb, F, latInner - 2.9, H + 1.9, 0, w, h, -1, 0, rect, { back: true, emis: 0.32 });
        for (const sz of [-1, 1]) addFrameBox(wb, F, [latInner - 2.5, H + 1.25, sz * w * 0.35], [0.16, 1.6, 0.16], cSteel, mMetal);
      });
    }
    // pit wall with sponsor boards
    const nav = [col('#d21c2a'), col('#f2f2ee')];
    for (let k = 0; k < 21; k++) {
      const s = -16 + (k + 0.5) * 8, Fw = frameAt(tr, s, 0, side), lx = wall + 1.15;
      emit(Fw.ox, Fw.oz, wb => {
        addFrameBox(wb, Fw, [lx, 0.5, 0], [0.42, 1.12, 8.06], col('#c6c4be'), mConc, { topColor: col('#d6d4cf') });
        addBoard(wb, Fw, lx - 0.25, 1.38, 0, 6.6, 0.825, -1, 0, rects.strips[k % 13], { back: false, emis: 0.22 });
        addFrameBox(wb, Fw, [lx, 0.99, 0], [0.16, 0.1, 8.06], nav[k % 2], mMatte);
      });
    }
    exclusions.push({ x: frameAt(tr, 22, latInner + depth / 2, side).ox, z: frameAt(tr, 22, latInner + depth / 2, side).oz, r: 62 });
    exclusions.push({ x: frameAt(tr, 104, latInner + depth / 2, side).ox, z: frameAt(tr, 104, latInner + depth / 2, side).oz, r: 66 });
  }

  function addGantry(tr, rects, chunks) {
    const F = frameAt(tr, 0, 0, 1), wall = tr.wallOffset, span = wall + 2.6;
    const cSteel = col('#1c2028'), mMetal = [0.35, 0.6, 0, 0], mMatte = [0.7, 0.1, 0, 0];
    const wb = new MeshBuilder();
    for (const sx of [-1, 1]) {
      for (const sz of [-0.42, 0.42]) addFrameBox(wb, F, [sx * span, 4.3, sz], [0.32, 8.6, 0.32], cSteel, mMetal);
      for (let k = 0; k < 4; k++) {
        const y = 1.2 + k * 1.9;
        addFrameBox(wb, F, [sx * span, y, 0], [0.24, 0.16, 1.1], cSteel, mMetal);
      }
      addFrameBox(wb, F, [sx * span, 0.35, 0], [1.1, 0.7, 1.6], col('#2c313b'), [0.8, 0.1, 0, 0]);
    }
    // top truss
    addFrameBox(wb, F, [0, 8.1, 0], [span * 2 + 0.6, 0.9, 1.0], cSteel, mMetal);
    addFrameBox(wb, F, [0, 6.75, 0], [span * 2, 2.1, 0.36], col('#0e1219'), mMetal);
    addFrameBox(wb, F, [0, 7.55, -0.5], [span * 2 + 0.4, 0.09, 0.07], col('#ffd680'), [0.4, 0.2, 0.7, 0]);
    // banners both faces
    for (const face of [-1, 1]) {
      addBoard(wb, F, 0, 6.72, face * 0.28, 12.8, 1.6, 0, face, rects.hero, { back: false, emis: 0.3 });
      for (const sx of [-1, 1]) addBoard(wb, F, sx * 9.6, 6.72, face * 0.28, 4.6, 1.6, 0, face, rects.chequer, { back: false, emis: 0.2 });
    }
    _mergeMB(chunks.at(F.ox, F.oz), wb);
    const pods = [];
    for (const cx of [-2.4, -1.2, 0, 1.2, 2.4]) pods.push(fp(F, cx, 5.42, -0.62));
    return pods;
  }

  // ---------------------------------------------------------------- trackside boards, tyres, poles, boats, trees
  function addBoards(tr, rects, chunks) {
    const wall = tr.wallOffset;
    const place = (s, side, strip, w, cy, h) => {
      const F = frameAt(tr, s, side * (wall + 0.98), side);
      const wb = new MeshBuilder();
      addBoard(wb, F, 0, cy, 0, w, h, -1, 0, strip, { back: true, emis: 0.24 });
      for (const dz of [-w * 0.36, w * 0.36]) addFrameBox(wb, F, [0.2, (cy + h / 2) / 2, dz], [0.14, cy + h / 2, 0.14], col('#33373f'), [0.5, 0.5, 0, 0]);
      _mergeMB(chunks.at(F.ox, F.oz), wb);
    };
    // main straight right side
    for (let k = 0; k < 10; k++) place(-34 + k * 17.6, 1, rects.strips[k % 13], 13.2, 1.44, 1.65);
    // around the rest of the circuit
    let idx = 0;
    for (let s = 166; s < tr.length - 20; s += 43, idx++) {
      const side = idx % 2 ? 1 : -1;
      place(s, side, rects.strips[(idx * 5 + 2) % 13], 12.4, 1.44, 1.55);
    }
    // hero boards at key braking zones
    place(188, 1, rects.apex, 15, 1.5, 1.87); place(1180, -1, rects.hero, 15, 1.5, 1.87);
  }

  function findCorners(tr, count) {
    const N = tr.N, ds = tr.ds, ac = new Float32Array(N);
    for (let i = 0; i < N; i++) { let s = 0; for (let k = -6; k <= 6; k++) s += Math.abs(tr.curvature[(i + k + N) % N]); ac[i] = s / 13; }
    const cands = [];
    for (let i = 0; i < N; i++) {
      const a = ac[(i - 1 + N) % N], b = ac[i], c = ac[(i + 1) % N];
      if (b > 0.0075 && b >= a && b >= c) cands.push({ i, s: i * ds, v: b, curve: tr.curvature[i] });
    }
    cands.sort((p, q) => q.v - p.v);
    const out = [];
    for (const c of cands) {
      if (out.every(o => { const d = Math.abs(o.s - c.s); return d > 140 && d < tr.length - 140; })) out.push(c);
      if (out.length >= count) break;
    }
    return out;
  }

  // tyre barriers are GPU instances, split per corner so each stack frustum-culls on its own
  function addTyres(inst, tr, corners) {
    const wall = tr.wallOffset;
    const dark = col('#141518'), red = col('#b01822'), white = col('#e3e1dc');
    const yaw = 0.7;
    for (const c of corners) {
      const side = c.curve > 0 ? -1 : 1; // outside of corner
      const data = [], pc = tr.poseAtDistance(c.s, side * (wall - 1.25));
      for (let ds = -16; ds <= 34; ds += 2.1) {
        const s = (c.s + ds + tr.length) % tr.length, p = tr.poseAtDistance(s, side * (wall - 1.25));
        for (let row = 0; row < 3; row++) {
          const colr = row < 2 ? dark : (Math.round((ds + 16) / 2.1) % 2 ? red : white);
          data.push(p.x + (row - 1) * 0.03, 0.02 + row * 0.25, p.z, yaw + row * 0.5, 1, 1, 1, 0, colr[0], colr[1], colr[2], 0);
        }
      }
      if (data.length) inst.tyres.push({ data, x: pc.x, z: pc.z });
    }
  }

  function addPoles(tr, corners, chunks) {
    const wall = tr.wallOffset;
    const poleC = col('#4b5058'), mP = [0.4, 0.65, 0, 0], mIn = [0.4, 0.1, 0, 0];
    const place = (s, side) => {
      const lat = side * (wall + 3.4), p = tr.poseAtDistance(s, lat), top = 10.4;
      const wb = new MeshBuilder();
      wb.addCylinder([p.x, 0, p.z], [p.x, top, p.z], 0.19, 0.11, 6, poleC, mP);
      const ax = -side * p.rx * 2.8, az = -side * p.rz * 2.8;
      wb.addCylinder([p.x, top, p.z], [p.x + ax, top + 0.25, p.z + az], 0.09, 0.07, 5, poleC, mP);
      const F = frameAt(tr, s, side * (wall + 0.6), side);
      addFrameBox(wb, F, [0, top + 0.2, 0], [1.15, 0.13, 0.38], col('#fff0d0'), [0.35, 0, 1.0, 0]);
      _mergeMB(chunks.at(p.x, p.z), wb);
    };
    for (const s of [-24, 26, 76, 126, 168]) place(s, -1);
    for (const s of [-18, 32, 82, 132, 172]) place(s, 1);
    corners.forEach((c, i) => place((c.s + tr.length) % tr.length, c.curve > 0 ? -1 : 1));
  }

  function addBoats(chunks) {
    const hull = col('#efefec'), mW = [0.5, 0.05, 0.15, 0];
    for (const [x, z, a, sc] of [[760, 250, 0.5, 1.0], [900, 690, -0.4, 1.25], [560, 1080, 0.9, 1.1]]) {
      const wb = new MeshBuilder();
      const F = { ox: x, oz: z, rx: Math.cos(a), rz: Math.sin(a), tx: -Math.sin(a), tz: Math.cos(a) };
      addFrameBox(wb, F, [0, SEA_Y + 0.45, 0], [2.3 * sc, 1.0, 7.5 * sc], hull, mW, { topColor: col('#d8d2c2') });
      addFrameBox(wb, F, [0, SEA_Y + 1.25, 1.0 * sc], [1.5 * sc, 0.75, 2.4 * sc], col('#e8e4d8'), mW);
      wb.addCylinder([x, SEA_Y + 1.0, z], [x, SEA_Y + 11 * sc, z], 0.11, 0.07, 5, col('#d8d8d8'), mW, { caps: false });
      const top = [x, SEA_Y + 11 * sc, z], bow = [x - F.tx * 3.2 * sc, SEA_Y + 1.5, z - F.tz * 3.2 * sc], stern = [x + F.tx * 0.5, SEA_Y + 1.5, z + F.tz * 0.5];
      wb.addTri(top, bow, stern, col('#f6f2e7'), mW, { normal: [-F.rx, 0, -F.rz] });
      _mergeMB(chunks.at(x, z), wb);
    }
  }

  // ---------------------------------------------------------------- cloth flags & canopies (animated cloth folds)
  function addClothFlag(wb, x, y, z, yaw, w, h, color) {
    const poleC = col('#c8ccd4');
    wb.addCylinder([x, y, z], [x, y + h + 3.8, z], 0.065, 0.04, 6, poleC, [0.3, 0.7, 0, 0]);
    const nx = 6, ny = 4, dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rn = [-dz, 0, dx], mCloth = [0.85, 0.0, -1.0, 0.0];
    const base = wb.vertexCount;
    for (let j = 0; j <= ny; j++) {
      const v = j / ny, py = y + 3.8 + (1 - v) * h;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx;
        const px = x + dx * (u * w + 0.06), pz = z + dz * (u * w + 0.06);
        wb._v([px, py, pz], rn, u, v, color, mCloth);
      }
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      wb.idx.push(a, b, c, b, d, c);
    }
  }

  function addClothCanopy(wb, x, y, z, yaw, w, d, sag, color) {
    const nx = 6, nz = 4;
    const cx = Math.cos(yaw), sz = Math.sin(yaw);
    const rx = -sz, rz = cx, mCloth = [0.88, 0.0, -1.0, 0.0];
    const base = wb.vertexCount;
    for (let j = 0; j <= nz; j++) {
      const v = j / nz, lz = (v - 0.5) * d;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx, lx = (u - 0.5) * w;
        const edgePin = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const py = y - sag * edgePin;
        wb._v([x + cx * lx + rx * lz, py, z + sz * lx + rz * lz], [0, 1, 0], u, v, color, mCloth);
      }
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      wb.idx.push(a, c, b, b, c, d);
    }
    const postC = col('#2b3038'), mMetal = [0.35, 0.65, 0, 0];
    for (const sx of [-0.48 * w, 0.48 * w]) for (const szp of [-0.48 * d, 0.48 * d]) {
      const px = x + cx * sx + rx * szp, pz = z + sz * sx + rz * szp;
      wb.addCylinder([px, y - 3.6, pz], [px, y, pz], 0.08, 0.07, 5, postC, mMetal);
    }
  }

  function addClothProps(tr, chunks) {
    const flagCols = [col('#d21c2a'), col('#f4c150'), col('#1858d6'), col('#e8e6e0'), col('#148c4d')];
    for (let k = 0; k < 10; k++) {
      const s = -18 + k * 18, F = frameAt(tr, s, tr.wallOffset + 15.8, -1);
      const wb = new MeshBuilder();
      addClothFlag(wb, F.ox, 0, F.oz, Math.atan2(F.tz, F.tx) + 0.35, 2.3, 1.35, flagCols[k % flagCols.length]);
      _mergeMB(chunks.at(F.ox, F.oz), wb);
    }
    for (const [s, side, lat, colr] of [[32, 1, tr.wallOffset + 16.5, col('#ece6da')], [78, 1, tr.wallOffset + 16.5, col('#d21c2a')], [330, -1, tr.wallOffset + 15.5, col('#ece6da')], [1110, -1, tr.wallOffset + 15.5, col('#f4c150')]]) {
      const F = frameAt(tr, s, side * lat, side);
      const wb = new MeshBuilder();
      addClothCanopy(wb, F.ox, 3.6, F.oz, Math.atan2(F.tz, F.tx), 8.5, 5.2, 0.38, colr);
      _mergeMB(chunks.at(F.ox, F.oz), wb);
    }
  }

  // ---------------------------------------------------------------- procedural Shape Grammar architecture
  function buildRivieraBuildings(tr, exclusions, chunks, occ) {
    let wb = null; // per-building target builder, merged into its spatial chunk after each lot
    const rnd = rng32(44021);
    const palettes = [
      { wall: col('#dcd4c6'), trim: col('#f0ece4'), roof: col('#9e4e38'), glass: col('#122436') },
      { wall: col('#d4bfa4'), trim: col('#ebe4d6'), roof: col('#8c4532'), glass: col('#142638') },
      { wall: col('#e4dfd6'), trim: col('#b9b4aa'), roof: col('#3e4754'), glass: col('#102030') },
      { wall: col('#c9bca8'), trim: col('#eae5dc'), roof: col('#a6593f'), glass: col('#15283a') }
    ];
    const mFacade = [0.78, 0.0, -0.4, 0.0];
    const mTrim = [0.68, 0.05, 0.0, 0.0];
    const mGlass = [0.08, 0.14, -2.0, 0.0]; // interior-mapped architectural glazing
    const mRoof = [0.80, 0.05, 0.0, 0.0];

    // Grammar Production Rules:
    // Lot -> Podium + Massing(SteppedTower | TwinWing | TerracedVilla)
    // Massing -> Floors -> FacadeBay(GlazedCurtain | SlabArticulation) + RoofRule(Pergola | Penthouse | HipCap)
    const addBox = (F, cx, cy, cz, sx, sy, sz, c, mat) => addFrameBox(wb, F, [cx, cy, cz], [sx, sy, sz], c, mat);
    const applyVolume = (F, cx, baseY, cz, w, d, floors, floorH, pal, rule) => {
      const H = floors * floorH;
      addOccBox(occ, F, cx, baseY + H / 2, cz, w, H, d); // solid main volume
      addBox(F, cx, baseY + H / 2, cz, w, H, d, pal.wall, mFacade);
      for (let fl = 1; fl <= floors; fl++) {
        const sy = baseY + fl * floorH;
        addBox(F, cx, sy, cz, w + 0.42, 0.24, d + 0.42, pal.trim, mTrim);
        if (fl < floors || rule !== 'villa') {
          const wh = floorH * 0.62, wy = baseY + (fl - 0.5) * floorH + 0.08;
          addBox(F, cx, wy, cz, w + 0.08, wh, d * 0.84, pal.glass, mGlass);
          addBox(F, cx, wy, cz, w * 0.84, wh, d + 0.08, pal.glass, mGlass);
        }
      }
      const roofY = baseY + H + 0.22;
      if (rule === 'penthouse') {
        addBox(F, cx, roofY + 1.35, cz, w * 0.58, 2.7, d * 0.58, pal.wall, mFacade);
        addBox(F, cx, roofY + 1.4, cz, w * 0.52, 1.8, d * 0.62, pal.glass, mGlass);
        addBox(F, cx, roofY + 2.75, cz, w * 0.64, 0.26, d * 0.64, pal.trim, mTrim);
      } else if (rule === 'pergola') {
        addBox(F, cx, roofY + 0.25, cz, w + 0.5, 0.35, d + 0.5, pal.trim, mTrim);
        addClothCanopy(wb, F.ox + F.rx * cx + F.tx * cz, roofY + 2.4, F.oz + F.rz * cx + F.tz * cz, Math.atan2(F.tz, F.tx), w * 0.72, d * 0.72, 0.24, col('#efeae0'));
      } else {
        addBox(F, cx, roofY + 0.35, cz, w + 0.7, 0.7, d + 0.7, pal.roof, mRoof);
      }
    };

    const candidates = [
      [180, 120], [260, 165], [340, 110], [420, 155], [510, 95], [555, 220],
      [525, 360], [545, 480], [500, 610], [430, 660], [310, 645], [190, 640],
      [-210, -180], [-320, -120], [-420, -210], [-280, 220], [-390, 310], [-480, 180],
      [-120, -260], [40, -290], [210, -250], [360, -210], [480, -130], [-560, -60]
    ];
    for (const [cx, cz] of candidates) {
      const x = cx + (rnd() - 0.5) * 26, z = cz + (rnd() - 0.5) * 26;
      if (landField(x, z) < 34) continue;
      const ti = trackInfo(tr, x, z);
      if (ti.dist < 38) continue;
      let blocked = false;
      for (const e of exclusions) if ((x - e.x) ** 2 + (z - e.z) ** 2 < (e.r + 16) ** 2) { blocked = true; break; }
      if (blocked) continue;

      const h = rawHeight(x, z, ti.dist);
      if (h < -0.2 || h > 42) continue;
      const yaw = rnd() * TAU;
      const F = { ox: x, oz: z, rx: Math.cos(yaw), rz: Math.sin(yaw), tx: -Math.sin(yaw), tz: Math.cos(yaw) };
      const pal = palettes[Math.floor(rnd() * palettes.length)];
      const kind = rnd();
      const w = 13 + rnd() * 9, d = 10 + rnd() * 7;
      wb = new MeshBuilder();
      addOccBox(occ, F, 0, h - 2.0, 0, w + 2.2, 5.2, d + 2.2); // podium base
      addBox(F, 0, h - 2.0, 0, w + 2.2, 5.2, d + 2.2, pal.trim, mFacade);
      const baseY = h + 0.6;
      if (kind < 0.34) {
        applyVolume(F, 0, baseY, 0, w, d, 2, 3.3, pal, 'podium');
        applyVolume(F, -w * 0.1, baseY + 6.6, 0, w * 0.68, d * 0.78, 2 + Math.floor(rnd() * 2), 3.1, pal, 'penthouse');
      } else if (kind < 0.68) {
        applyVolume(F, -w * 0.34, baseY, 0, w * 0.45, d, 3, 3.1, pal, 'pergola');
        applyVolume(F, w * 0.34, baseY, 0, w * 0.45, d * 0.9, 2, 3.1, pal, 'villa');
        addBox(F, 0, baseY + 4.4, 0, w * 0.32, 2.2, d * 0.45, pal.glass, mGlass);
      } else {
        applyVolume(F, 0, baseY, 0, w * 0.95, d * 0.95, 2, 3.2, pal, 'villa');
        applyVolume(F, w * 0.15, baseY + 6.4, -d * 0.1, w * 0.56, d * 0.62, 1, 3.2, pal, 'pergola');
      }
      _mergeMB(chunks.at(x, z), wb);
      wb = null;
      exclusions.push({ x, z, r: Math.max(w, d) * 0.85 });
    }
  }

  // Three base tree meshes (cypress / stone pine / shrub) reused by hundreds of GPU instances.
  // Base vertex colours are white for tinted parts (aMat.z = 1 selects the per-instance tint); trunks use baked bark.
  // Baked canopy lighting: r = canopy AO (deeper parts darker), g = sky visibility.
  function treeBaseMeshes() {
    const W = [1, 1, 1], bark = col('#4a3524');
    const mBark = [0.9, 0, 0, 0], mLeaf = [0.88, 0, 1, 0.55], mLeafHi = [0.88, 0, 1, 0.62];
    const cyp = new MeshBuilder();
    cyp.setBake(0.72, 0.62);
    cyp.addCylinder([0, 0, 0], [0, 0.20, 0], 0.20, 0.12, 6, bark, mBark, { caps: false });
    cyp.setBake(0.70, 0.68);
    cyp.addSphere([0, 0.54, 0], [1, 0.54, 1], 8, 5, W, mLeaf);
    cyp.setBake(0.94, 0.95);
    cyp.addSphere([0, 0.84, 0], [0.62, 0.32, 0.62], 7, 4, [1.12, 1.12, 1.12], mLeafHi);
    const pine = new MeshBuilder();
    pine.setBake(0.80, 0.70);
    pine.addCylinder([0, 0, 0], [0, 0.82, 0], 0.045, 0.03, 5, bark, mBark, { caps: false });
    pine.setBake(0.74, 0.76);
    pine.addSphere([0, 0.88, 0], [1, 0.17, 0.90], 9, 4, W, mLeaf);
    pine.setBake(0.88, 0.92);
    pine.addSphere([0.42, 0.82, -0.16], [0.64, 0.12, 0.58], 7, 4, [0.86, 0.86, 0.86], mLeaf);
    const bush = new MeshBuilder();
    bush.setBake(0.68, 0.62);
    bush.addSphere([0, 0.5, 0], [1, 0.52, 0.9], 7, 4, W, [0.9, 0, 1, 0.4]);
    return { cyp, pine, bush };
  }

  // Trees within TREE_LOD_DIST of the circuit stay full GPU instances; the rest become billboard
  // impostors. Near trees are streamed per frame so each instance is frustum-culled individually.
  const TREE_LOD_DIST = 175;
  function addTrees(inst, tr, exclusions) {
    const rnd = rng32(90210);
    const cCyp = [col('#2c4121'), col('#3a5029'), col('#25351c')], cPine = [col('#4a5c2c'), col('#5a6a33'), col('#3f5126')];
    let placed = 0, far = 0;
    for (let n = 0; n < 2600 && placed < 330; n++) {
      const x = -1050 + rnd() * 2000, z = -700 + rnd() * 1750;
      if (landField(x, z) < 62) continue;
      const ti = trackInfo(tr, x, z);
      if (ti.dist < 27) continue;
      let blocked = false;
      for (const e of exclusions) if ((x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r) { blocked = true; break; }
      if (blocked) continue;
      const h = rawHeight(x, z, ti.dist);
      if (h < 0.35 || h > 48) continue;
      const kind = rnd(), s = 0.82 + rnd() * 0.55, yaw = rnd() * TAU, ph = rnd();
      const c = (kind < 0.86 ? (kind < 0.46 ? cCyp : cPine) : cPine)[Math.floor(rnd() * 3)];
      const near = ti.dist < TREE_LOD_DIST && ((inst.cypress.length + inst.pine.length) / 12) < 236;
      if (kind < 0.46) {
        const H = (7 + rnd() * 5) * s, sx = 0.95 * s, sway = 0.75 + rnd() * 0.5;
        if (near) inst.cypress.push(x, h, z, yaw, sx, H, sx, ph, c[0], c[1], c[2], sway);
        else { inst.far.push(x, h, z, 0, sx, H, 0, ph, c[0], c[1], c[2], 0); far++; }
      } else if (kind < 0.86) {
        const H = (5.5 + rnd() * 3.5) * s, sr = (3.0 + rnd() * 1.5) * s, sy = H + 1.7 * s, sway = 0.45 + rnd() * 0.35;
        if (near) inst.pine.push(x, h, z, yaw, sr, sy, sr * 0.94, ph, c[0], c[1], c[2], sway);
        else { inst.far.push(x, h, z, 0, sr, sy, 1, ph, c[0], c[1], c[2], 0); far++; }
      } else {
        const sx = 2.1 * s, sy = 2.0 * s, sz = 1.9 * s, sway = 0.10 + rnd() * 0.10;
        if (near) inst.bush.push(x, h, z, yaw, sx, sy, sz, ph, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, sway);
        else { inst.far.push(x, h, z, 0, sx, sy, 2, ph, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, 0); far++; }
      }
      placed++;
    }
    return { placed, far };
  }

  // ---------------------------------------------------------------- terrain / ocean / mountains
  // Terrain is split into 6x6 chunks with globally smooth normals (no seams) so off-screen
  // sections are frustum-culled; horizon AO / sky visibility are baked per vertex.
  function buildTerrain(tr) {
    const X0 = -1500, X1 = 1500, Z0 = -1150, Z1 = 1750, G = 150, NC = 6, PER = G / NC, row = G + 1;
    const H = new Float32Array(row * row), X = new Float32Array(row), Z = new Float32Array(row);
    for (let j = 0; j <= G; j++) X[j] = lerp(X0, X1, j / G);
    for (let i = 0; i <= G; i++) Z[i] = lerp(Z0, Z1, i / G);
    for (let i = 0; i <= G; i++) for (let j = 0; j <= G; j++) {
      const ti = trackInfo(tr, X[j], Z[i]);
      H[i * row + j] = rawHeight(X[j], Z[i], ti.dist);
    }
    const NRM = new Float32Array(row * row * 3), dx = (X1 - X0) / G, dz = (Z1 - Z0) / G;
    for (let i = 0; i <= G; i++) for (let j = 0; j <= G; j++) {
      const j0 = Math.max(0, j - 1), j1 = Math.min(G, j + 1), i0 = Math.max(0, i - 1), i1 = Math.min(G, i + 1);
      const dhx = (H[i * row + j1] - H[i * row + j0]) / ((j1 - j0) * dx);
      const dhz = (H[i1 * row + j] - H[i0 * row + j]) / ((i1 - i0) * dz);
      const l = Math.hypot(dhx, 1, dhz), o = (i * row + j) * 3;
      NRM[o] = -dhx / l; NRM[o + 1] = 1 / l; NRM[o + 2] = -dhz / l;
    }
    const sampleH = (x, z) => {
      const fx = clamp((x - X0) / (X1 - X0) * G, 0, G), fz = clamp((z - Z0) / (Z1 - Z0) * G, 0, G);
      const j = Math.min(G - 1, Math.floor(fx)), i = Math.min(G - 1, Math.floor(fz));
      const tx = fx - j, tz = fz - i, a = i * row + j;
      return lerp(lerp(H[a], H[a + 1], tx), lerp(H[a + row], H[a + row + 1], tx), tz);
    };
    const parts = [];
    for (let ci = 0; ci < NC; ci++) for (let cj = 0; cj < NC; cj++) {
      const i0 = ci * PER, i1 = i0 + PER, j0 = cj * PER, j1 = j0 + PER, mb = new MeshBuilder(), w = PER + 1;
      let yMin = Infinity, yMax = -Infinity;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = i * row + j, x = X[j], y = H[k], z = Z[i], n = k * 3;
        if (y < yMin) yMin = y; if (y > yMax) yMax = y;
        mb._v([x, y, z], [NRM[n], NRM[n + 1], NRM[n + 2]], (j - j0) / PER, (i - i0) / PER,
          terrainColor(x, z, y, landField(x, z)), [0.95, 0, 0, 0]);
      }
      for (let i = 0; i < PER; i++) for (let j = 0; j < PER; j++) {
        const a = i * w + j, b = a + 1, d = a + w, e = d + 1;
        mb.idx.push(a, d, b, b, d, e);
      }
      parts.push({ mb, bounds: { min: [X[j0], yMin - 0.5, Z[i0]], max: [X[j1], yMax + 0.5, Z[i1]] } });
    }
    return { parts, sampleH };
  }

  function buildMountains() {
    const mb = new MeshBuilder(), CX = -25, CZ = 320, SEG = 220, RINGS = 7;
    const h = (x, z) => {
      const dx = x - CX, dz = z - CZ, r = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
      const t = clamp((r - 1430) / (2760 - 1430), 0, 1);
      const env = Math.pow(Math.sin(Math.PI * t), 0.8);
      const open = smoothstep(0.22, 0.92, Math.cos(a - 1.08));
      const ridge = 0.58 + 0.24 * Math.sin(a * 3 + 0.4) + 0.16 * Math.sin(a * 7 + 1.3 + r * 0.0012) + 0.10 * Math.sin(a * 13 + 2.2);
      const peak = (1 - 0.86 * open) * (150 + 300 * clamp(ridge, 0, 1.35));
      return -8 + env * peak + 30 * t;
    };
    const cLow = col('#4c5a3c'), cMid = col('#6e6a5c'), cHi = col('#96908a'), cTop = col('#b9b4ad');
    const G = [];
    for (let i = 0; i <= RINGS; i++) {
      const row = [];
      for (let a = 0; a <= SEG; a++) {
        const ang = a / SEG * TAU, r = lerp(1430, 2760, i / RINGS);
        row.push([CX + Math.cos(ang) * r, h(CX + Math.cos(ang) * r, CZ + Math.sin(ang) * r), CZ + Math.sin(ang) * r]);
      }
      G.push(row);
    }
    addSmoothGrid(mb, G, {
      upNormal: true, mat: [0.95, 0, 0, 0],
      colorFn: (i, j, p) => {
        const k = clamp((p[1] + 8) / 430, 0, 1), n = 0.5 + 0.5 * Math.sin(p[0] * 0.011 + p[2] * 0.007);
        let c = V3.mix(cLow, cMid, smoothstep(0.08, 0.42, k));
        c = V3.mix(c, cHi, smoothstep(0.45, 0.8, k) * 0.85);
        c = V3.mix(c, cTop, smoothstep(0.78, 0.98, k) * 0.7 * n);
        return c;
      }
    });
    return mb;
  }

  function buildWorld(gl, tr) {
    const t0 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
    const rects = P.atlasRects();
    const chunks = makeChunks();
    const roadB = new MeshBuilder(), runB = new MeshBuilder();
    const exclusions = [], occ = [];
    // per-instance float streams (pos.xyz, yaw, scale.xyz, phase, tint.rgb, wind)
    const inst = { cypress: [], pine: [], bush: [], far: [], crowd: [], tyres: [] };
    const wbAt = (x, z) => chunks.at(x, z);
    buildRoad(roadB, tr); buildRunoff(runB, tr);
    buildKerbs(wbAt, tr); buildBarriers(wbAt, tr);
    { const g = new MeshBuilder(); buildGridMarks(g, tr); _mergeMB(chunks.at(tr.grid[0].x, tr.grid[0].z), g); }
    addPit(tr, rects, exclusions, chunks, occ);
    addStand(tr, rects, chunks, 50, 127, 1, tr.wallOffset + 6.2, 8, exclusions, inst, occ);
    addStand(tr, rects, chunks, 332, 54, -1, tr.wallOffset + 7.0, 6, exclusions, inst, occ);
    addStand(tr, rects, chunks, 1112, 58, -1, tr.wallOffset + 7.0, 6, exclusions, inst, occ);
    const pods = addGantry(tr, rects, chunks);
    addBoards(tr, rects, chunks);
    const corners = findCorners(tr, 6);
    addTyres(inst, tr, corners);
    addPoles(tr, corners, chunks);
    addBoats(chunks);
    addClothProps(tr, chunks);
    buildRivieraBuildings(tr, exclusions, chunks, occ);
    const treeInfo = addTrees(inst, tr, exclusions);
    const treeCount = treeInfo.placed;
    const terrain = buildTerrain(tr);
    const mtn = buildMountains();
    const oceanB = new MeshBuilder();
    oceanB.addQuad([-5200, SEA_Y, -4900], [5200, SEA_Y, -4900], [5200, SEA_Y, 5500], [-5200, SEA_Y, 5500], [1, 1, 1], [0, 0, 0, 0], { normal: [0, 1, 0], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] });

    // one-time static light bake (voxel occupancy -> per-vertex AO + sky visibility)
    const occCells = bakeStatic(chunks, terrain);

    // upload world chunks + terrain chunks with tight AABBs for CPU frustum culling
    const chunkList = [];
    for (const mb of chunks.map.values()) {
      if (!mb.idx.length) continue;
      const mesh = mb.build(gl);
      chunkList.push({ mesh, min: mesh.bounds.min, max: mesh.bounds.max, key: mb._key });
    }
    const terrainList = terrain.parts.map(pt => ({ mesh: pt.mb.build(gl), min: pt.bounds.min, max: pt.bounds.max }));

    // ---- instanced groups (procedural instancing: one VAO + one draw call per group) ----
    const TB = treeBaseMeshes();
    const crowdUnit = new MeshBuilder();
    crowdUnit.addBox([0, 0.5, 0], [0.32, 1, 0.46], [1, 1, 1], [0.9, 0, 1, 0]);
    const tyreUnit = new MeshBuilder();
    tyreUnit.addCylinder([0, 0, 0], [0, 0.25, 0], 0.335, 0.335, 10, [1, 1, 1], [0.95, 0, 1, 0], { midBulge: 1.04, caps: false });
    const instanced = [];
    const rndShuffle = rng32(77123);
    const mk = (name, kind, mb, data, opts) => {
      if (!data || !data.length) return;
      const mesh = global.GL.buildInstanced(gl, mb, data);
      const g = { name, kind, mesh, instances: mesh.instances, bounds: (opts && opts.bounds) || null };
      if (opts && opts.dynamicTree) {
        g.dynamicTree = true;
        g.data = new Float32Array(data);
        g.count = (data.length / 12) | 0;
        g.mesh.instances = 0; // refilled per pass after per-instance frustum culling
        // shuffled order lets the renderer thin trees uniformly on low-end perf levels
        const order = new Uint16Array(g.count);
        for (let i = 0; i < g.count; i++) order[i] = i;
        for (let i = g.count - 1; i > 0; i--) { const j = Math.floor(rndShuffle() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
        g.order = order;
        g.live = 0;
      }
      instanced.push(g);
    };
    const dataBounds = (data, pad) => {
      let minx = Infinity, miny = Infinity, minz = Infinity, maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
      for (let i = 0; i < data.length; i += 12) {
        const x = data[i], y = data[i + 1], z = data[i + 2];
        const r = pad + Math.max(0.4, Math.max(data[i + 4], data[i + 6]) * 0.7), h = Math.max(0.6, data[i + 5] * 1.25);
        if (x - r < minx) minx = x - r; if (x + r > maxx) maxx = x + r;
        if (y < miny) miny = y; if (y + h > maxy) maxy = y + h;
        if (z - r < minz) minz = z - r; if (z + r > maxz) maxz = z + r;
      }
      return { min: [minx, miny, minz], max: [maxx, maxy, maxz] };
    };
    mk('cypress', 'tree', TB.cyp, inst.cypress, { dynamicTree: true });
    mk('pine', 'tree', TB.pine, inst.pine, { dynamicTree: true });
    mk('bush', 'shrub', TB.bush, inst.bush, { dynamicTree: true });
    inst.crowd.forEach((c, i) => {
      mk('crowdBodies' + i, 'crowd', crowdUnit, c.bodies, { bounds: dataBounds(c.bodies, 0.5) });
      mk('crowdHeads' + i, 'crowd', crowdUnit, c.heads, { bounds: dataBounds(c.heads, 0.5) });
    });
    inst.tyres.forEach((c, i) => mk('tyres' + i, 'tyre', tyreUnit, c.data, { bounds: dataBounds(c.data, 0.5) }));
    let instTris = 0, instCount = 0;
    for (const g of instanced) { instTris += g.mesh.baseTris * g.instances; instCount += g.instances; }
    let worldTris = 0; for (const c of chunkList) worldTris += c.mesh.triCount;
    let terrainTris = 0; for (const c of terrainList) terrainTris += c.mesh.triCount;
    const t1 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();

    return {
      rects, pods, corners, treeCount, impostorCount: treeInfo.far, instanced, occluders: occ,
      chunks: chunkList, terrainChunks: terrainList,
      impostors: new Float32Array(inst.far),
      road: roadB.build(gl), runoff: runB.build(gl), mountains: mtn.build(gl), ocean: oceanB.build(gl),
      terrainHeight: (x, z) => rawHeight(x, z, trackInfo(tr, x, z).dist),
      stats: {
        worldTris, roadTris: roadB.idx.length / 3, terrainTris, instTris, instCount,
        chunkCount: chunkList.length, terrainChunks: terrainList.length,
        impostors: treeInfo.far, occCells, bakeMs: Math.round(t1 - t0)
      }
    };
  }

  P.buildWorld = buildWorld;
  P.landField = landField;
  P.rawHeight = rawHeight;
  P.findCorners = findCorners;
})(window);
