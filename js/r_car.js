/* APEX GT — procedural unique car meshes (local axes: +X right, +Y up, +Z back / nose at -Z) */
(function (global) {
  'use strict';
  const { MeshBuilder } = global.GL;
  const { TAU, addLoft, addAnnulus } = global.RProps;

  // 4 unique car profiles with distinct silhouettes, aero packages, lighting & wheels
  const CAR_PROFILES = {
    0: { name: 'APEX GT-R',     tag: 'TWIN-TURBO V8 · 690 BHP · ACTIVE AERO' },
    1: { name: 'VORTEX RS',     tag: '9000 RPM V10 · 640 BHP · ULTRA-LIGHT' },
    2: { name: 'TITAN V8',      tag: 'SUPERCHARGED V8 · 780 BHP · DRIFT TORQUE' },
    3: { name: 'HYPERION E-GT', tag: 'TRI-MOTOR AWD · 860 BHP · REGEN BOOST' }
  };

  function carRing(z, w, y0, y1, tuck) {
    const ys = y0 + (y1 - y0) * 0.56;
    // More detailed profile with 8 control points for smoother, more distinctive silhouettes
    const R = [
      [0, y0],
      [w * tuck * 0.50, y0],          // front tuck
      [w * tuck * 0.75, y0 + 0.03],  // front curve
      [w * (0.65 + 0.30 * tuck), y0 + (ys - y0) * 0.50],  // mid-front
      [w * (0.82 + 0.18 * tuck), ys], // shoulder
      [w * 0.75, ys + (y1 - ys) * 0.55],  // rear arch
      [w * 0.50, y1],               // rear edge
      [0, y1]                       // center rear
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
    const pid = CAR_PROFILES[profileId] ? profileId : 0;
    const profile = CAR_PROFILES[pid];
    const B = {}; for (const id of [0, 1, 2, 3, 4, 5, 6, 7, 8]) B[id] = new MeshBuilder();
    const M = [0.4, 0.1, 0, 0], W = [1, 1, 1];
    const box = (id, c, s, o) => B[id].addBox(c, s, W, M, o || {});

    let bodySecs, canSecs, roofSecs;
    if (pid === 1) {
      // VORTEX RS: sleek longer track coupe with flared rear arches, enhanced aero
      bodySecs = [
        [-2.40, 0.25, 0.28, 0.42, 0.95], [-2.28, 0.52, 0.22, 0.48, 0.90], [-2.10, 0.68, 0.18, 0.55, 0.87],
        [-1.80, 0.82, 0.14, 0.62, 0.83], [-1.45, 0.92, 0.12, 0.70, 0.80], [-1.10, 0.94, 0.12, 0.76, 0.81],
        [-0.70, 0.93, 0.12, 0.78, 0.83], [-0.25, 0.93, 0.12, 0.80, 0.84], [0.20, 0.95, 0.12, 0.82, 0.85],
        [0.72, 0.99, 0.12, 0.86, 0.81], [1.22, 1.01, 0.12, 0.89, 0.78], [1.70, 0.98, 0.14, 0.88, 0.82],
        [2.10, 0.94, 0.20, 0.85, 0.87], [2.30, 0.88, 0.28, 0.80, 0.90]
      ];
      canSecs = [
        [-1.05, 0.50, 0.770, 0.785], [-0.75, 0.62, 0.760, 0.95], [-0.38, 0.60, 0.755, 1.15],
        [0.10, 0.56, 0.760, 1.18], [0.60, 0.52, 0.765, 1.08], [1.18, 0.46, 0.790, 0.94],
        [1.62, 0.32, 0.820, 0.88]
      ];
      roofSecs = [[-0.45, 0.40, 1.08, 1.12], [-0.12, 0.48, 1.10, 1.18], [0.38, 0.45, 1.09, 1.18], [0.72, 0.36, 1.05, 1.10]];
      // Enhanced aero: swan-neck wing, canards, quad exhausts (defined in bodySecs above)
    } else if (pid === 2) {
      // TITAN V8: wide muscular front-engine GT with tall squared fenders & fastback, enhanced stance
      bodySecs = [
        [-2.34, 0.78, 0.24, 0.58, 0.95], [-2.18, 0.92, 0.18, 0.66, 0.92], [-1.88, 1.00, 0.15, 0.74, 0.88],
        [-1.52, 1.04, 0.13, 0.80, 0.85], [-1.10, 1.02, 0.13, 0.82, 0.84], [-0.58, 1.01, 0.13, 0.84, 0.85],
        [0.00, 1.01, 0.13, 0.85, 0.86], [0.56, 1.05, 0.13, 0.88, 0.83], [1.10, 1.08, 0.13, 0.92, 0.80],
        [1.62, 1.04, 0.15, 0.94, 0.82], [2.10, 1.00, 0.20, 0.88, 0.86], [2.28, 0.95, 0.25, 0.82, 0.91]
      ];
      canSecs = [
        [-0.92, 0.62, 0.805, 0.83], [-0.62, 0.72, 0.795, 1.02], [-0.25, 0.70, 0.795, 1.25],
        [0.28, 0.66, 0.805, 1.28], [0.88, 0.60, 0.820, 1.15], [1.40, 0.52, 0.850, 0.98],
        [1.72, 0.40, 0.890, 0.93]
      ];
      roofSecs = [[-0.32, 0.46, 1.18, 1.22], [0.02, 0.54, 1.20, 1.28], [0.50, 0.51, 1.19, 1.24], [0.84, 0.40, 1.14, 1.16]];
      // Enhanced: wide fender flares, supercharger hood, muscle ducktail, quad exhaust already in bodySecs
    } else if (pid === 3) {
      // HYPERION E-GT: low-drag longtail futuristic electric hypercar, enhanced aerodynamic profile
      bodySecs = [
        [-2.44, 0.30, 0.24, 0.39, 0.96], [-2.30, 0.58, 0.15, 0.45, 0.90], [-2.04, 0.78, 0.10, 0.50, 0.86],
        [-1.62, 0.89, 0.10, 0.57, 0.82], [-1.20, 0.92, 0.10, 0.63, 0.80], [-0.65, 0.92, 0.10, 0.68, 0.82],
        [-0.10, 0.92, 0.10, 0.70, 0.84], [0.48, 0.98, 0.10, 0.74, 0.83], [1.13, 0.98, 0.10, 0.78, 0.80],
        [1.66, 0.94, 0.12, 0.80, 0.81], [2.10, 0.88, 0.16, 0.73, 0.86], [2.38, 0.78, 0.20, 0.65, 0.90]
      ];
      canSecs = [
        [-1.22, 0.48, 0.68, 0.70], [-0.92, 0.60, 0.675, 0.87], [-0.50, 0.58, 0.670, 1.05],
        [0.06, 0.54, 0.670, 1.12], [0.62, 0.48, 0.685, 0.98], [1.24, 0.30, 0.730, 0.82],
        [1.62, 0.18, 0.765, 0.78]
      ];
      roofSecs = [[-0.54, 0.33, 1.03, 1.06], [-0.18, 0.41, 1.05, 1.13], [0.28, 0.38, 1.04, 1.12], [0.62, 0.28, 0.99, 1.00]];
      // Enhanced: vertical LMP shark-fin, split active aero, cyan trims already defined
    } else {
      // APEX GT-R (0): original mid-engine supercar
      bodySecs = [
        [-2.30, 0.30, 0.26, 0.40, 0.92], [-2.24, 0.56, 0.21, 0.44, 0.90], [-2.12, 0.76, 0.16, 0.50, 0.88],
        [-1.92, 0.88, 0.13, 0.585, 0.86], [-1.72, 0.935, 0.12, 0.655, 0.82], [-1.50, 0.965, 0.12, 0.735, 0.80],
        [-1.26, 0.955, 0.12, 0.79, 0.80], [-0.98, 0.93, 0.12, 0.815, 0.82], [-0.65, 0.92, 0.12, 0.80, 0.84],
        [-0.25, 0.925, 0.12, 0.775, 0.85], [0.20, 0.94, 0.12, 0.775, 0.84], [0.62, 0.965, 0.12, 0.81, 0.82],
        [0.98, 0.985, 0.12, 0.86, 0.80], [1.22, 0.99, 0.12, 0.875, 0.79], [1.50, 0.975, 0.13, 0.875, 0.82],
        [1.80, 0.94, 0.17, 0.865, 0.86], [2.02, 0.92, 0.22, 0.845, 0.90], [2.14, 0.89, 0.25, 0.80, 0.92],
        [2.19, 0.84, 0.28, 0.755, 0.93]
      ];
      canSecs = [
        [-1.06, 0.56, 0.800, 0.812], [-0.86, 0.67, 0.795, 0.905], [-0.56, 0.645, 0.790, 1.045],
        [-0.24, 0.63, 0.790, 1.180], [0.14, 0.59, 0.790, 1.140], [0.58, 0.57, 0.800, 1.100],
        [0.94, 0.48, 0.810, 0.990], [1.26, 0.38, 0.825, 0.880], [1.44, 0.30, 0.840, 0.860]
      ];
      roofSecs = [[-0.38, 0.38, 1.110, 1.138], [-0.14, 0.46, 1.130, 1.194], [0.26, 0.45, 1.128, 1.192], [0.54, 0.37, 1.105, 1.158]];
    }

    addLoft(B[0], bodySecs.map(s => carRing(s[0], s[1], s[2], s[3], s[4])), { caps: true, color: W });
    addLoft(B[1], canSecs.map(s => canopyRing(s[0], s[1], s[2], s[3])), { caps: true, color: W });
    addLoft(B[0], roofSecs.map(s => canopyRing(s[0], s[1], s[2], s[3])), { caps: true, color: W });

    // ---- profile-specific roof/hood/aero features ----
    box(8, [0, 0.095, -0.05], [1.52, 0.04, 3.95]);
    box(2, [0, 0.10, -2.14], [1.80, 0.035, 0.32]);
    box(2, [0, 0.085, -2.30], [1.38, 0.028, 0.09]);
    box(2, [0.87, 0.16, -2.12], [0.03, 0.12, 0.28], { ry: 0.12 });
    box(2, [-0.87, 0.16, -2.12], [0.03, 0.12, 0.28], { ry: -0.12 });

    for (const sx of [-1, 1]) {
      box(2, [sx * 0.84, 0.105, 0.05], [0.15, 0.045, 1.86]);
      box(8, [sx * 0.84, 0.735, -0.80], [0.14, 0.03, 0.05]);
      box(0, [sx * 0.965, 0.755, -0.80], [0.125, 0.075, 0.10], { ry: -sx * 0.18 });
    }

    if (pid === 0) {
      // GT-R: roof scoop + GT wing + engine louvers + dual center exhausts
      box(2, [0, 1.205, 0.40], [0.17, 0.085, 0.64], { rx: 0.07 });
      box(8, [0, 1.215, 0.095], [0.125, 0.052, 0.035], { rx: 0.07 });
      for (const sx of [-1, 1]) {
        box(2, [sx * 0.70, 0.69, -1.19], [0.16, 0.03, 0.26], { ry: sx * 0.28 });
        box(2, [sx * 0.912, 0.56, 0.66], [0.06, 0.15, 0.36], { ry: -sx * 0.05 });
        box(2, [sx * 0.42, 0.965, 2.06], [0.05, 0.25, 0.20], { rz: sx * 0.20 });
        box(2, [sx * 0.88, 1.045, 2.04], [0.032, 0.22, 0.44], { rx: -0.10 });
        box(8, [sx * 0.24, 0.40, 2.165], [0.16, 0.15, 0.07]);
        B[4].addCylinder([sx * 0.24, 0.40, 2.16], [sx * 0.24, 0.40, 2.285], 0.06, 0.066, 14, W, M, { caps: true });
      }
      box(2, [0, 1.075, 2.03], [1.75, 0.036, 0.30], { rx: -0.16 });
      for (let i = 0; i < 6; i++) box(2, [0, 0.884, 1.08 + i * 0.12], [0.62, 0.026, 0.072], { rx: -0.5 });
    } else if (pid === 1) {
      // VORTEX RS: swan-neck rear wing + front dive canards + quad outboard exhausts
      for (const sx of [-1, 1]) {
        box(2, [sx * 0.90, 0.34, -2.06], [0.16, 0.026, 0.22], { rz: sx * 0.22, ry: -sx * 0.25 });
        box(2, [sx * 0.34, 1.02, 2.08], [0.04, 0.26, 0.24], { rx: 0.18 });
        box(2, [sx * 0.90, 1.09, 2.14], [0.03, 0.24, 0.46], { rx: -0.08 });
        for (const ox of [0.54, 0.68]) B[4].addCylinder([sx * ox, 0.36, 2.14], [sx * ox, 0.36, 2.27], 0.052, 0.056, 12, W, M, { caps: true });
      }
      box(2, [0, 1.13, 2.15], [1.80, 0.034, 0.32], { rx: -0.18 });
      box(7, [0, 0.87, 2.16], [1.46, 0.045, 0.12], { rx: 0.22 }); // accent ducktail trim
    } else if (pid === 2) {
      // TITAN V8: exposed supercharger hood blower + rear window louvers + wide muscle ducktail + quad exhaust
      box(0, [0, 0.82, -1.48], [0.66, 0.11, 0.78]); // power bulge
      box(4, [0, 0.90, -1.44], [0.34, 0.12, 0.46]); // supercharger plenum
      box(2, [0, 0.91, -1.68], [0.32, 0.09, 0.06]); // intake butterflies
      for (let i = 0; i < 5; i++) box(8, [0, 0.96 + i * 0.036, 1.48 - i * 0.15], [0.92, 0.024, 0.11], { rx: -0.35 });
      box(7, [0, 0.95, 2.12], [1.74, 0.12, 0.18], { rx: -0.45 }); // muscle ducktail spoiler
      for (const sx of [-1, 1]) {
        box(2, [sx * 0.92, 0.44, 0.35], [0.05, 0.18, 0.42]);
        for (const ox of [0.58, 0.73]) B[4].addCylinder([sx * ox, 0.34, 2.14], [sx * ox, 0.34, 2.28], 0.064, 0.068, 14, W, M, { caps: true });
      }
    } else {
      // HYPERION E-GT: vertical LMP shark-fin + split active aero wing + cyan aero trims (zero exhaust pipes)
      box(2, [0, 1.02, 1.38], [0.04, 0.32, 1.28]); // dorsal aero shark-fin
      box(7, [0, 1.19, 1.38], [0.048, 0.03, 1.26]);
      for (const sx of [-1, 1]) {
        box(2, [sx * 0.62, 0.90, 2.20], [0.04, 0.20, 0.26], { rz: sx * 0.16 });
        box(2, [sx * 0.88, 0.98, 2.22], [0.03, 0.20, 0.44], { rx: -0.06 });
        box(7, [sx * 0.86, 0.14, 0.05], [0.04, 0.03, 1.88]); // electric accent rocker
      }
      box(2, [0, 1.00, 2.22], [1.76, 0.03, 0.28], { rx: -0.14 });
    }

    // ---- rear fascia + diffuser ----
    box(2, [0, 0.52, pid === 3 ? 2.28 : 2.195], [1.40, 0.34, 0.05]);
    box(2, [0, 0.17, pid === 3 ? 2.14 : 2.05], [1.52, 0.035, 0.50], { rx: 0.30 });
    for (const fx of [-0.62, -0.31, 0, 0.31, 0.62]) box(2, [fx, 0.175, pid === 3 ? 2.16 : 2.08], [0.028, 0.19, 0.44], { rx: 0.30 });

    // ---- front grilles & lights (unique per car) ----
    box(8, [0, 0.262, pid === 3 ? -2.32 : -2.252], [0.56, 0.11, 0.07]);
    for (const sx of [-1, 1]) box(8, [sx * 0.50, 0.305, -2.13], [0.34, 0.15, 0.10], { ry: -sx * 0.45, rx: -0.2 });

    if (pid === 1) {
      for (const sx of [-1, 1]) {
        box(5, [sx * 0.64, 0.52, -2.02], [0.09, 0.028, 0.36], { ry: -sx * 0.48, rx: -0.32 });
        box(5, [sx * 0.72, 0.46, -1.94], [0.04, 0.10, 0.04]);
        box(6, [sx * 0.54, 0.70, 2.22], [0.42, 0.045, 0.04]);
      }
    } else if (pid === 2) {
      box(8, [0, 0.56, -2.25], [1.34, 0.14, 0.05]); // wide muscle grille
      for (const sx of [-1, 1]) {
        box(5, [sx * 0.58, 0.58, -2.22], [0.16, 0.06, 0.05]);
        box(6, [sx * 0.58, 0.68, 2.215], [0.36, 0.085, 0.04]);
      }
      box(6, [0, 0.68, 2.215], [1.46, 0.024, 0.04]);
    } else if (pid === 3) {
      box(5, [0, 0.44, -2.33], [1.38, 0.026, 0.05]); // full-width hypercar front lightblade
      box(6, [0, 0.66, 2.33], [1.44, 0.032, 0.04]);  // full-width tail blade
    } else {
      for (const sx of [-1, 1]) {
        box(5, [sx * 0.60, 0.515, -2.00], [0.145, 0.030, 0.40], { ry: -sx * 0.52, rx: -0.36 });
        box(5, [sx * 0.672, 0.458, -1.90], [0.04, 0.017, 0.24], { ry: -sx * 0.52, rx: -0.36 });
      }
      box(6, [0, 0.708, 2.212], [1.30, 0.036, 0.04]);
      for (const sx of [-1, 1]) box(6, [sx * 0.665, 0.655, 2.208], [0.036, 0.13, 0.04]);
    }

    const parts = [];
    for (const id in B) if (B[id].idx.length) parts.push({ mesh: B[id].build(gl), matId: +id, mb: B[id] });

    // ---- profile-specific wheels ----
    function buildWheel(hw) {
      const tyre = new MeshBuilder(), trim = new MeshBuilder(), metal = new MeshBuilder();
      tyre.addCylinder([-hw, 0, 0], [hw, 0, 0], 0.355, 0.355, 28, W, M, { midBulge: 1.05, caps: false });
      addAnnulus(tyre, hw * 0.94, 0.258, 0.352, 28, W, M, 1);
      addAnnulus(tyre, -hw * 0.94, 0.258, 0.352, 28, W, M, -1);
      trim.addCylinder([-hw * 0.52, 0, 0], [hw * 0.52, 0, 0], 0.258, 0.258, 24, W, M, {});
      for (let side = -1; side <= 1; side += 2) {
        addAnnulus(metal, side * hw * 0.62, 0.214, 0.262, 28, W, M, side);
        if (pid === 3) {
          // Hyperion E-GT: 10-blade turbine aero wheel with cyan accents
          for (let k = 0; k < 10; k++) {
            const a = k * TAU / 10;
            metal.addBox([side * hw * 0.72, 0.13 * Math.cos(a), 0.13 * Math.sin(a)], [hw * 0.14, 0.22, 0.055], W, M, { rx: a + 0.32 });
          }
          addAnnulus(trim, side * hw * 0.76, 0.09, 0.19, 24, W, M, side);
          // Cyan rim center accent
          metal.addCylinder([0, 0, 0], [0, 0, 0.1], 0.25, 0.25, 8, W, M, { rx: Math.PI / 4, color: [0.0, 0.8, 1.0, 1.0] });
        } else if (pid === 2) {
          // Titan V8: deep-dish 5-spoke star with machining lines
          for (let k = 0; k < 5; k++) {
            const a = k * TAU / 5;
            metal.addBox([side * hw * 0.64, 0.125 * Math.cos(a), 0.125 * Math.sin(a)], [hw * 0.18, 0.23, 0.072], W, M, { rx: a });
            // Machining grooves between spokes
            metal.addBox([side * hw * 0.60, 0, 0], [side * hw * 0.02, 0.25, 0.30], W, M, { rx: a });
          }
          // Center cap with turbine pattern
          metal.addCylinder([0, 0, 0], [0, 0, 0.15], 0.22, 0.22, 6, W, M, { rx: Math.PI / 5 });
        } else if (pid === 1) {
          // Vortex RS: 7-spoke forged track rim with flow-formed barrels
          for (let k = 0; k < 7; k++) {
            const a = k * TAU / 7;
            metal.addBox([side * hw * 0.70, 0.125 * Math.cos(a), 0.125 * Math.sin(a)], [hw * 0.18, 0.23, 0.038], W, M, { rx: a });
          }
          // Flow-formed barrel detail - extra Annulus
          addAnnulus(metal, side * hw * 0.58, 0.18, 0.22, 28, W, M, side);
        } else {
          // GT-R: Y-split 5-spoke with forged finish
          for (let k = 0; k < 5; k++) {
            const a = k * TAU / 5 + 0.2;
            metal.addBox([side * hw * 0.70, 0.112 * Math.cos(a), 0.112 * Math.sin(a)], [hw * 0.2, 0.215, 0.056], W, M, { rx: a });
            for (const off of [-0.20, 0.20]) {
              const a2 = a + off;
              metal.addBox([side * hw * 0.67, 0.176 * Math.cos(a2), 0.176 * Math.sin(a2)], [hw * 0.16, 0.105, 0.036], W, M, { rx: a2 });
            }
          }
          // Forged wheel center line
          metal.addCylinder([0, 0, 0], [0, 0, 0.12], 0.28, 0.28, 12, W, M, { rx: Math.PI / 5 });
        }
        metal.addCylinder([side * hw * 0.5, 0, 0], [side * hw * 0.86, 0, 0], 0.064, 0.056, 14, W, M, {});
      }
      return [{ mesh: tyre.build(gl), matId: 3, mb: tyre }, { mesh: trim.build(gl), matId: 8, mb: trim }, { mesh: metal.build(gl), matId: 4, mb: metal }];
    }

    return { parts, wheelF: buildWheel(0.135), wheelR: buildWheel(0.16), profile: profile.name, tag: profile.tag };
  }

  global.RCar = { buildCarMeshes, carRing, canopyRing, CAR_PROFILES };
})(window);
