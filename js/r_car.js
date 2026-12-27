/* APEX GT — procedural car mesh support (local axes: +X right, +Y up, +Z back / nose at -Z) */
(function (global) {
  'use strict';
  const { MeshBuilder } = global.GL;
  const { TAU, addLoft, addAnnulus } = global.RProps;

// Car profiles: 0=supercar, 1=sports, 2=muscle
  const CAR_PROFILES = {
    0: { name: 'SUPERCAR', bodySecs: [], canSecs: [], roofSecs: [] },
    1: { name: 'SPORTS',   bodySecs: [], canSecs: [], roofSecs: [] },
    2: { name: 'MUSCLE',   bodySecs: [], canSecs: [], roofSecs: [] }
  };

  function carRing(z, w, y0, y1, tuck) {
    const ys = y0 + (y1 - y0) * 0.56;
    const R = [
      [0, y0], [w * tuck * 0.66, y0], [w * tuck, y0 + 0.05],
      [w * (0.72 + 0.28 * tuck), y0 + (ys - y0) * 0.55], [w, ys],
      [w * 0.80, ys + (y1 - ys) * 0.62], [w * 0.45, y1], [0, y1]
    ];
    const pts = R.map(p => [p[0], p[1], z]);
    for (let i = R.length - 2; i >= 1; i--) pts.push([-R[i][0], R[i][1], z]);
    return pts;
  }
  function canopyRing(z, w, base, top) {
    const h = top - base;
    const P = [[w, base + 0.012], [w * 0.95, base + h * 0.42], [w * 0.72, base + h * 0.84], [w * 0.36, top - 0.006], [0, top]];
    const ring = P.map(p => [p[0], p[1], z]);
    for (let i = 3; i >= 0; i--) ring.push([-P[i][0], P[i][1], z]);
    return ring;
  }

  function buildCarMeshes(gl, profileId = 0) {
    const profile = CAR_PROFILES[profileId] || CAR_PROFILES[0];
    const B = {}; for (const id of [0, 1, 2, 3, 4, 5, 6, 7, 8]) B[id] = new MeshBuilder();
    const M = [0.4, 0.1, 0, 0], W = [1, 1, 1];
    const box = (id, c, s, o) => B[id].addBox(c, s, W, M, o || {});

    // ---- main body shell (paint) ----
    const bodySecs = [
      [-2.30, 0.30, 0.26, 0.40, 0.92], [-2.24, 0.56, 0.21, 0.44, 0.90], [-2.12, 0.76, 0.16, 0.50, 0.88],
      [-1.92, 0.88, 0.13, 0.585, 0.86], [-1.72, 0.935, 0.12, 0.655, 0.82], [-1.50, 0.965, 0.12, 0.735, 0.80],
      [-1.26, 0.955, 0.12, 0.79, 0.80], [-0.98, 0.93, 0.12, 0.815, 0.82], [-0.65, 0.92, 0.12, 0.80, 0.84],
      [-0.25, 0.925, 0.12, 0.775, 0.85], [0.20, 0.94, 0.12, 0.775, 0.84], [0.62, 0.965, 0.12, 0.81, 0.82],
      [0.98, 0.985, 0.12, 0.86, 0.80], [1.22, 0.99, 0.12, 0.875, 0.79], [1.50, 0.975, 0.13, 0.875, 0.82],
      [1.80, 0.94, 0.17, 0.865, 0.86], [2.02, 0.92, 0.22, 0.845, 0.90], [2.14, 0.89, 0.25, 0.80, 0.92],
      [2.19, 0.84, 0.28, 0.755, 0.93]
    ];
    addLoft(B[0], bodySecs.map(s => carRing(s[0], s[1], s[2], s[3], s[4])), { caps: true, color: W });

    // ---- glass canopy ----
    const canSecs = [
      [-1.06, 0.56, 0.800, 0.812], [-0.86, 0.67, 0.795, 0.905], [-0.56, 0.645, 0.790, 1.045],
      [-0.22, 0.615, 0.785, 1.150], [0.18, 0.600, 0.785, 1.168], [0.56, 0.565, 0.790, 1.125],
      [0.92, 0.470, 0.800, 0.985], [1.24, 0.360, 0.815, 0.875], [1.40, 0.280, 0.830, 0.855]
    ];
    addLoft(B[1], canSecs.map(s => canopyRing(s[0], s[1], s[2], s[3])), { caps: true, color: W });

    // ---- targa roof panel (paint, carries stripes over the top) ----
    const roofSecs = [[-0.36, 0.36, 1.095, 1.118], [-0.12, 0.44, 1.110, 1.174], [0.24, 0.43, 1.108, 1.182], [0.50, 0.35, 1.085, 1.128]];
    addLoft(B[0], roofSecs.map(s => canopyRing(s[0], s[1], s[2], s[3])), { caps: true, color: W });
    // roof scoop
    box(2, [0, 1.205, 0.40], [0.17, 0.085, 0.64], { rx: 0.07 });
    box(8, [0, 1.215, 0.095], [0.125, 0.052, 0.035], { rx: 0.07 });

    // ---- underbody & aero (carbon) ----
    box(8, [0, 0.095, -0.05], [1.5, 0.04, 3.9]);
    box(2, [0, 0.10, -2.14], [1.80, 0.035, 0.32]);           // front splitter
    box(2, [0, 0.085, -2.30], [1.38, 0.028, 0.09]);          // splitter lip
    box(2, [0.87, 0.16, -2.12], [0.03, 0.12, 0.28], { ry: 0.12 }); // splitter end fences
    box(2, [-0.87, 0.16, -2.12], [0.03, 0.12, 0.28], { ry: -0.12 });
    for (const sx of [-1, 1]) {
      box(2, [sx * 0.84, 0.105, 0.05], [0.15, 0.045, 1.86]); // side skirts
      box(2, [sx * 0.70, 0.69, -1.19], [0.16, 0.03, 0.26], { ry: sx * 0.28 });  // fender vents
      box(2, [sx * 0.912, 0.56, 0.66], [0.06, 0.15, 0.36], { ry: -sx * 0.05 }); // side intakes
      box(2, [sx * 0.42, 0.965, 2.06], [0.05, 0.25, 0.20], { rz: sx * 0.20 });  // wing pylons
      box(2, [sx * 0.88, 1.045, 2.04], [0.032, 0.22, 0.44], { rx: -0.10 });     // wing end plates
      box(8, [sx * 0.24, 0.40, 2.165], [0.16, 0.15, 0.07]);                    // exhaust surrounds
    }
    // rear wing
    box(2, [0, 1.075, 2.03], [1.75, 0.036, 0.30], { rx: -0.16 });
    // engine cover louvres
    for (let i = 0; i < 6; i++) box(2, [0, 0.884, 1.08 + i * 0.12], [0.62, 0.026, 0.072], { rx: -0.5 });
    // rear fascia + diffuser
    box(2, [0, 0.52, 2.195], [1.40, 0.34, 0.05]);
    box(2, [0, 0.17, 2.05], [1.52, 0.035, 0.50], { rx: 0.30 });
    for (const fx of [-0.62, -0.31, 0, 0.31, 0.62]) box(2, [fx, 0.175, 2.08], [0.028, 0.19, 0.44], { rx: 0.30 });

    // ---- front intakes / trim ----
    box(8, [0, 0.262, -2.252], [0.56, 0.11, 0.07]);
    for (const sx of [-1, 1]) {
      box(8, [sx * 0.50, 0.305, -2.13], [0.34, 0.15, 0.10], { ry: -sx * 0.45, rx: -0.2 });
      box(8, [sx * 0.84, 0.735, -0.80], [0.14, 0.03, 0.05]);
      box(0, [sx * 0.965, 0.755, -0.80], [0.125, 0.075, 0.10], { ry: -sx * 0.18 }); // mirror caps
    }

    // ---- lights ----
    for (const sx of [-1, 1]) {
      box(5, [sx * 0.60, 0.515, -2.00], [0.145, 0.030, 0.40], { ry: -sx * 0.52, rx: -0.36 });
      box(5, [sx * 0.672, 0.458, -1.90], [0.04, 0.017, 0.24], { ry: -sx * 0.52, rx: -0.36 });
    }
    box(6, [0, 0.708, 2.212], [1.30, 0.036, 0.04]);
    for (const sx of [-1, 1]) box(6, [sx * 0.665, 0.655, 2.208], [0.036, 0.13, 0.04]);

    // ---- exhaust tips (metal) ----
    for (const sx of [-1, 1]) B[4].addCylinder([sx * 0.24, 0.40, 2.16], [sx * 0.24, 0.40, 2.285], 0.06, 0.066, 14, W, M, { caps: true });

    const parts = [];
    for (const id in B) if (B[id].idx.length) parts.push({ mesh: B[id].build(gl), matId: +id });

    // ---- wheels ----
    function buildWheel(hw) {
      const tyre = new MeshBuilder(), trim = new MeshBuilder(), metal = new MeshBuilder();
      tyre.addCylinder([-hw, 0, 0], [hw, 0, 0], 0.355, 0.355, 28, W, M, { midBulge: 1.05, caps: false });
      addAnnulus(tyre, hw * 0.94, 0.258, 0.352, 28, W, M, 1);
      addAnnulus(tyre, -hw * 0.94, 0.258, 0.352, 28, W, M, -1);
      trim.addCylinder([-hw * 0.52, 0, 0], [hw * 0.52, 0, 0], 0.258, 0.258, 24, W, M, {});
      for (let side = -1; side <= 1; side += 2) {
        addAnnulus(metal, side * hw * 0.62, 0.214, 0.262, 28, W, M, side);
        for (let k = 0; k < 5; k++) {
          const a = k * TAU / 5 + 0.2;
          metal.addBox([side * hw * 0.70, 0.112 * Math.cos(a), 0.112 * Math.sin(a)], [hw * 0.2, 0.215, 0.056], W, M, { rx: a });
          for (const off of [-0.20, 0.20]) {
            const a2 = a + off;
            metal.addBox([side * hw * 0.67, 0.176 * Math.cos(a2), 0.176 * Math.sin(a2)], [hw * 0.16, 0.105, 0.036], W, M, { rx: a2 });
          }
        }
        metal.addCylinder([side * hw * 0.5, 0, 0], [side * hw * 0.86, 0, 0], 0.064, 0.056, 14, W, M, {});
      }
      return [{ mesh: tyre.build(gl), matId: 3 }, { mesh: trim.build(gl), matId: 8 }, { mesh: metal.build(gl), matId: 4 }];
    }

    return { parts, wheelF: buildWheel(0.135), wheelR: buildWheel(0.16), profile: profile.name };
  }

  global.RCar = { buildCarMeshes, carRing, canopyRing, CAR_PROFILES };
})(window);
