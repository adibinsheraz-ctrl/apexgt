/* APEX GT — vehicle dynamics, tyre model, gearbox, AI driver
 * A planar bicycle model with load transfer, downforce, combined-slip friction ellipse,
 * Pacejka-style lateral tyre curves, automatic/manual gearbox and boost.
 */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, angleDiff, mod, V } = global.MathX;

  const G = 9.81;
  const CAR = {
    mass: 1380, wheelbase: 2.72, a: 1.50, b: 1.22, cgH: 0.40,
    trackWidth: 1.62, Izz: 2250, wheelR: 0.355,
    finalDrive: 3.65, efficiency: 0.88,
    ratios: [0, 3.20, 2.25, 1.68, 1.32, 1.08, 0.91, 0.79, 0.70], // 1..8
    reverseRatio: 3.1, idleRpm: 1050, maxRpm: 8400,
    muFront: 1.50, muRear: 1.60,
    kDrag: 0.51, kDown: 1.38,
    maxBrake: 22500, boostMul: 1.38,
    escPlayer: 8.0, escAI: 20.0, escDeadPlayer: 0.05
  };

  // Engine torque curve (Nm) — twin-turbo V8
  const TORQUE = [
    [700, 280], [1200, 430], [2000, 610], [3000, 760], [4200, 830],
    [5200, 845], [6200, 790], [7000, 720], [7800, 640], [8400, 545], [8800, 420]
  ];
  // slightly snappier mid-range for more responsive drifts
  const TORQUE_SHIFT = 20;
  function torqueAt(rpm) {
    if (rpm <= TORQUE[0][0]) return TORQUE[0][1];
    for (let i = 1; i < TORQUE.length; i++) {
      if (rpm <= TORQUE[i][0]) {
        const a = TORQUE[i - 1], b = TORQUE[i];
        const t = (rpm - a[0]) / (b[0] - a[0]);
        return lerp(a[1], b[1], t);
      }
    }
    return TORQUE[TORQUE.length - 1][1];
  }
  function tyreCurve(alpha) {
    // Pacejka Magic Formula (simplified): progressive build-up, defined peak grip, controllable slide
    const B = 6.8, C = 1.38, E = -0.35;
    const x = B * alpha;
    return Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
  }

  const CAR_SPECS = {
    0: { name: 'APEX GT-R',     mass: 1380, maxRpm: 8400, finalDrive: 3.65, muFront: 1.52, muRear: 1.60, kDrag: 0.50, kDown: 1.48, boostMul: 1.38, boostRegen: 1.00, torqueMul: 1.00, electric: false },
    1: { name: 'VORTEX RS',     mass: 1240, maxRpm: 9000, finalDrive: 3.88, muFront: 1.60, muRear: 1.64, kDrag: 0.49, kDown: 1.58, boostMul: 1.34, boostRegen: 1.15, torqueMul: 0.92, electric: false },
    2: { name: 'TITAN V8',      mass: 1540, maxRpm: 7200, finalDrive: 3.38, muFront: 1.48, muRear: 1.49, kDrag: 0.54, kDown: 1.18, boostMul: 1.42, boostRegen: 1.30, torqueMul: 1.24, electric: false },
    3: { name: 'HYPERION E-GT', mass: 1460, maxRpm: 9600, finalDrive: 4.10, muFront: 1.56, muRear: 1.68, kDrag: 0.43, kDown: 1.54, boostMul: 1.48, boostRegen: 1.45, torqueMul: 1.12, electric: true }
  };

  function torqueFor(rpm, spec) {
    if (spec && spec.electric) {
      // Tri-motor electric: near-peak flat torque from zero RPM tapering smoothly at top end
      const top = smoothstep(5800, 9600, rpm);
      return (860 - 240 * top) * spec.torqueMul;
    }
    return torqueAt(rpm) * (spec ? spec.torqueMul : 1);
  }

  class Vehicle {
    constructor(track, opts = {}) {
      this.track = track;
      this.name = opts.name || 'DRIVER';
      this.team = opts.team || 'APEX';
      this.isPlayer = !!opts.isPlayer;
      this.number = opts.number || 7;
      this.colorSet = opts.colorSet || 0;
      this.carModel = opts.carModel | 0;
      this.spec = CAR_SPECS[this.carModel] || CAR_SPECS[0];
      this.auto = opts.auto !== false;
      this.reset(opts.start || null);
    }

    reset(start) {
      const tr = this.track;
      if (start) {
        this.x = start.x; this.z = start.z; this.heading = start.heading;
      } else {
        this.x = -425; this.z = 400; this.heading = -Math.PI / 2;
      }
      this.vx = 0; this.vz = 0; this.yawRate = 0;
      this.steer = 0; this.steerNorm = 0;
      this.gear = 1; this.rpm = CAR.idleRpm; this.shiftTimer = 0;
      this.reverseHold = 0; this.shiftCooldown = 0;
      this.boost = 0.62; this.boosting = false; this.boostFx = 0;
      const hint = tr.nearestGlobal(this.x, this.z);
      this.trackIdx = hint;
      this.proj = tr.project(this.x, this.z, hint, 24);
      this.trackU = this.proj.u; this.prevU = this.proj.u; this.s = this.proj.s;
      this.lap = 0; this.finished = false; this.finishTime = 0;
      this.lapStart = 0; this.lapTimes = []; this.bestLap = 0; this.lastLap = 0;
      this.place = 1; this.wrongWayTime = 0;
      this.axSmooth = 0; this.aySmooth = 0;
      this.wheelSpin = 0; this.frontWheelAngle = 0; this.wheelRot = 0;
      this.slipF = 0; this.slipR = 0; this.slipAngleF = 0; this.slipAngleR = 0;
      this.surface = { mu: 1, type: 'asphalt', drag: 0, rumble: 0 };
      this.onKerb = 0; this.tcs = 0; this.abs = 0; this.wheelLock = 0;
      this.wallImpact = 0; this.carImpact = 0; this.impactCooldown = 0;
      this.offTrack = false; this.speed = 0; this.vLong = 0; this.vLat = 0;
      this.throttleOut = 0; this.brakeOut = 0; this.braking = false; this.reversing = false;
      this.telemetry = { gx: 0, gy: 0, slipF: 0, slipR: 0, surface: 'ASPHALT', tcs: false, abs: false, boost: false };
      this.lastInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
      this.tick = 0;
    }

    maxSteerAt(speed) {
      // speed-sensitive steering: full lock targets a lateral acceleration close to tyre limits
      const aLatRef = 10.6 + 0.00125 * speed * speed;
      const delta = Math.atan(CAR.wheelbase * aLatRef / Math.max(speed * speed, 1));
      return Math.min(0.54, Math.max(0.052, delta * 1.06));
    }

    shiftUp() {
      if (this.gear >= 1 && this.gear < 8 && this.shiftTimer <= 0) {
        this.gear++; this.shiftTimer = 0.13; this.shiftCooldown = 0.2; return true;
      }
      if (this.gear === -1) { this.gear = 1; this.shiftTimer = 0.1; return true; }
      return false;
    }
    shiftDown() {
      if (this.gear > 1 && this.shiftTimer <= 0) {
        const sp = this.spec || CAR;
        // protect engine from over-rev
        const wheelRpm = Math.abs(this.vLong) / CAR.wheelR * CAR.ratios[this.gear - 1] * sp.finalDrive * 60 / (2 * Math.PI);
        if (wheelRpm < sp.maxRpm * 0.94) { this.gear--; this.shiftTimer = 0.11; this.shiftCooldown = 0.2; return true; }
      }
      return false;
    }

    // main fixed-timestep update (substeps for stability)
    update(dt, input) {
      const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / steps;
      const speedNow = Math.hypot(this.vx, this.vz);
      const steerTarget = clamp(input.steer || 0, -1, 1);
      // Quick, crisp speed-sensitive steering response
      const highSpd = clamp(speedNow / 75, 0, 1);
      const turnIn = lerp(14.5, 10.2, highSpd);
      const selfCenter = lerp(17.0, 19.0, highSpd);
      const rate = Math.abs(steerTarget) > Math.abs(this.steerNorm) ? turnIn : selfCenter;
      this.steerNorm = damp(this.steerNorm, steerTarget, rate, dt);
      if (Math.abs(this.steerNorm) < 0.002 && steerTarget === 0) this.steerNorm = 0;

      // Boost alone acts as full throttle so tapping BOOST moves the car forward immediately
      const boostOn = !!input.boost;
      const thrIn = clamp((boostOn ? 1 : input.throttle) || 0, 0, 1);
      const brkIn = clamp(input.brake || 0, 0, 1);
      this.throttleOut = damp(this.throttleOut || 0, thrIn, thrIn > this.throttleOut ? 15.0 : 16.0, dt);
      this.brakeOut = damp(this.brakeOut || 0, brkIn, brkIn > this.brakeOut ? 16.0 : 18.0, dt);
      if (this.throttleOut < 0.004 && thrIn === 0) this.throttleOut = 0;
      if (this.brakeOut < 0.004 && brkIn === 0) this.brakeOut = 0;
      this.braking = this.brakeOut > 0.08 && this.vLong > 0.8;
      this.reversing = this.gear === -1;

      const smoothInput = {
        steer: input.steer,
        throttle: boostOn ? Math.max(this.throttleOut, 0.9) : this.throttleOut,
        brake: this.brakeOut,
        handbrake: !!input.handbrake,
        boost: boostOn
      };
      for (let i = 0; i < steps; i++) this._step(h, smoothInput);
      // output controls reflected back for audio/visuals
      this.wheelRot += (this.vLong / CAR.wheelR) * dt;
      this.frontWheelAngle = this.steer;
      this.boostFx = damp(this.boostFx, this.boosting ? 1 : 0, 9, dt);
      this.tcs = Math.max(0, this.tcs - dt * 5);
      this.abs = Math.max(0, this.abs - dt * 7);
      this.wallImpact = Math.max(0, this.wallImpact - dt * 4.5);
      this.carImpact = Math.max(0, this.carImpact - dt * 4.5);
      this.impactCooldown = Math.max(0, this.impactCooldown - dt);
      this.tick++;
      // keep circuit progress in sync for AI, lap timing and HUD
      const pj = this.track.project(this.x, this.z, this.trackIdx, 16);
      this.proj = pj; this.trackIdx = pj.idx; this.s = pj.s;
      this.prevU = this.trackU; this.trackU = pj.u;
    }

    _step(dt, input) {
      const tr = this.track, sp = this.spec || CAR, m = sp.mass, L = CAR.wheelbase, a = CAR.a, b = CAR.b;
      const throttle = clamp(input.throttle || 0, 0, 1);
      const brakeIn = clamp(input.brake || 0, 0, 1);
      const handbrake = !!input.handbrake;
      const boostBtn = !!input.boost;
      this.lastInput = input;

      // --- locate on circuit -------------------------------------------------
      if ((this.tick & 3) === 0 || true) {
        // local window every substep keeps collision surface perfectly in sync
      }
      const maxWindow = 16;
      let proj = tr.project(this.x, this.z, this.trackIdx, maxWindow);
      // recover if we somehow lost the window
      if (proj.dist2 > 55 * 55) {
        const gi = tr.nearestGlobal(this.x, this.z);
        proj = tr.project(this.x, this.z, gi, 6);
      }
      this.trackIdx = proj.idx;
      this.proj = proj; this.surface = tr.surfaceAt(proj);
      const surf = this.surface;
      this.offTrack = surf.type === 'runoff';
      this.onKerb = surf.type === 'kerb' ? surf.rumble : 0;

      const c = Math.cos(this.heading), s = Math.sin(this.heading);
      const fx = c, fz = s, rx = -s, rz = c;
      let vLong = this.vx * fx + this.vz * fz;
      let vLat = this.vx * rx + this.vz * rz;
      const speed = Math.hypot(this.vx, this.vz);

      // --- steering angle (quick turn-in) ------------------------------------
      const maxSteer = this.maxSteerAt(speed);
      const targetSteer = this.steerNorm * maxSteer;
      this.steer = damp(this.steer, targetSteer, 24, dt);
      const steer = this.steer;

      // --- gearbox logic -----------------------------------------------------
      if (this.shiftTimer > 0) this.shiftTimer -= dt;
      if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
      let driveThrottle = throttle, brake = brakeIn, reverse = false;
      if (this.gear === -1) {
        if (throttle > 0.05) {
          if (vLong < -0.6) { brake = throttle; driveThrottle = 0; }
          else { this.gear = 1; this.shiftTimer = 0.05; driveThrottle = 0; }
        } else {
          // W/S semantics in reverse: S (brake input) becomes reverse throttle
          driveThrottle = brakeIn; brake = 0;
        }
      } else {
        // reverse engagement: hold brake at a standstill
        if (brakeIn > 0.35 && throttle < 0.1 && vLong < 0.8) {
          this.reverseHold += dt;
          if (this.reverseHold > 0.32) { this.gear = -1; this.reverseHold = 0; this.shiftTimer = 0; }
        } else this.reverseHold = 0;
      }
      const gear = this.gear;
      const ratio = gear === -1 ? CAR.reverseRatio : CAR.ratios[gear];
      const totalRatio = ratio * sp.finalDrive;
      const wheelRpm = Math.abs(vLong) / CAR.wheelR * totalRatio * 60 / (2 * Math.PI);
      const launchRpm = CAR.idleRpm + driveThrottle * 1650 * clamp(1 - Math.abs(vLong) / 22, 0, 1);
      const maxRpm = sp.maxRpm;
      const upRpm = maxRpm * 0.925;
      let rpmTarget = Math.max(wheelRpm, launchRpm);
      rpmTarget = Math.min(maxRpm + 120, Math.max(CAR.idleRpm, rpmTarget));
      if (gear === 1 && this.shiftTimer <= 0) {
        if (this.auto) {
          if (wheelRpm > upRpm) { this.gear = 2; this.shiftTimer = 0.135; }
        }
      } else if (gear >= 2 && this.shiftTimer <= 0) {
        if (this.auto) {
          if (wheelRpm > upRpm && gear < 8) { this.gear++; this.shiftTimer = 0.135; }
          else if (wheelRpm < maxRpm * 0.37 && gear > 1) {
            const after = wheelRpm * CAR.ratios[gear - 1] / CAR.ratios[gear];
            if (after < maxRpm * 0.82) { this.gear--; this.shiftTimer = 0.11; }
          }
        }
      }
      // reverse speed limiter & forward speed limiter
      if (gear === -1 && vLong < -15) driveThrottle = 0;
      const gNow = this.gear;
      const ratioNow = gNow === -1 ? CAR.reverseRatio : CAR.ratios[gNow];
      const wheelRpmNow = Math.abs(vLong) / CAR.wheelR * ratioNow * sp.finalDrive * 60 / (2 * Math.PI);
      rpmTarget = gNow === -1 ? Math.max(CAR.idleRpm, Math.min(7000, wheelRpmNow + driveThrottle * 900)) :
        Math.max(CAR.idleRpm, Math.min(maxRpm + 150, Math.max(wheelRpmNow, launchRpm)));
      this.rpm = damp(this.rpm, rpmTarget, sp.electric ? 28 : 22, dt);
      const rpmForTorque = clamp(rpmTarget, 700, maxRpm + 300);

      // boost (tapping boost automatically launches & drives forward even without Gas)
      const canBoost = boostBtn && this.boost > 0.015 && gNow > 0 && this.shiftTimer <= 0;
      this.boosting = canBoost;
      if (canBoost) {
        driveThrottle = 1;
        this.boost = Math.max(0, this.boost - 0.235 * dt);
      }

      // --- engine force (smooth dual-clutch shift torque cut) ----------------
      let driveForce = 0;
      const shiftCut = this.shiftTimer > 0 ? 0.32 : 1.0;
      const torque = torqueFor(rpmForTorque, sp) * (canBoost ? sp.boostMul : 1) * shiftCut;
      if (driveThrottle > 0.01) {
        if (gNow === -1) {
          driveForce = -driveThrottle * Math.min(1, torqueAt(Math.min(6500, rpmForTorque)) / 500) * 9000 * 0.72 * shiftCut;
        } else {
          driveForce = driveThrottle * torque * totalRatio * CAR.efficiency / CAR.wheelR;
        }
      }

      // --- vertical loads (static + aero + longitudinal transfer) ------------
      const down = sp.kDown * vLong * vLong;
      const axS = this.axSmooth;
      let FzF = m * G * (b / L) + 0.42 * down - m * axS * CAR.cgH / L;
      let FzR = m * G * (a / L) + 0.58 * down + m * axS * CAR.cgH / L;
      FzF = clamp(FzF, 900, 45000); FzR = clamp(FzR, 900, 52000);

      const latG = Math.abs(this.aySmooth) / G;
      const loadSens = clamp(1 - 0.035 * Math.max(0, latG - 0.6), 0.86, 1);
      const muBase = surf.mu;
      const muF = sp.muFront * muBase * loadSens;
      const muR = sp.muRear * muBase * loadSens * (handbrake ? 0.50 : 1.0);
      const capF = muF * FzF, capR = muR * FzR;

      // --- traction control / drive force limiting ---------------------------
      const driveDir = driveForce >= 0 ? 1 : -1;
      const tcsUtil = handbrake ? 0.45 : (canBoost ? 0.70 : 0.65);
      let driveLimited = false;
      if (Math.abs(driveForce) > capR * tcsUtil) {
        driveForce = driveDir * capR * tcsUtil;
        driveLimited = true;
      }
      if (driveLimited) this.tcs = 1;

      // --- tyre slip angles ---------------------------------------------------
      const vAbs = Math.max(Math.abs(vLong), 1.35);
      const dirSign = vLong >= 0 ? 1 : -1;
      let alphaF = Math.atan2(vLat + this.yawRate * a, vAbs) - steer * dirSign;
      let alphaR = Math.atan2(vLat - this.yawRate * b, vAbs);
      // stability/traction control cuts torque when the rear is well past peak slip
      if (!handbrake && Math.abs(alphaR) > 0.20 && driveThrottle > 0.05) {
        const cut = clamp(1 - (Math.abs(alphaR) - 0.20) * 5.5, 0.18, 1);
        driveForce *= cut;
        if (cut < 0.96) this.tcs = 1;
      }
      const lowSpeedFade = smoothstep(0.25, 2.6, speed);
      const FyF0 = -capF * tyreCurve(alphaF) * lowSpeedFade;
      const FyR0 = -capR * tyreCurve(alphaR) * lowSpeedFade;

      // combined slip: longitudinal demand eats into rear lateral capacity
      const rearUse = clamp(Math.abs(driveForce) / Math.max(capR, 1), 0, 0.97);
      const rearLatScale = Math.sqrt(Math.max(0.08, 1 - 0.92 * rearUse * rearUse));
      let FyR = FyR0 * rearLatScale;
      let FyF = FyF0;

      // --- brakes -------------------------------------------------------------
      let Fbrake = 0, frontBrake = 0, rearBrake = 0;
      const movingForwardish = speed > 0.25;
      if (brake > 0.01 && movingForwardish) {
        const req = brake * CAR.maxBrake;
        const reqF = req * 0.63, reqR = req * 0.37;
        const availF = Math.sqrt(Math.max(0, capF * capF - FyF * FyF)) * 0.97;
        const availR = Math.sqrt(Math.max(0, capR * capR * (1 - 0.7 * rearUse * rearUse) - FyR * FyR)) * 0.95;
        frontBrake = Math.min(reqF, availF);
        rearBrake = Math.min(reqR, availR);
        if (frontBrake < reqF * 0.96 || rearBrake < reqR * 0.96) this.abs = 1;
        Fbrake = frontBrake + rearBrake;
      }
      if (handbrake && movingForwardish) {
        const hb = capR * 0.55;
        rearBrake += hb; Fbrake += hb;
      }
      // brakes always oppose motion; when reversing (gear -1) `brake` is actually throttle
      let Fx = driveForce;
      // brake/rolling forces oppose actual velocity along the car's forward axis
      const longDir = Math.abs(vLong) > 0.05 ? Math.sign(vLong) : 0;
      Fx -= longDir * Fbrake;
      // engine braking
      if (gNow > 0 && driveThrottle < 0.08) {
        const engBrake = (220 + rpmForTorque * 0.055) * (1 - driveThrottle / 0.08 * 0.7);
        if (Math.abs(vLong) > 0.3) Fx -= longDir * engBrake * clamp(capR / 9000, 0.25, 1);
      }
      // rolling resistance + surface drag
      const rolling = (0.014 + surf.drag * 0.20) * m * G;
      if (speed > 0.15) {
        const spDir = vLong >= 0 ? 1 : -1;
        Fx -= spDir * rolling * clamp(Math.abs(vLong) / 2.0, 0, 1);
        // gravel/grass rooster tail drag quadratic-ish
        if (surf.drag > 0) Fx -= spDir * surf.drag * 0.045 * vLong * Math.abs(vLong) * 12;
      }
      // front lateral force has a longitudinal component
      Fx -= FyF * Math.sin(steer);

      // aerodynamic drag (body frame forward)
      const drag = sp.kDrag * vLong * Math.abs(vLong);
      Fx -= drag;

      // low-speed lateral damping to settle the car
      const lowDamp = clamp(1 - speed / 4.5, 0, 1);
      const FyDamp = -vLat * m * 1.7 * lowDamp;

      const Fy = FyF * Math.cos(steer) + FyR + FyDamp;
      let ax = Fx / m, ay = Fy / m;
      // low-speed straight-line stop (prevents creeping / jitter)
      if (speed < 0.18 && driveThrottle < 0.02 && Math.abs(vLong) < 0.4) {
        this.vx *= 0.80; this.vz *= 0.80;
        if (Math.abs(vLong) < 0.25) { vLong = 0; vLat = 0; }
      }

      // yaw dynamics (chassis inertia + progressive self-aligning torque + natural damping)
      let Mz = a * FyF * Math.cos(steer) - b * FyR;
      const speedNorm = clamp(speed / 60, 0, 1);
      Mz -= this.yawRate * (1550 * Math.exp(-speed / 7.5) + 95 + 165 * speedNorm);
      // Electronic stability control: nudges yaw rate toward the neutral-steer target.
      // AI cars run a strong ESP map to stay tidy; the player gets a smooth, natural GT calibration.
      const speedFade = smoothstep(4.5, 13.0, speed);
      if (speedFade > 0.01) {
        // grip-limited yaw rate: asking for more lock than the tyres can deliver caps the target
        const aLatCap = surf.mu * (G + (sp.kDown / m) * vLong * vLong) * 0.96;
        const rGrip = aLatCap / Math.max(Math.abs(vLong), 5.0);
        const desiredYaw = clamp((vLong * Math.tan(steer)) / L, -rGrip, rGrip);
        const yawErr = this.yawRate - desiredYaw;
        const dead = this.isAI ? 0.015 : CAR.escDeadPlayer * 0.65;
        const excess = yawErr - clamp(yawErr, -dead, dead);
        let esc = this.isAI ? CAR.escAI * 0.72 : CAR.escPlayer * 0.62;
        if (handbrake) esc *= 0.18; // handbrake drift: lets the tail sweep smoothly
        Mz -= excess * CAR.Izz * esc * speedFade * 0.85;
      }
      this.yawRate += (Mz / CAR.Izz) * dt;
      this.yawRate = clamp(this.yawRate, -3.6, 3.6);
      if (speed < 0.35 && driveThrottle < 0.02) this.yawRate *= Math.exp(-9 * dt);
      this.heading += this.yawRate * dt;

      // integrate world velocity & position
      const axW = ax * fx + ay * rx, azW = ax * fz + ay * rz;
      this.vx += axW * dt; this.vz += azW * dt;
      // prevent brakes from flinging the car backwards at a standstill
      if (brakeIn > 0.1 && gNow > 0 && driveThrottle < 0.05) {
        const newAlong = this.vx * fx + this.vz * fz;
        if (vLong > 0.1 && newAlong < 0) {
          // remove the reversed longitudinal velocity component, preserve lateral
          const lat = this.vx * rx + this.vz * rz;
          this.vx = rx * lat; this.vz = rz * lat;
        }
      }
      this.x += this.vx * dt; this.z += this.vz * dt;

      // smoothed specific forces for load transfer (clamped)
      this.axSmooth = damp(this.axSmooth, clamp(ax, -32, 22), 9, dt);
      this.aySmooth = damp(this.aySmooth, clamp(ay, -38, 38), 9, dt);

      // --- zero-crash lane keep / soft barrier guard (player) ----------------
      if (!this.isAI) {
        const edgeStart = tr.halfWidth + 0.35;
        const safeMax = tr.wallOffset - 2.35;
        const absLat = Math.abs(proj.lat);
        if (absLat > edgeStart && speed > 1.5) {
          const side = Math.sign(proj.lat);
          const nx = -side * proj.rx, nz = -side * proj.rz;
          const kEdge = clamp((absLat - edgeStart) / Math.max(safeMax - edgeStart, 1.0), 0, 1);
          // Smoothly guide velocity inward and align nose with track tangent so you never crash into walls
          const vnOut = -(this.vx * nx + this.vz * nz);
          if (vnOut > 0) {
            const redirect = vnOut * (0.35 + 0.65 * kEdge * kEdge);
            this.vx += nx * redirect;
            this.vz += nz * redirect;
          }
          // Gentle centering push back inside the asphalt corridor
          const push = (2.6 + 10.5 * kEdge * kEdge) * dt;
          this.x += nx * push;
          this.z += nz * push;
          // Smooth heading correction along circuit direction
          const fwdDotTang = Math.cos(this.heading) * proj.tx + Math.sin(this.heading) * proj.tz;
          const tangH = Math.atan2(proj.tz * (fwdDotTang >= 0 ? 1 : -1), proj.tx * (fwdDotTang >= 0 ? 1 : -1));
          const dAng = angleDiff(this.heading, tangH);
          const intoWall = side * Math.sin(this.heading - proj.heading) > -0.05;
          if (intoWall && Math.abs(dAng) > 0.03) {
            this.heading -= dAng * Math.min(1, dt * (3.5 + 9.0 * kEdge));
            this.yawRate *= Math.exp(-(2.5 + 6.0 * kEdge) * dt);
          }
        }
        // Hard inner cushion prevents ever touching the physical side barrier
        if (absLat > safeMax) {
          const side = Math.sign(proj.lat);
          const nx = -side * proj.rx, nz = -side * proj.rz;
          this.x += nx * (absLat - safeMax);
          this.z += nz * (absLat - safeMax);
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            this.vx -= vn * nx;
            this.vz -= vn * nz;
          }
          this.wallImpact = 0;
        }
      }

      // --- barrier collision (fallback / AI) ---------------------------------
      const wallLimit = tr.wallOffset - 1.02;
      if (Math.abs(proj.lat) > wallLimit) {
        const side = Math.sign(proj.lat);
        // inward normal
        const nx = -side * proj.rx, nz = -side * proj.rz;
        const pen = Math.abs(proj.lat) - wallLimit;
        this.x += nx * (pen + 0.002); this.z += nz * (pen + 0.002);
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const hit = -vn;
          // restitution + tangential scrape
          this.vx -= (1 + 0.22) * vn * nx; this.vz -= (1 + 0.22) * vn * nz;
          const scrape = 1 - clamp(hit / 40, 0, 1) * 0.16 - 0.015;
          this.vx *= scrape; this.vz *= scrape;
          if (hit > 0.8) {
            this.yawRate += side * clamp(hit * 0.025, 0, 0.5) * (Math.abs(alphaF) + 0.2);
            if (this.impactCooldown <= 0) {
              this.wallImpact = Math.max(this.wallImpact, clamp(hit / 18, 0.15, 1));
              this.impactCooldown = 0.16;
            }
          }
          // gently align the car with the barrier so it doesn't stay pinned
          const tangSignX = proj.tx, tangSignZ = proj.tz;
          const fwdDotTang = fx * tangSignX + fz * tangSignZ;
          const tangHeading = Math.atan2(proj.tz * (fwdDotTang >= 0 ? 1 : -1), proj.tx * (fwdDotTang >= 0 ? 1 : -1));
          const dAng = angleDiff(this.heading, tangHeading);
          // if nose points into the wall, rotate towards tangent
          const intoWall = side * Math.sin(this.heading - proj.heading) > 0; // front pointing toward the wall
          if (intoWall && Math.abs(dAng) > 0.06) {
            this.heading -= clamp(dAng * 0.9, -1, 1) * Math.min(1, dt * 7.5);
            this.yawRate *= 0.72;
          }
        }
      }

      // --- bookkeeping --------------------------------------------------------
      this.vLong = this.vx * fx + this.vz * fz;
      this.vLat = this.vx * rx + this.vz * rz;
      this.speed = Math.hypot(this.vx, this.vz);
      const peakF = Math.max(capF, 1), peakR = Math.max(capR, 1);
      this.slipF = clamp(Math.abs(FyF) / peakF, 0, 1.2);
      this.slipR = clamp(Math.hypot(FyR, driveForce) / peakR, 0, 1.4);
      this.slipAngleF = alphaF; this.slipAngleR = alphaR;
      this.wheelSpin = clamp((Math.abs(alphaR) - 0.145) / 0.2, 0, 1) * clamp(speed / 8, 0, 1);
      this.wheelLock = handbrake ? 1 : (this.abs > 0.5 ? 0.85 : 0);

      // boost regeneration: throttle lift / braking / drifting
      let regen = 0.028;
      if (brake > 0.2 && speed > 8) regen += 0.07;
      if (Math.abs(alphaR) > 0.15 && speed > 10) regen += 0.16 * clamp((Math.abs(alphaR) - 0.15) / 0.3, 0, 1);
      this.boost = Math.min(1, this.boost + regen * sp.boostRegen * dt);

      // telemetry surface name for HUD
      this.telemetry.surface = surf.type === 'asphalt' ? 'ASPHALT' : surf.type === 'kerb' ? 'KERB' : 'GRAVEL';
    }
  }

  // --- AI driver ---------------------------------------------------------------
  class AIDriver {
    constructor(vehicle, track, opts = {}) {
      this.v = vehicle; this.tr = track;
      this.name = opts.name || 'RIVAL';
      this.team = opts.team || 'APEX';
      this.number = opts.number || 1;
      vehicle.isAI = true;
      this.steerState = 0;
      this.stuckTime = 0;
      this.colorSet = opts.colorSet || 0; // 0=player, rivals start at 1
      this.skill = opts.skill !== undefined ? opts.skill : 0.94;
      this.lineScale = opts.lineScale !== undefined ? opts.lineScale : 0.88;
      this.laneBias = opts.laneBias || 0;
      this.boostSkill = opts.boostSkill !== undefined ? opts.boostSkill : true;
      this.aggression = opts.aggression !== undefined ? opts.aggression : 0.5;
      this.dodgeSmoothed = 0;
      this.speedNoisePhase = Math.random() * 10;
      this.isPlayer = false;
    }

    computeInput(dt, vehicles) {
      const v = this.v, tr = this.tr;
      const speed = v.speed, s = v.s, fx = Math.cos(v.heading), fz = Math.sin(v.heading), rx = -fz, rz = fx;
      // traffic awareness: find car ahead in a corridor
      let dodgeTarget = 0, brakeForCar = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const o = vehicles[i];
        if (o === v) continue;
        const dx = o.x - v.x, dz = o.z - v.z;
        const ahead = dx * fx + dz * fz;
        if (ahead <= 0.5) continue;
        const side = dx * rx + dz * rz;
        const os = Math.hypot(o.vx, o.vz);
        const closing = speed - os;
        const gap = ahead - 4.5;
        if (gap < 0) continue;
        const lateralClear = 3.0;
        if (ahead < 10 + Math.max(0, closing) * 1.2 + speed * 0.18 && Math.abs(side) < lateralClear) {
          // steer around: move to the side opposite the other car, on the preferred side
          let dir = side >= 0 ? -1 : 1;
          // if too close to track edge in that direction, go the other way
          const proj = o.proj || tr.project(o.x, o.z, o.trackIdx, 8);
          const oLat = proj.lat;
          const myLat = v.proj.lat;
          const limit = tr.halfWidth - 2.0;
          if (myLat + dir * 2.8 > limit) dir = -1;
          if (myLat + dir * 2.8 < -limit) dir = 1;
          dodgeTarget = dir * (3.2 + 0.8 * this.aggression);
          // follow closely / lift if directly behind and closing fast
          const timeGap = gap / Math.max(0.1, closing);
          if (closing > 0.5 && gap < 10 && Math.abs(side) < 1.9) {
            brakeForCar = Math.max(brakeForCar, clamp((closing - 1) / 8 + (10 - gap) / 16, 0, 0.8));
          }
        }
      }
      this.dodgeSmoothed = damp(this.dodgeSmoothed, dodgeTarget, 3.2, dt);

      // lookahead target on racing line + dodge
      const lookDist = clamp(9.0 + speed * 0.50, 12, 46);
      const sAhead = s + lookDist;
      const raceHere = tr.raceAt(s + 2.5);
      let offset = raceHere.offset * this.lineScale + this.laneBias + this.dodgeSmoothed;
      // keep within safe bounds
      const bound = tr.halfWidth - 1.75;
      offset = clamp(offset, -bound, bound);
      const pose = tr.poseAtDistance(sAhead, offset);
      const tx = pose.x, tz = pose.z;
      // pure-pursuit curvature target in vehicle frame
      const dx = tx - v.x, dz = tz - v.z;
      const lx = dx * rx + dz * rz; // right
      const ly = dx * fx + dz * fz; // forward
      const dist = Math.max(2.5, Math.hypot(lx, ly));
      const alpha = Math.atan2(lx, ly);
      const delta = Math.atan(2 * CAR.wheelbase * Math.sin(alpha) / dist);
      const maxSteer = v.maxSteerAt(speed);
      // counter-steer if the car has rotated past the target (recovery)
      let steerTarget = clamp(delta / maxSteer, -1, 1);
      if (ly < 0) steerTarget = clamp(-Math.sign(lx || 1) * 0.8, -1, 1);
      // smooth the steering command a touch
      this.steerState = damp(this.steerState, steerTarget, speed > 30 ? 7.5 : 10, dt);
      const steer = clamp(this.steerState, -1, 1);

      // target speed: minimum of current and a short braking look-ahead on the profile
      const lookSpeed = s + 4 + speed * 0.34;
      let targetV = Math.min(tr.raceAt(s).speed, tr.raceAt(lookSpeed).speed) * this.skill;
      // slow slightly for off-track / big slides / traffic
      if (v.offTrack) targetV *= 0.68;
      if (Math.abs(v.slipAngleR) > 0.16) targetV *= 0.90;
      if (brakeForCar > 0) targetV = Math.min(targetV, Math.max(12, targetV - brakeForCar * 16));
      // slight natural pace variation
      targetV *= 1 + 0.010 * Math.sin(this.speedNoisePhase + v.tick * 0.002);

      let throttle = 0, brake = 0;
      const err = targetV - speed;
      if (err > 0.2) {
        throttle = clamp(0.32 + err * 0.34, 0, 1);
        brake = brakeForCar > 0.25 ? brakeForCar * 0.65 : 0;
      } else if (err < -0.35) {
        throttle = 0;
        brake = clamp(-err * 0.36 + brakeForCar * 0.65, 0, 1);
      } else {
        throttle = clamp(0.24 + err * 0.7, 0, 0.55);
        brake = brakeForCar * 0.35;
      }
      // traction management on corner exit
      const slide = Math.abs(v.slipAngleR || 0);
      if (slide > 0.12) throttle *= clamp(1 - (slide - 0.12) * 6.5, 0.18, 1);
      // don't spin wheels at very low speed while turning hard
      if (speed < 8 && Math.abs(alpha) > 0.35) throttle *= 0.6;

      // boost on straights
      const straightness = Math.abs(tr.raceAt(s + 24).curvature) + Math.abs(tr.raceAt(s + 42).curvature);
      const canBoost = this.boostSkill && v.boost > 0.30 && straightness < 0.0046 && targetV > 44 && err > -1.5 && throttle > 0.4 && Math.abs(alpha) < 0.12;

      // stuck recovery: if nearly stopped for a while, point down the road and floor it
      if (speed < 1.5) {
        this.stuckTime += dt;
        if (this.stuckTime > 0.6) {
          const rec = clamp(angleDiff(v.proj.heading, v.heading) * 1.25, -1, 1);
          this.steerState = damp(this.steerState, rec, 8, dt);
          throttle = 0.75; brake = 0;
        }
      } else this.stuckTime = 0;
      return { throttle: clamp(throttle, 0, 1), brake: clamp(brake, 0, 1), steer: this.stuckTime > 0.6 ? clamp(this.steerState, -1, 1) : steer, handbrake: false, boost: canBoost };
    }
  }

  // --- vehicle-to-vehicle collisions ------------------------------------------
  function collideVehicles(vehicles) {
    const R = 1.04, OFF = 0.92;
    for (let i = 0; i < vehicles.length; i++) {
      for (let j = i + 1; j < vehicles.length; j++) {
        const A = vehicles[i], B = vehicles[j];
        const dx0 = B.x - A.x, dz0 = B.z - A.z;
        if (dx0 * dx0 + dz0 * dz0 > 36) continue;
        const afx = Math.cos(A.heading), afz = Math.sin(A.heading);
        const bfx = Math.cos(B.heading), bfz = Math.sin(B.heading);
        for (let ca = -1; ca <= 1; ca += 2) {
          for (let cb = -1; cb <= 1; cb += 2) {
            const ax = A.x + afx * OFF * ca, az = A.z + afz * OFF * ca;
            const bx = B.x + bfx * OFF * cb, bz = B.z + bfz * OFF * cb;
            let nx = bx - ax, nz = bz - az;
            let d = Math.hypot(nx, nz);
            const minD = R * 2;
            if (d < minD && d > 1e-4) {
              nx /= d; nz /= d;
              const pen = (minD - d) * 0.5;
              A.x -= nx * pen; A.z -= nz * pen;
              B.x += nx * pen; B.z += nz * pen;
              const rvx = B.vx - A.vx, rvz = B.vz - A.vz;
              const vn = rvx * nx + rvz * nz;
              if (vn < 0) {
                const imp = -(1 + 0.25) * vn * 0.5; // equal masses
                A.vx -= imp * nx; A.vz -= imp * nz;
                B.vx += imp * nx; B.vz += imp * nz;
                const torqueA = (ca * OFF) * (afz * nx - afx * nz);
                const torqueB = (cb * OFF) * (bfz * nx - bfx * nz);
                A.yawRate += clamp(-torqueA * imp * 0.05, -0.9, 0.9);
                B.yawRate += clamp(-torqueB * imp * 0.05, -0.9, 0.9);
                const power = clamp(-vn / 10, 0.08, 1);
                if (A.impactCooldown <= 0) { A.carImpact = Math.max(A.carImpact, power); A.impactCooldown = 0.15; }
                if (B.impactCooldown <= 0) { B.carImpact = Math.max(B.carImpact, power); B.impactCooldown = 0.15; }
              }
            }
          }
        }
      }
    }
  }

  global.Physics = { CAR, CAR_SPECS, TORQUE, torqueAt, tyreCurve, Vehicle, AIDriver, collideVehicles };
})(window);
