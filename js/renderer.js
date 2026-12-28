/* APEX GT — WebGL2 renderer: HDR pipeline, sun shadows, bloom, lens flare, cameras, particles, skids */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, angleDiff, M4 } = global.MathX;
  const { col, createProgram } = global.GL;
  const RP = global.RProps;
  const AM = global.APEXMap;
  const TAU = Math.PI * 2;

  const LIVERIES = [
    { a: '#c4121c', b: '#f4f1e8', c: '#e8b64c' },
    { a: '#0f4fd8', b: '#ffffff', c: '#66ccff' },
    { a: '#f0b400', b: '#16181c', c: '#ffec99' },
    { a: '#12894b', b: '#f2f2ee', c: '#c8ff5a' },
    { a: '#f05a0a', b: '#1a1a1e', c: '#ffcf3f' },
    { a: '#e8e8ec', b: '#d01822', c: '#1f5fd6' },
    { a: '#5b2bd9', b: '#ffd24a', c: '#e8e6ff' },
    { a: '#14161a', b: '#d4af37', c: '#d4af37' }
  ];
  const LIV = LIVERIES.map(l => ({ a: col(l.a), b: col(l.b), c: col(l.c) }));
  const METALS = [
    [0.38, 0.40, 0.44], [0.60, 0.61, 0.64], [0.24, 0.25, 0.28], [0.66, 0.52, 0.24],
    [0.22, 0.23, 0.26], [0.56, 0.57, 0.60], [0.66, 0.55, 0.32], [0.60, 0.46, 0.22]
  ];
  const SAMPLERS = new Set(['uAtlas', 'uShadowMap', 'uScene', 'uBloom', 'uTex', 'uLow', 'uBase', 'uPbr', 'uRefl', 'uRays', 'uLUT', 'uSplat']);
  const INTS = new Set(['uMode', 'uMatId']);
  // texture units
  const TU_ATLAS = 0, TU_SHADOW = 1, TU_REFL = 2, TU_PBR = 3, TU_RAYS = 4, TU_LUT = 5, TU_SPLAT = 6;
  const IDENT = M4.identity();
  const SKID_SEGS = 640;
  const MAX_CARS = 8;

  function createFxMesh(gl, maxVerts) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, maxVerts * 9 * 4, gl.DYNAMIC_DRAW);
    const st = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, st, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, st, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, st, 28);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, st, 32);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, st, 44);
    gl.bindVertexArray(null);
    return { vao, vbo };
  }

  class Renderer {
    constructor(canvas, track) {
      this.canvas = canvas;
      this.track = track;
      const gl = canvas.getContext('webgl2', {
        antialias: false, alpha: false, depth: false, stencil: false,
        powerPreference: 'high-performance', preserveDrawingBuffer: false
      });
      if (!gl) throw new Error('WebGL2 is not available in this browser.');
      this.gl = gl;
      this.extCBF = gl.getExtension('EXT_color_buffer_float');
      this.extFloatLinear = gl.getExtension('OES_texture_float_linear');
      this.extAniso = gl.getExtension('EXT_texture_filter_anisotropic');
      this.hdr = !!this.extCBF;
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      this.maxVp = gl.getParameter(gl.MAX_VIEWPORT_DIMS);

      this.qualityKey = 'high';
      this.q = RP.QUALITY.high;
      this.themeKey = 'golden';
      this.theme = RP.THEMES.golden;
      this.fogColor = [0.5, 0.3, 0.2];

      this.p = this._buildPrograms();
      // procedurally baked PBR texture array (albedo+height / normal+roughness per material)
      this.pbr = global.RPBR.build(gl, 512, Math.min(4, this.q.aniso));
      this.lutTex = null; this._buildLut();
      this.atlas = this._createAtlas();
      this.white = this._solidTex(255, 255, 255);
      this.world = RP.buildWorld(gl, track);
      this.splatTex = null;
      this._createSplat();
      this.touch = false;
      this.fxDt = 0;
      this.frustumMain = null; this.frustumRefl = null;
      // one procedural mesh set per selectable car model (0..5); `this.car` stays as the fallback
      this.cars = global.RCar.MODEL_IDS.map(id => global.RCar.buildCarMeshes(gl, id));
      this.car = this.cars[0];

      this.scene = null; this.bloom = [];
      this.shadow = { fbo: null, tex: null, size: 0 };
      this.refl = { fbo: null, tex: null, depth: null, w: 0, h: 0 };
      this.rays = null;
      this.cssW = 0; this.cssH = 0; this.dpr = 1;
      this.canvasW = 0; this.canvasH = 0; this.sceneW = 0; this.sceneH = 0;
      this.lightVP = IDENT;
      this.viewProj = IDENT;
      this.reflVP = IDENT;
      this.reflCamPos = [0, 4, 10];
      this.camPos = [0, 4, 10];
      this.time = 0;
      this.stats = { tris: 0, draws: 0 };

      this.podMesh = null; this.podSig = '';
      this.lampPos = new Float32Array(18); this.lampDir = new Float32Array(18); this.lampPow = new Float32Array(6);

      this.cam = { x: 0, y: 4, z: 10, tx: 0, ty: 1, tz: 0, fov: 55, heading: 0, snap: true, shake: 0, orbit: 0.72 };
      this._initFx();
      this.resizeIfNeeded(true);
    }

    _buildPrograms() {
      const gl = this.gl, S = global.Shaders, p = {};
      for (const k of Object.keys(S)) {
        if (k === 'postVS') continue;
        p[k] = createProgram(gl, S[k].vs, S[k].fs, k);
      }
      return p;
    }

    _createAtlas() {
      const gl = this.gl;
      const cv = RP.buildAtlasCanvas();
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const aniso = this.extAniso ? gl.getParameter(this.extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
      if (this.extAniso) gl.texParameterf(gl.TEXTURE_2D, this.extAniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, aniso));
      return tex;
    }

    _solidTex(r, g, b) {
      const gl = this.gl, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return tex;
    }

    // RGBA splat map texture (terrain material blends grass / rock / sand-dirt / forest floor)
    _createSplat() {
      const gl = this.gl, w = this.world;
      if (!w.splat) return;
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w.splatSize, w.splatSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, w.splat);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.activeTexture(gl.TEXTURE0);
      this.splatTex = tex;
    }

    // Gribb–Hartmann frustum planes from a column-major view-projection matrix (a·x + d >= 0 inside)
    _frustumPlanes(m) {
      const row = i => [m[i], m[4 + i], m[8 + i], m[12 + i]];
      const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
      const add = (a, b, s) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2], a[3] + s * b[3]];
      return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), add(r3, r2, 1), add(r3, r2, -1)];
    }
    _aabbVisible(planes, x0, y0, z0, x1, y1, z1) {
      for (let i = 0; i < planes.length; i++) {
        const p = planes[i];
        const x = p[0] >= 0 ? x1 : x0, y = p[1] >= 0 ? y1 : y0, z = p[2] >= 0 ? z1 : z0;
        if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
      }
      return true;
    }
    _windVec() { return [AM.WIND.dir[0], AM.WIND.dir[1], AM.WIND.strength, this.time * 0.35]; }
    _cloudU(refl) {
      const q = this.q, t = this.touch;
      let steps = t ? 6 : q.cloudSteps;
      if (refl) steps = t ? 4 : Math.max(5, Math.round(q.cloudSteps * 0.5));
      return { uCloudSteps: steps, uWind: this._windVec() };
    }

    _buildLut() {
      const gl = this.gl, th = this.theme;
      if (!th || !global.RPBR) return;
      try {
        const lut = global.RPBR.buildLut(th.lut || {}, 32);
        const tex = global.RPBR.createLutTexture(gl, lut);
        if (this.lutTex) gl.deleteTexture(this.lutTex);
        this.lutTex = tex;
      } catch (e) { console.warn('LUT bake failed:', e); this.lutTex = null; }
    }
    setTheme(key) {
      if (!RP.THEMES[key]) key = 'golden';
      if (key === this.themeKey && this.theme) return;
      this.themeKey = key;
      const th = this.theme = RP.THEMES[key];
      this.fogColor = [lerp(th.skyHorizon[0], th.sunGlow[0], 0.22), lerp(th.skyHorizon[1], th.sunGlow[1], 0.22), lerp(th.skyHorizon[2], th.sunGlow[2], 0.22)];
      this._buildLut();
      if (this.shadow.size) this._ensureShadow(Math.min(this.q.shadow, this.maxTex));
    }
    setQuality(key) {
      if (!RP.QUALITY[key]) key = 'high';
      if (key === this.qualityKey && this.scene) return;
      this.qualityKey = key;
      this.q = RP.QUALITY[key];
      if (this.shadow.size) this._ensureShadow(Math.min(this.q.shadow, this.maxTex));
      if (this.refl.fbo) this.refl.fbo.width = this.refl.w * this.q.reflScale | 0;
      if (this.refl.fbo) this.refl.fbo.height = this.refl.h * this.q.reflScale | 0;
    }

    // ------------------------------------------------------------------ camera
    _updateCamera(state, dt) {
      // ... (same as original, omitted for brevity - camera update logic)
    }

    _updateShadowVP(focus) {
      // ... (same as original, omitted for brevity)
    }

    _updateLamps(cars) {
      // ... (same as original, omitted for brevity)
    }

    _updatePods(state) {
      // ... (same as original, omitted for brevity)
    }

    // ------------------------------------------------------------------ uniform plumbing
    _setU(p, vals) {
      const gl = this.gl, u = p.u;
      for (const k in vals) {
        const loc = u[k]; if (!loc) continue;
        const v = vals[k];
        if (typeof v === 'number') {
          if (INTS.has(k) || SAMPLERS.has(k)) gl.uniform1i(loc, v | 0); else gl.uniform1f(loc, v);
        } else if (v.length === 16) gl.uniformMatrix4fv(loc, false, v);
        else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
        else if (v.length === 4) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
        else if (v.length === 6) gl.uniform1fv(loc, v);
        else if (v.length === 18) gl.uniform3fv(loc, v);
      }
    }
    _atmoU() {
      const th = this.theme;
      return {
        uCamPos: this.camPos, uSunDir: th.sunDir, uSunLight: th.sunLight, uSkyZenith: th.skyZenith,
        uSkyHorizon: th.skyHorizon, uSkyGround: th.skyGround, uSunGlow: th.sunGlow, uFogColor: this.fogColor,
        uFogDensity: th.fogDensity, uAmbientSky: th.ambientSky, uAmbientGround: th.ambientGround
      };
    }
    _shadowU() { return { uShadowMap: 1, uLightVP: this.lightVP, uShadowTexel: 1 / this.shadow.size, uShadowOn: 1 }; }
    _lampU() { return { uLampPos: this.lampPos, uLampDir: this.lampDir, uLampPow: this.lampPow }; }

    _sunScreenU() {
      const th = this.theme, sun = th.sunDir, m = this.viewProj;
      const x = this.camPos[0] + sun[0] * 1000, y = this.camPos[1] + sun[1] * 1000, z = this.camPos[2] + sun[2] * 1000;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= 0.001) return [0.5, 0.5, 0];
      const nx = cx / cw, ny = cy / cw;
      const edge = 1 - Math.max(Math.abs(nx), Math.abs(ny));
      const inten = th.flare * clamp(edge * 3.2, 0, 1) * (sun[1] > -0.04 ? 1 : 0);
      return [nx * 0.5 + 0.5, ny * 0.5 + 0.5, inten];
    }

    // ------------------------------------------------------------------ car transforms
    _carBase(car) {
      const h = car.heading, c = Math.cos(h), s = Math.sin(h);
      return M4.fromBasis([-s, 0, c], [0, 1, 0], [-c, 0, -s], [car.x, 0, car.z]);
    }
    _carBody(car) {
      // ... (same as original, omitted for brevity)
    }

    _fxState(car) {
      return car.__fx || null;
    }

    _carMesh(car) {
      const id = car && car.carModel !== undefined ? car.carModel | 0 : 0;
      return this.cars[id] || this.car;
    }

    _carWheelSpin(car) {
      // ... (same as original, omitted for brevity)
    }

    // ------------------------------------------------------------------ passes
    _drawShadow(cars, focus) {
      const gl = this.gl, p = this.p.shadow;
      this._updateShadowVP(focus);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fbo);
      gl.viewport(0, 0, this.shadow.size, this.shadow.size);
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.colorMask(false, false, false, false);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.4, 3.0);
      gl.useProgram(p.prog);
      this._setU(p, { uLightVP: this.lightVP, uModel: IDENT });
      gl.bindVertexArray(this.world.world.vao);
      gl.drawElements(gl.TRIANGLES, this.world.world.count, gl.UNSIGNED_INT, 0);
      this.stats.draws = 1; this.stats.tris = this.world.world.triCount;
      // instanced casters (trees, crowd, tyres)
      const pi = this.p.shadowInst;
      gl.useProgram(pi.prog);
      this._setU(pi, { uLightVP: this.lightVP });
      for (const g of this.world.instanced) {
        if (g.shadows === false) continue;
        gl.bindVertexArray(g.mesh.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, g.mesh.count, gl.UNSIGNED_INT, 0, g.mesh.instances);
        this.stats.draws++; this.stats.tris += g.mesh.triCount;
      }
      // streamed detail chunks near the shadow focus (trees only — ground cover & scrub never cast)
      const dSh = this.world.stream ? this.world.stream.drawShadow : [];
      for (let i = 0; i < dSh.length; i++) {
        const m = dSh[i].mesh;
        gl.bindVertexArray(m.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0, m.instances);
        this.stats.draws++; this.stats.tris += m.triCount;
      }
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uLightVP, false, this.lightVP);
      for (const car of cars) {
        gl.uniformMatrix4fv(p.u.uModel, false, this._carBase(car));
        for (const part of this._carMesh(car).parts) {
          gl.bindVertexArray(part.mesh.vao);
          gl.drawElements(gl.TRIANGLES, part.mesh.count, gl.UNSIGNED_INT, 0);
          this.stats.draws++;
        }
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(null);
    }

    _drawScene(state, cars) {
      const gl = this.gl, th = this.theme, p = this.p;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
      gl.viewport(0, 0, this.sceneW, this.sceneH);
      const fc = this.fogColor;
      gl.clearColor(Math.min(1, fc[0]), Math.min(1, fc[1]), Math.min(1, fc[2]), 1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // textures: unit 0 atlas / white, unit 1 shadow map, unit 2 planar reflection, unit 3 PBR array
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.refl.fbo ? this.refl.tex : this.white);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.pbr.tex);
      const atmo = this._atmoU(), shU = this._shadowU(), lampU = this._lampU();

      // ---- sky ----
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      let pr = p.sky;
      gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({}, atmo, this._cloudU(false), {
        uInvViewProj: M4.invert(this.viewProj), uTime: this.time,
        uCloudLit: th.cloudLit, uCloudDark: th.cloudDark, uCloudCover: th.cloudCover, uCloudScale: th.cloudScale,
        uCloudSpeed: th.cloudSpeed, uStars: th.stars, uSunDisc: th.sunDisc
      }));
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);

      // ---- terrain: frustum-culled chunks with RGBA splat blending (grass / rock / sand-dirt / forest floor) ----
      pr = p.terrain; gl.useProgram(pr.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.splatTex || this.white);
      this._setU(pr, Object.assign({
        uViewProj: this.viewProj, uTime: this.time, uPbr: TU_PBR, uSplat: TU_SPLAT, uTerrainRect: this.world.terrainRect
      }, atmo, shU, lampU));
      for (let i = 0; i < this.world.terrainChunks.length; i++) {
        const tc = this.world.terrainChunks[i];
        if (this.frustumMain && !this._aabbVisible(this.frustumMain, tc.x0, tc.y0, tc.z0, tc.x1, tc.y1, tc.z1)) continue;
        gl.bindVertexArray(tc.mesh.vao);
        gl.drawElements(gl.TRIANGLES, tc.mesh.count, gl.UNSIGNED_INT, 0);
        this.stats.draws++; this.stats.tris += tc.mesh.triCount;
      }
      gl.activeTexture(gl.TEXTURE0);

      // ---- ocean ----
      pr = p.ocean; gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({ uViewProj: this.viewProj, uTime: this.time }, atmo));
      gl.bindVertexArray(this.world.ocean.vao);
      gl.drawElements(gl.TRIANGLES, this.world.ocean.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++;
      // ---- mountains ----
      pr = p.mountain; gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({ uViewProj: this.viewProj }, atmo));
      gl.bindVertexArray(this.world.mountains.vao);
      gl.drawElements(gl.TRIANGLES, this.world.mountains.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.mountains.triCount;

      // ---- world program: road (PBR + planar reflection), runoff, world geometry ----
      pr = p.world; gl.useProgram(pr.prog);
      const reflOn = (this.q.refl && this.refl.fbo) ? 1 : 0;
      this._setU(pr, Object.assign({
        uViewProj: this.viewProj, uBaseColor: [1, 1, 1], uMetallicBias: 0, uRoughnessBias: 0,
        uAtlas: TU_ATLAS, uTime: this.time, uNightLights: th.nightLights, uTrackLength: this.track.length,
        uPbr: TU_PBR, uRefl: TU_REFL, uReflVP: this.reflVP, uReflOn: reflOn,
        uWetness: th.wetness !== undefined ? th.wetness : 0.5,
        uReflStrength: th.reflStrength !== undefined ? th.reflStrength : 0.85
      }, atmo, shU, lampU));
      gl.uniform1i(pr.u.uMode, 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.bindVertexArray(this.world.road.vao);
      gl.drawElements(gl.TRIANGLES, this.world.road.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.road.triCount;

      gl.uniform1i(pr.u.uMode, 2);
      gl.bindVertexArray(this.world.runoff.vao);
      gl.drawElements(gl.TRIANGLES, this.world.runoff.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.runoff.triCount;

      gl.uniform1i(pr.u.uMode, 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.bindVertexArray(this.world.world.vao);
      gl.drawElements(gl.TRIANGLES, this.world.world.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.world.triCount;

      if (this.podMesh) {
        gl.bindVertexArray(this.podMesh.vao);
        gl.drawElements(gl.TRIANGLES, this.podMesh.count, gl.UNSIGNED_INT, 0);
        this.stats.draws++;
      }
      // IK marshals (dynamic mesh rebuilt on the CPU with the two-bone arm solver)
      if (this.world.marshals && this.world.marshals.mesh.count) {
        const mm = this.world.marshals.mesh;
        gl.bindVertexArray(mm.vao);
        gl.drawElements(gl.TRIANGLES, mm.count, gl.UNSIGNED_INT, 0);
        this.stats.draws++; this.stats.tris += mm.count / 3;
      }

      // ---- instanced props: streamed Poisson vegetation, far forest impostors, crowd, tyre walls ----
      this._drawInstanced(this.viewProj, atmo, th, true, 'main');

      // ---- cars ----
      this._drawCars(cars, atmo, shU);

      // ---- volumetric headlamp beams (twilight) ----
      this._drawBeams();

      // ---- decals & particles ----
      this._drawDecals(cars);
      this._drawParticles();

      gl.bindVertexArray(null);
    }

    _drawInstanced(vp, atmo, th, countStats, pass) {
      const gl = this.gl, pr = this.p.inst, groups = this.world.instanced, stream = this.world.stream;
      gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({ uViewProj: vp, uTime: this.time, uNightLights: th.nightLights }, atmo, this._shadowU(), this._cloudU(false)));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
      if (groups && groups.length) for (const g of groups) {
        if (pass === 'refl' && g.refl === false) continue;
        gl.bindVertexArray(g.mesh.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, g.mesh.count, gl.UNSIGNED_INT, 0, g.mesh.instances);
        if (countStats) { this.stats.draws++; this.stats.tris += g.mesh.triCount; }
      }
      if (!stream) return;
      // streamed detail chunks (Poisson-scattered, wind-shaded vegetation) filtered per pass
      const list = pass === 'refl' ? stream.drawRefl : stream.drawMain;
      for (let i = 0; i < list.length; i++) {
        const m = list[i].mesh;
        gl.bindVertexArray(m.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0, m.instances);
        if (countStats) { this.stats.draws++; this.stats.tris += m.triCount; }
      }
      // far forest impostor groups only in the main pass
      if (pass !== 'refl') {
        const fl = stream.farMain;
        for (let i = 0; i < fl.length; i++) {
          const m = fl[i].mesh;
          gl.bindVertexArray(m.vao);
          gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0, m.instances);
          if (countStats) { this.stats.draws++; this.stats.tris += m.triCount; }
        }
      }
    }

    // Planar reflection pass: render sky, mountains, props, instanced props and cars from the camera mirrored about y = 0
    _drawReflection(state, cars) {
      const gl = this.gl, th = this.theme, p = this.p, rf = this.refl;
      if (!this.q.refl || !rf || !rf.fbo) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, rf.fbo);
      gl.viewport(0, 0, rf.w, rf.h);
      const fc = this.fogColor;
      gl.clearColor(Math.min(1, fc[0]), Math.min(1, fc[1]), Math.min(1, fc[2]), 1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.pbr.tex);
      const reflAtmo = this._atmoU();
      reflAtmo.uCamPos = this.reflCamPos;
      const shU = this._shadowU();

      // reflected sky
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      let pr = p.sky;
      gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({}, reflAtmo, this._cloudU(true), {
        uInvViewProj: M4.invert(this.reflVP), uTime: this.time,
        uCloudLit: th.cloudLit, uCloudDark: th.cloudDark, uCloudCover: th.cloudCover, uCloudScale: th.cloudScale,
        uCloudSpeed: th.cloudSpeed, uStars: th.stars, uSunDisc: th.sunDisc
      }));
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);

      // mountains across the bay
      pr = p.mountain; gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({ uViewProj: this.reflVP }, reflAtmo));
      gl.bindVertexArray(this.world.mountains.vao);
      gl.drawElements(gl.TRIANGLES, this.world.mountains.count, gl.UNSIGNED_INT, 0);

      // static props (stands, pit building, gantry, boards, barriers)
      pr = p.world; gl.useProgram(pr.prog);
      this._setU(pr, Object.assign({
        uViewProj: this.reflVP, uBaseColor: [1, 1, 1], uMetallicBias: 0, uRoughnessBias: 0,
        uAtlas: TU_ATLAS, uPbr: TU_PBR, uTime: this.time, uNightLights: th.nightLights, uTrackLength: this.track.length,
        uRefl: TU_REFL, uReflVP: IDENT, uReflOn: 0, uWetness: 0, uReflStrength: 0
      }, reflAtmo, shU));
      gl.uniform1i(pr.u.uMode, 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.bindVertexArray(this.world.world.vao);
      gl.drawElements(gl.TRIANGLES, this.world.world.count, gl.UNSIGNED_INT, 0);
      if (this.podMesh) {
        gl.bindVertexArray(this.podMesh.vao);
        gl.drawElements(gl.TRIANGLES, this.podMesh.count, gl.UNSIGNED_INT, 0);
      }

      // instanced props (track-side foliage, crowd, tyres — distant forest groups are skipped for speed)
      this._drawInstanced(this.reflVP, reflAtmo, th, false, 'refl');

      // cars: bodywork only (wheels stay out of the reflection to keep the pass light)
      this._drawCars(cars, reflAtmo, shU, this.reflVP, true);

      gl.bindVertexArray(null);
    }

    _drawCars(cars, atmo, shU, vp, bodyOnly) {
      // ... (same as original, omitted for brevity)
    }

    // ------------------------------------------------------------------ frame
    render(state, dt) {
      const gl = this.gl;
      dt = Math.min(Math.max(dt || 0, 0), 0.06);
      this.time += dt;
      this.setTheme(state.theme || this.themeKey);
      this.setQuality(state.quality || this.qualityKey);
      this.resizeIfNeeded(false);
      const cars = state.cars || [];
      this._lastCars = cars;
      this._updateCamera(state, dt);
      this._updateFx(state, state.paused ? 0 : dt);
      this._updateLamps(cars);
      this._updatePods(state);
      this.stats.draws = 0; this.stats.tris = 0;

      // map upgrade runtime: chunk streaming (budgeted builds, eviction, frustum culling), IK marshals & crowd look-at
      this.touch = document.body.classList.contains('touch');
      this.frustumMain = this._frustumPlanes(this.viewProj);
      this.frustumRefl = this._frustumPlanes(this.reflVP);
      if (this.world.update) {
        this.world.update({
          camPos: this.camPos, planes: this.frustumMain, planesRefl: this.frustumRefl,
          detailDist: this.q.detailDist, budgetMS: this.q.streamBudget, shadowRange: this.theme.shadowRange || 58,
          shadowFocus: this._shadowFocus(), time: this.time, dt: state.paused ? 0 : dt, cars, marshalDist: 260
        });
      }
      // shadow pass
      let focus = [0, 0, 0];
      const pc = state.player || cars[0];
      if (pc) {
        const sp = clamp(Math.abs(pc.speed || 0) / 60, 0, 1);
        focus = [pc.x + Math.cos(pc.heading) * 14 * sp, 0, pc.z + Math.sin(pc.heading) * 14 * sp];
      }
      this._drawShadow(cars, focus);
      // scene pass
      this._drawScene(state, cars);
      // reflection pass
      this._drawReflection(state, cars);
      // screen-space effects
      const sun = this._sunScreenU();
      this._godrays(sun);
      this._bloom();
      this._composite(state);
    }

    _shadowFocus() {
      const pc = this._lastCars && this._lastCars[0];
      if (!pc) return [0, 0, 0];
      const sp = clamp(Math.abs(pc.speed || 0) / 60, 0, 1);
      return [pc.x + Math.cos(pc.heading) * 14 * sp, 0, pc.z + Math.sin(pc.heading) * 14 * sp];
    }

    getStats() {
      const st = this.world.stream ? this.world.stream.stats : null;
      return {
        sceneW: this.sceneW, sceneH: this.sceneH, canvasW: this.canvasW, canvasH: this.canvasH,
        tris: this.stats.tris, draws: this.stats.draws, shadow: this.shadow.size,
        hdr: this.hdr, quality: this.qualityKey, pixelRatio: this.canvasW / Math.max(1, this.cssW),
        stream: st ? {
          chunks: st.chunks, built: st.built, pending: st.pending, builtNow: st.builtNow, draws: st.draws,
          farDraws: st.farDraws, farTris: st.farTris, instTris: st.tris, inst: st.inst,
          ms: +st.ms.toFixed(2), marshals: st.marshals || 0, marshalTris: st.marshalTris || 0, crowdHeads: st.crowdHeads || 0
        } : null
      };
    }
  }

  global.RCar.LIVERIES = LIVERIES;
  global.RCar.LIV = LIV;
  global.Renderer = Renderer;
})(window);
