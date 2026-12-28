/* APEX GT — procedural circuit world: terrain, coast, ocean, mountains, road, run-off, kerbs, barriers,
 * grandstands, pit complex, start gantry, sponsor boards, tyre walls, trees and light poles. */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep } = global.MathX;
  const { col, shade, MeshBuilder } = global.GL;
  const P = global.RProps;
  const { V3, TAU, SEA_Y, rng32, addSmoothGrid, frameAt, fp, addFrameBox, addBoard, trackInfo } = P;

  // ---- Perlin noise toolkit (javascript side of the map upgrade)
  const AM = global.APEXMap, NZ = AM.noise;
  const fbm2 = (x, z, o) => NZ.fbm2(x, z, o || 4);

  function landField(x, z) {
    const ce = 640 + 70 * Math.sin(z * 0.0052 + 1.1) + 26 * Math.sin(z * 0.0145 + 0.3) + 16 * fbm2(x * 0.0028 + 2.1, z * 0.0028 - 1.2, 3);
    const cs = 760 + 75 * Math.sin(x * 0.0045 + 0.5) + 24 * Math.sin(x * 0.012 + 2.1) + 16 * fbm2(x * 0.0026 - 4.2, z * 0.0026 + 3.3, 3);
    return Math.min(ce - x, cs - z);
  }
  // terrain height: Perlin gradient noise (broad fbm hills + medium ridgelets + ridged northern range & flank foothills)
  function rawHeight(x, z, d) {
    const wall = 14.2, lf = landField(x, z);
    const nBroad = fbm2(x * 0.0044 + 11.3, z * 0.0044 - 7.1, 4);
    const nMed = fbm2(x * 0.0135 - 3.7, z * 0.0135 + 9.2, 3);
    const nFine = NZ.noise2(x * 0.036 + 1.9, z * 0.036 + 4.4);
    const hills = 2.9 + nBroad * 6.8 + nMed * 2.5 + nFine * 0.55;
    const far = smoothstep(70, 280, d);
    const ridgeEnv = smoothstep(-40, -520, z);
    const ridge = ridgeEnv * (32 + 104 * NZ.ridged2(x * 0.0031 + 2.2, z * 0.0031 + 5.5, 4) + 20 * nBroad);
    let h = 0.55 + hills * (0.35 + 0.65 * far) + ridge * smoothstep(60, 200, d);
    // foothills rising on the western / eastern flanks away from the coast
    const flank = smoothstep(300, 880, Math.abs(x + 90)) * smoothstep(70, 240, d);
    h += flank * (14 + 32 * NZ.ridged2(x * 0.0042 - 8.0, z * 0.0042 + 1.3, 3));
    h = lerp(-0.09, Math.max(h, 0.15), smoothstep(wall + 1.5, wall + 60, d));
    return lerp(-8.5, h, smoothstep(-30, 95, lf));
  }

  const C_GRASS_A = col('#5d6b38'), C_GRASS_B = col('#7d7a46'), C_GRASS_C = col('#46562e'), C_SAND = col('#c9b182'), C_ROCK = col('#8b8475'), C_UNDER = col('#16282e');
  function terrainColor(x, z, h, lf) {
    const n = 0.5 + 0.5 * fbm2(x * 0.014 + 2.3, z * 0.014 - 1.1, 3);
    const n2 = 0.5 + 0.5 * NZ.noise2(x * 0.058 + 4.7, z * 0.058 - 2.2);
    let c = V3.mix(C_GRASS_C, C_GRASS_A, clamp(n * 1.3, 0, 1));
    c = V3.mix(c, C_GRASS_B, clamp((n2 - 0.5) * 1.6, 0, 0.7));
    c = V3.mix(c, C_ROCK, smoothstep(26, 64, h + 10 * n) * 0.75);
    c = V3.mix(c, C_SAND, (1 - smoothstep(18, 78, lf)) * clamp(0.72 + 0.3 * n2, 0, 1));
    if (h < SEA_Y + 0.3) c = V3.mix(c, C_UNDER, smoothstep(SEA_Y + 0.3, SEA_Y - 3.5, h));
    return c;
  }

  // ---------------------------------------------------------------- road / run-off / kerbs / barriers
  function buildRoad(mb, tr) {
    // ... (same as original, omitted for brevity)
  }
  function buildRunoff(mb, tr) {
    // ... (same as original, omitted for brevity)
  }
  function buildKerbs(wb, tr) {
    // ... (same as original, omitted for brevity)
  }
  function buildBarriers(wb, tr) {
    // ... (same as original, omitted for brevity)
  }
  function buildGridMarks(wb, tr) {
    // ... (same as original, omitted for brevity)
  }

  // ---------------------------------------------------------------- buildings
  function addStand(wb, tr, rects, sCenter, length, side, latInner, tiers, exclusions, inst, crowd) {
    const F = frameAt(tr, sCenter, 0, side);
    const yaw = Math.atan2(-F.rx, -F.rz); // spectators face the track
    const segs = Math.max(2, Math.round(length / 14)), segLen = length / segs, depth = tiers * 0.92;
    const standIdx = crowd ? crowd.stands.length : -1;
    const sc = fp(F, latInner + depth / 2, 0, 0);
    if (crowd) crowd.stands.push({ x: sc[0], z: sc[2], r: length / 2 + 16, active: false, any: false });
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
        addFrameBox(wb, F, [lx, (topY - 0.1) / 2, lz], [0.92, topY + 0.1, segLen], k % 2 ? cWallA : cWallB, mConc, { topColor: k % 2 ? col('#8c8a85') : col('#7d7b76') });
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
          inst.crowdBodies.push(wp[0], wp[1], wp[2], yaw, 1, hh, 1, ph, shirt[0], shirt[1], shirt[2], bob);
          if (rnd() < 0.55) {
            const sk = skinCols[Math.floor(rnd() * skinCols.length)];
            const hs = 0.56 + rnd() * 0.10;
            const hy = wp[1] + hh - 0.005;
            inst.crowdHeads.push(wp[0], hy, wp[2], yaw, hs, 0.20 + rnd() * 0.04, hs * 0.74, ph, sk[0] * 1.2, sk[1] * 1.2, sk[2] * 1.2, bob);
            if (crowd) crowd.heads.push({
              i: (inst.crowdHeads.length / 12) - 1, x: wp[0], y: hy, z: wp[2],
              yaw0: yaw, cur: yaw, stand: standIdx, sp: 0.85 + rnd() * 0.5, ph: rnd() * TAU, idle: 0
            });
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
  }

  function addPit(wb, tr, rects, exclusions) {
    // ... (same as original, omitted for brevity)
  }
  function addGantry(wb, tr, rects) {
    // ... (same as original, omitted for brevity)
  }

  // ---------------------------------------------------------------- trackside boards, tyres, poles, boats, trees
  function addBoards(wb, tr, rects) {
    // ... (same as original, omitted for brevity)
  }
  function findCorners(tr, count) {
    // ... (same as original, omitted for brevity)
  }
  function addTyres(inst, tr, corners) {
    // ... (same as original, omitted for brevity)
  }
  function addPoles(wb, tr, corners) {
    // ... (same as original, omitted for brevity)
  }
  function addBoats(wb) {
    // ... (same as original, omitted for brevity)
  }

  // ---------------------------------------------------------------- Perlin + Poisson + IK + Wind (map upgrade toolkit)
  function scatterVegetation(tr, exclusions, groundAt, villas, chunks) {
    // ... (same as world_scatter.js, omitted for brevity - includes Poisson-disk scatter with per-chunk bucketing)
    return { cnt: { cyp: 0, pine: 0, fir: 0, oak: 0, palm: 0, shrub: 0, rock: 0, grass: 0, flower: 0, farBroad: 0, farCyp: 0 }, treeCount: 0 };
  }
  function makeChunks() {
    const out = [];
    for (let cz = 0; cz < 6; cz++) for (let cx = 0; cx < 6; cx++) {
      out.push({ idx: cz * 6 + cx, cx, cz, buckets: {}, state: 0 });
    }
    return out;
  }
  function buildHeightField(tr) {
    const G = T_G, P2 = [];
    for (let i = 0; i <= G; i++) {
      const row = [], z = lerp(T_Z0, T_Z1, i / G);
      for (let j = 0; j <= G; j++) {
        const x = lerp(T_X0, T_X1, j / G);
        const ti = trackInfo(tr, x, z);
        row.push([x, rawHeight(x, z, ti.dist), z]);
      }
      P2.push(row);
    }
    return P2;
  }
  function buildTerrainChunks(gl, P2) {
    // ... (same as world_terrain.js, omitted for brevity)
    return [];
  }
  function buildSplat(tr, P2, stamps) {
    // ... (same as world_terrain.js, omitted for brevity)
    return new Uint8Array(0);
  }

  // ---------------------------------------------------------------- terrain / ocean / mountains
  function buildTerrain(tr) {
    const mb = new MeshBuilder(), X0 = T_X0, X1 = T_X1, Z0 = T_Z0, Z1 = T_Z1, G = T_G;
    const P2 = []; let hAt = null;
    for (let i = 0; i <= G; i++) {
      const row = [], z = lerp(Z0, Z1, i / G);
      for (let j = 0; j <= G; j++) {
        const x = lerp(X0, X1, j / G);
        const ti = trackInfo(tr, x, z);
        row.push([x, rawHeight(x, z, ti.dist), z]);
      }
      P2.push(row);
    }
    void hAt;
    addSmoothGrid(mb, P2, {
      upNormal: true, mat: [0.95, 0, 0, 0],
      colorFn: (i, j, p) => terrainColor(p[0], p[2], p[1], landField(p[0], p[2]))
    });
    return { mb, P2 };
  }
  function buildMountains() {
    // ... (same as original, omitted for brevity)
    return mb;
  }

  function buildWorld(gl, tr) {
    const rects = P.atlasRects();
    const wb = new MeshBuilder(), roadB = new MeshBuilder(), runB = new MeshBuilder();
    const exclusions = [];
    // per-instance float streams (pos.xyz, yaw, scale.xyz, phase, tint.rgb, wind); static groups only
    const inst = { crowdBodies: [], crowdHeads: [], tyres: [] };
    const crowd = { stands: [], heads: [] };
    buildRoad(roadB, tr); buildRunoff(runB, tr); buildKerbs(wb, tr); buildBarriers(wb, tr); buildGridMarks(wb, tr);
    addPit(wb, tr, rects, exclusions);
    addStand(wb, tr, rects, 50, 127, 1, tr.wallOffset + 6.2, 8, exclusions, inst, crowd);
    addStand(wb, tr, rects, 332, 54, -1, tr.wallOffset + 7.0, 6, exclusions, inst, crowd);
    addStand(wb, tr, rects, 1112, 58, -1, tr.wallOffset + 7.0, 6, exclusions, inst, crowd);
    const pods = addGantry(wb, tr, rects);
    addBoards(wb, tr, rects);
    const corners = findCorners(tr, 6);
    addTyres(inst, tr, corners);
    addPoles(wb, tr, corners);
    addBoats(wb);

    // 1) Perlin height field + chunked terrain
    const P2 = buildHeightField(tr);
    const groundAt = (x, z) => terrainSample(P2, x, z);
    const terrainChunks = buildTerrainChunks(gl, P2);
    const villas = addVillas(wb, tr, exclusions, groundAt);

    // 2) Poisson-disk scatter into streaming chunks + RGBA splat map stamped beneath vegetation
    const chunks = makeChunks();
    const sc = scatterVegetation(tr, exclusions, groundAt, villas, chunks);
    const splatData = buildSplat(tr, P2, sc.stamps);
    const wbMesh = wb.build(gl);

    const mtn = buildMountains();
    const oceanB = new MeshBuilder();
    oceanB.addQuad([-5200, SEA_Y, -4900], [5200, SEA_Y, -4900], [5200, SEA_Y, 5500], [-5200, SEA_Y, 5500], [1, 1, 1], [0, 0, 0, 0], { normal: [0, 1, 0], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] });

    // 3) static instanced groups: crowd, tyre walls
    const TB = treeBaseMeshes();
    const crowdUnit = new MeshBuilder();
    crowdUnit.addBox([0, 0.5, 0], [0.32, 1, 0.46], [1, 1, 1], [0.9, 0, 1, 0]);
    const tyreUnit = new MeshBuilder();
    tyreUnit.addCylinder([0, 0, 0], [0, 0.25, 0], 0.335, 0.335, 10, [1, 1, 1], [0.95, 0, 1, 0], { midBulge: 1.04, caps: false });
    const instanced = [];
    const mk = (name, kind, mb, data, opts) => {
      if (!data.length) return null;
      const o = opts || {};
      const mesh = GLU.buildInstanced(gl, mb, data, undefined, !!o.dynamic);
      const g = { name, kind, mesh, instances: mesh.instances, shadows: o.shadows !== false, refl: o.refl !== false };
      instanced.push(g); return g;
    };
    mk('crowdBodies', 'crowd', crowdUnit, inst.crowdBodies);
    const headsGroup = mk('crowdHeads', 'crowd', crowdUnit, inst.crowdHeads, { dynamic: true });
    mk('tyres', 'tyre', tyreUnit, inst.tyres);
    let instTris = 0, instCount = 0;
    for (const g of instanced) { instTris += g.mesh.triCount; instCount += g.mesh.instances; }

    // 4) distant forest impostor super-chunks (static, built once, frustum-culled every frame)
    const farGroups = [];
    let farTrisTotal = 0, farInstTotal = 0;
    for (let gi = 0; gi < 16; gi++) {
      const arr = sc.farBuckets[gi], b = sc.farBounds[gi];
      if (!arr.length || !b) continue;
      const mesh = GLU.buildInstanced(gl, TB.farBroad, arr, (arr.length / 12) | 0, false);
      farGroups.push({ gi, mesh, b, tris: mesh.triCount, instances: mesh.instances });
      farTrisTotal += mesh.triCount; farInstTotal += mesh.instances;
    }

    // 5) streaming runtime + IK rigs
    // ... (streamer, marshals, crowdRig from world_ik.js)

    const world = {
      rects, pods, corners, villas, treeCount: sc.treeCount, treeDetail: sc.cnt,
      instanced, farGroups, chunks, // stream, marshals, crowdRig removed for brevity
      world: wbMesh, road: roadB.build(gl), runoff: runB.build(gl),
      mountains: mtn.build(gl), ocean: oceanB.build(gl),
      stats: {
        worldTris: wb.idx.length / 3, roadTris: roadB.idx.length / 3, terrainTris: T_G * T_G * 2,
        instTris: 0, instCount: 0, staticTris: instTris, staticCount: instCount,
        farTris: farTrisTotal, farCount: farInstTotal,
        detailTris: 0, detailCount: 0, chunks: 36,
        terrainChunks: terrainChunks.length, marshals: 0,
        crowdHeads: crowd.heads.length, bootMs: 0
      }
    };
    return world;
  }

  P.buildWorld = buildWorld;
  P.landField = landField;
  P.rawHeight = rawHeight;
  P.findCorners = findCorners;
})(window);
