/* APEX GT — WebGL2 renderer: HDR pipeline, sun shadows, bloom, lens flare, cameras, particles, skids */
(function (global) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, angleDiff, M4 } = global.MathX;
  const { col, createProgram } = global.GL;
  const RP = global.RProps;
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
  const SAMPLERS = new Set(['uAtlas', 'uShadowMap', 'uScene', 'uBloom', 'uTex', 'uLow', 'uBase', 'uPbr', 'uRefl', 'uRays', 'uLUT']);
  const INTS = new Set(['uMode', 'uMatId', 'uLiveryId']);
  // texture units
  const TU_ATLAS = 0, TU_SHADOW = 1, TU_REFL = 2, TU_PBR = 3, TU_RAYS = 4, TU_LUT = 5;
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
      const isTouchCapable = ('ontouchstart' in global) || (navigator.maxTouchPoints > 0);
      const hasFineHover = global.matchMedia && global.matchMedia('(hover: hover) and (pointer: fine)').matches;
      this.isMobile = isTouchCapable && !hasFineHover;
      this._perfLevel = 0; this._perfAccT = 0; this._perfFrames = 0;
      this._drsScale = 1.0; this._appliedDrs = 1.0; this._frameIdx = 0;
      this.themeKey = 'golden';
      this.theme = RP.THEMES.golden;
      this.fogColor = [0.5, 0.3, 0.2];

      // Pre-allocated scratch matrices/vectors/uniforms to avoid per-frame GC stalls
      this._mView = M4.identity(); this._mProj = M4.identity(); this._mViewProj = M4.identity();
      this._mReflView = M4.identity(); this._mReflVP = M4.identity();
      this._mInvVP = M4.identity(); this._mReflInvVP = M4.identity();
      this._mLightView = M4.identity(); this._mLightProj = M4.identity(); this._mLightVP = M4.identity();
      this._mCarBase = M4.identity(); this._mCarBody = M4.identity();
      this._mRotX = M4.identity(); this._mRotY = M4.identity(); this._mRotZ = M4.identity();
      this._mWheelT = M4.identity(); this._mWheelR = M4.identity();
      this._mWheelTmp = M4.identity(); this._mWheelModel = M4.identity();
      this._eye = [0, 4, 10]; this._tgt = [0, 1, 0]; this._up = [0, 1, 0]; this._rUp = [0, -1, 0];
      this._rEye = [0, -4, 10]; this._rTgt = [0, -1, 0]; this._lEye = [0, 100, 0]; this._lTgt = [0, 0, 0];
      this._basisR = [1, 0, 0]; this._basisU = [0, 1, 0]; this._basisB = [0, 0, 1]; this._basisP = [0, 0, 0];
      this._sunScreen = [0.5, 0.5, 0]; this._focus = [0, 0, 0];
      this._uAtmo = {}; this._uShadow = { uShadowMap: 1, uLightVP: this._mLightVP, uShadowTexel: 1 / 1024, uShadowOn: 1 };
      this._uLamp = {}; this._uCarPaint = {}; this._uComp = {};

      this.p = this._buildPrograms();
      // procedurally baked PBR texture array (albedo+height / normal+roughness per material)
      this.pbr = global.RPBR.build(gl, 512, Math.min(4, this._effQuality().aniso));
      this.lutTex = null; this._buildLut();
      this.atlas = this._createAtlas();
      this.white = this._solidTex(255, 255, 255);
      this.world = RP.buildWorld(gl, track);
      this.carMeshes = [0, 1, 2, 3].map(id => global.RCar.buildCarMeshes(gl, id));
      this.car = this.carMeshes[0];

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

      this.cam = { x: 0, y: 4, z: 10, tx: 0, ty: 1, tz: 0, fov: 55, heading: 0, mode: '', snap: true, shake: 0, orbit: 0.72 };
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

    // ------------------------------------------------------------------ settings / targets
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

    _effQuality() {
      const q = this.q;
      if (!this.isMobile) return q;
      if (q.key === 'high') {
        return { key: q.key, label: q.label, ssaa: 1.0, maxW: 1280, dprMax: 1.05, shadow: 1024, particles: 0.55, aniso: 4, bloomLevels: 4, fx: 0.6, refl: 1, reflScale: 0.30, godray: 1, raysSteps: 12 };
      }
      if (q.key === 'ultra') {
        return { key: q.key, label: q.label, ssaa: 1.0, maxW: 1920, dprMax: 1.25, shadow: 1536, particles: 0.75, aniso: 8, bloomLevels: 5, fx: 0.8, refl: 1, reflScale: 0.40, godray: 1, raysSteps: 18 };
      }
      return { key: q.key, label: q.label, ssaa: 1.15, maxW: 2560, dprMax: 1.5, shadow: 2048, particles: 0.9, aniso: 8, bloomLevels: 5, fx: 0.9, refl: 1, reflScale: 0.50, godray: 1, raysSteps: 24 };
    }

    setTheme(key) {
      if (!RP.THEMES[key]) key = 'golden';
      if (key === this.themeKey && this.theme) return;
      this.themeKey = key;
      const th = this.theme = RP.THEMES[key];
      this.fogColor = [lerp(th.skyHorizon[0], th.sunGlow[0], 0.22), lerp(th.skyHorizon[1], th.sunGlow[1], 0.22), lerp(th.skyHorizon[2], th.sunGlow[2], 0.22)];
      this._buildLut();
      if (this.shadow.size) this._ensureShadow(Math.min(this._effQuality().shadow, this.maxTex));
    }

    setQuality(key) {
      if (!RP.QUALITY[key]) key = 'high';
      if (key === this.qualityKey && this.scene) return;
      this.qualityKey = key;
      this.q = RP.QUALITY[key];
      this._perfLevel = 0; this._perfAccT = 0; this._perfFrames = 0;
      this._drsScale = 1.0; this._appliedDrs = 1.0; this._frameIdx = 0;
      this.resizeIfNeeded(true);
    }

    _destroyTargets() {
      const gl = this.gl;
      if (this.scene) {
        gl.deleteFramebuffer(this.scene.fbo); gl.deleteTexture(this.scene.tex); gl.deleteRenderbuffer(this.scene.depth);
        this.scene = null;
      }
      for (const b of this.bloom) { gl.deleteFramebuffer(b.fbo); gl.deleteTexture(b.tex); }
      this.bloom = [];
      if (this.refl && this.refl.fbo) {
        gl.deleteFramebuffer(this.refl.fbo); gl.deleteTexture(this.refl.tex); gl.deleteRenderbuffer(this.refl.depth);
        this.refl = { fbo: null, tex: null, depth: null, w: 0, h: 0 };
      }
      if (this.rays) { gl.deleteFramebuffer(this.rays.fbo); gl.deleteTexture(this.rays.tex); this.rays = null; }
    }

    resizeIfNeeded(force) {
      try { this._resize(force); }
      catch (e) {
        if (e && e.message === '__retry__') this._resize(true); else throw e;
      }
    }

    _resize(force) {
      const cv = this.canvas, gl = this.gl, q = this._effQuality();
      const cw0 = Math.max(64, cv.clientWidth || cv.width || 960), ch0 = Math.max(64, cv.clientHeight || cv.height || 540);
      const dpr = Math.max(1, Math.min(global.devicePixelRatio || 1, 3));
      if (!force && cw0 === this.cssW && ch0 === this.cssH && dpr === this.dpr) return;
      this.cssW = cw0; this.cssH = ch0; this.dpr = dpr;
      this._destroyTargets();
      const dprEff = Math.max(1, Math.min(dpr, q.dprMax));
      let cw = Math.round(cw0 * dprEff), ch = Math.round(ch0 * dprEff);
      if (cw > q.maxW) { ch = Math.max(1, Math.round(ch * q.maxW / cw)); cw = q.maxW; }
      cw = Math.min(cw, this.maxTex, this.maxVp[0]); ch = Math.min(ch, this.maxTex, this.maxVp[1]);
      cv.width = cw; cv.height = ch; this.canvasW = cw; this.canvasH = ch;
      const aspect = cw0 / ch0;
      const drs = this.isMobile ? clamp(this._drsScale || 1.0, 0.68, 1.0) : 1.0;
      this._appliedDrs = drs;
      let sw = Math.round(cw0 * dprEff * q.ssaa * drs), sh = Math.round(sw / aspect);
      const cap = Math.min(q.maxW, this.maxTex, this.maxVp[0]);
      if (sw > cap) { sh = Math.round(sh * cap / sw); sw = cap; }
      const capH = Math.min(this.maxTex, this.maxVp[1]);
      if (sh > capH) { sw = Math.round(sw * capH / sh); sh = capH; }
      sw = Math.max(64, sw); sh = Math.max(64, sh);
      this.sceneW = sw; this.sceneH = sh;

      // scene colour target
      const st = this._colorTarget(sw, sh);
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, sw, sh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.scene = { fbo: st.fbo, tex: st.tex, depth: rb };
      // bloom chain
      let bw = Math.max(2, Math.ceil(sw / 2)), bh = Math.max(2, Math.ceil(sh / 2));
      for (let i = 0; i < q.bloomLevels; i++) {
        const t = this._colorTarget(bw, bh);
        this.bloom.push({ fbo: t.fbo, tex: t.tex, w: bw, h: bh });
        bw = Math.max(2, Math.ceil(bw / 2)); bh = Math.max(2, Math.ceil(bh / 2));
      }
      // planar reflection target: the camera mirrored about the road plane (y = 0), rendered at reflScale
      const rs = q.reflScale || 0.5;
      const rw = Math.max(2, Math.ceil(sw * rs)), rh = Math.max(2, Math.ceil(sh * rs));
      const rt = this._colorTarget(rw, rh);
      const rrb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rrb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, rw, rh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rrb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.refl = { fbo: rt.fbo, tex: rt.tex, depth: rrb, w: rw, h: rh };
      // volumetric sun-shaft target (quarter resolution)
      const gw = Math.max(2, Math.ceil(sw / 4)), gh = Math.max(2, Math.ceil(sh / 4));
      const gt = this._colorTarget(gw, gh);
      this.rays = { fbo: gt.fbo, tex: gt.tex, w: gw, h: gh };
      this._ensureShadow(Math.min(q.shadow, this.maxTex));
    }

    _colorTarget(w, h) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        if (this.hdr) {
          // float targets unsupported: drop to 8-bit and rebuild once
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.deleteFramebuffer(fbo); gl.deleteTexture(tex);
          this.hdr = false; this.extCBF = null;
          this._destroyTargets();
          this.resizeIfNeeded(true);
          throw new Error('__retry__');
        }
        console.warn('Framebuffer incomplete:', status);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex };
    }

    _ensureShadow(size) {
      const gl = this.gl;
      if (this.shadow.size === size && this.shadow.fbo) return;
      if (this.shadow.fbo) { gl.deleteFramebuffer(this.shadow.fbo); gl.deleteTexture(this.shadow.tex); }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (st !== gl.FRAMEBUFFER_COMPLETE) console.warn('Shadow framebuffer incomplete:', st);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.shadow = { fbo, tex, size };
    }

    // ------------------------------------------------------------------ FX pools
    _initFx() {
      this.maxParts = 2400;
      this.parts = new Array(this.maxParts);
      for (let i = 0; i < this.maxParts; i++) this.parts[i] = { on: false };
      this.partCursor = 0;
      this.partBufA = new Float32Array(this.maxParts * 9);
      this.partBufB = new Float32Array(this.maxParts * 9);
      this.skidBuf = new Float32Array(SKID_SEGS * 6 * 9);
      this.skidCursor = 0; this.skidDirty = false;
      this.blobBuf = new Float32Array(MAX_CARS * 6 * 9);
      this.carFx = [];
      this.fxMeshA = createFxMesh(this.gl, this.maxParts);
      this.fxMeshB = createFxMesh(this.gl, this.maxParts);
      this.skidMesh = createFxMesh(this.gl, SKID_SEGS * 6);
      this.blobMesh = createFxMesh(this.gl, MAX_CARS * 6);
      // 6 lamps x 2 crossed fins x 2 triangles = 72 vertices
      this.beamMesh = createFxMesh(this.gl, 6 * 12);
      this.beamBuf = new Float32Array(6 * 12 * 9);
      this._uploadSkids(true);
    }

    clearFx() {
      for (const p of this.parts) p.on = false;
      this.skidBuf.fill(0); this.skidDirty = false; this.skidCursor = 0;
      this._uploadSkids(true);
      this.carFx = [];
    }

    _uploadSkids(all) {
      const gl = this.gl;
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skidMesh.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.skidBuf);
    }

    _spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a0, a1, add, grav, drag) {
      let slot = -1;
      for (let k = 0; k < 96; k++) {
        const i = (this.partCursor + k) % this.maxParts;
        if (!this.parts[i].on) { slot = i; this.partCursor = (i + 1) % this.maxParts; break; }
      }
      if (slot < 0) { slot = this.partCursor; this.partCursor = (this.partCursor + 1) % this.maxParts; }
      const p = this.parts[slot];
      p.on = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
      p.life = life; p.maxLife = life; p.s0 = s0; p.s1 = s1; p.r = r; p.g = g; p.b = b; p.a0 = a0; p.a1 = a1;
      p.add = add ? 1 : 0; p.grav = grav || 0; p.drag = drag || 0; p.size = s0; p.alpha = a0;
    }

    _addSkid(x0, z0, x1, z1, w, alpha) {
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 0.05 || len > 4.5) return;
      const nx = -dz / len * w * 0.5, nz = dx / len * w * 0.5, y = 0.05;
      const o = this.skidCursor * 54, b = this.skidBuf;
      const r = 0.012, g = 0.012, bl = 0.016;
      // p0L, p0R, p1R | p0L, p1R, p1L
      const v = [
        x0 - nx, y, z0 - nz, r, g, bl, alpha, 0, 0,
        x0 + nx, y, z0 + nz, r, g, bl, alpha, 1, 0,
        x1 + nx, y, z1 + nz, r, g, bl, alpha, 1, 1,
        x0 - nx, y, z0 - nz, r, g, bl, alpha, 0, 0,
        x1 + nx, y, z1 + nz, r, g, bl, alpha, 1, 1,
        x1 - nx, y, z1 - nz, r, g, bl, alpha, 0, 1
      ];
      for (let i = 0; i < 54; i++) b[o + i] = v[i];
      this.skidCursor = (this.skidCursor + 1) % SKID_SEGS;
      this.skidDirty = true;
    }

    _updateFx(state, dt) {
      const q = this.q, cars = state.cars || [];
      // ---- integrate live particles ----
      for (let i = 0; i < this.maxParts; i++) {
        const p = this.parts[i];
        if (!p.on) continue;
        p.life -= dt;
        if (p.life <= 0) { p.on = false; continue; }
        if (dt > 0) {
          p.vy += p.grav * dt;
          if (p.drag > 0) { const f = Math.exp(-p.drag * dt); p.vx *= f; p.vy *= f; p.vz *= f; }
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < 0.04) { p.y = 0.04; if (p.vy < 0) p.vy = 0; }
        }
        const t = 1 - p.life / p.maxLife;
        p.alpha = lerp(p.a0, p.a1, t);
        p.size = lerp(p.s0, p.s1, p.add ? 1 - (1 - t) * (1 - t) : Math.pow(t, 0.62));
      }
      // ---- car emitters ----
      if (dt <= 0 || state.menu || state.fxFreeze) return;
      const budget = this._effQuality().particles;
      for (let ci = 0; ci < cars.length && ci < MAX_CARS; ci++) {
        const car = cars[ci];
        let fx = this.carFx[ci];
        if (!fx || fx.id !== car) {
          fx = this.carFx[ci] = { id: car, prev: [null, null, null, null], smoke: 0, dust: 0, flame: 0, spark: 0, sparkCd: 0, spinAnim: 0 };
        }
        fx.sparkCd -= dt;
        const h = car.heading, c = Math.cos(h), s = Math.sin(h);
        // local (lx right, lz back) -> world
        const wpos = (lx, lz) => [car.x - s * lx - c * lz, car.z + c * lx - s * lz];
        const speed = car.speed || 0;
        const vx = car.vx || 0, vz = car.vz || 0;
        const drift = Math.abs(car.slipAngleR || 0);
        const spin = car.wheelSpin || 0;
        const lock = car.wheelLock || 0;
        const off = !!car.offTrack;

        fx.spinAnim += spin * Math.max(0, (car.throttleOut || 0) - 0.25) * 70 * dt + lock * 25 * dt;

        // skid marks (rear wheels, plus fronts on lockup)
        const laying = !off && speed > 4.5 && (lock > 0.35 || drift > 0.14 || spin > 0.3);
        const alpha = laying ? clamp(Math.max(lock * 0.52, drift * 1.7, spin * 0.5), 0.14, 0.62) : 0;
        const wheels = [[-0.845, 1.22, 0.27], [0.845, 1.22, 0.27], [-0.845, -1.5, 0.25], [0.845, -1.5, 0.25]];
        for (let wi = 0; wi < 4; wi++) {
          const front = wi >= 2;
          const emit = laying && (!front || lock > 0.5 || drift > 0.2);
          if (!emit) { fx.prev[wi] = null; continue; }
          const w = wpos(wheels[wi][0], wheels[wi][1]);
          const prev = fx.prev[wi];
          if (prev) this._addSkid(prev[0], prev[1], w[0], w[1], wheels[wi][2], alpha * (front ? 0.8 : 1));
          fx.prev[wi] = w;
        }

        // tyre smoke
        const smokeAmt = off ? 0 : clamp(Math.max(spin * 1.0, drift > 0.16 ? (drift - 0.13) * 4.5 : 0, lock * 0.6, (car.tcs && (car.throttleOut || 0) > 0.6 && speed < 26) ? 0.55 : 0), 0, 1.25) * clamp(speed / 7, 0, 1);
        fx.smoke += smokeAmt * 44 * budget * dt;
        let guard = 0;
        while (fx.smoke >= 1 && guard++ < 8) {
          fx.smoke -= 1;
          const side = Math.random() < 0.5 ? -1 : 1;
          const w = wpos(side * 0.845 + (Math.random() - 0.5) * 0.2, 1.22 + (Math.random() - 0.5) * 0.3);
          const shadeC = 0.36 + Math.random() * 0.12;
          this._spawn(w[0], 0.22 + Math.random() * 0.12, w[1],
            vx * 0.22 + (Math.random() - 0.5) * 1.8, 0.55 + Math.random() * 0.9, vz * 0.22 + (Math.random() - 0.5) * 1.8,
            1.0 + Math.random() * 0.75, 0.55 + Math.random() * 0.25, 2.6 + Math.random() * 1.3,
            shadeC, shadeC, shadeC * 1.03, 0.30 + smokeAmt * 0.14, 0.0, 0, 0.25, 1.4);
        }

        // gravel dust
        if (off && speed > 2.0) {
          fx.dust += clamp(speed / 9, 0, 1.6) * 48 * budget * dt;
          let g2 = 0;
          while (fx.dust >= 1 && g2++ < 6) {
            fx.dust -= 1;
            const side = Math.random() < 0.5 ? -1 : 1;
            const w = wpos(side * 0.845 + (Math.random() - 0.5) * 0.35, 1.22 + (Math.random() - 0.5) * 0.4);
            const tint = 0.78 + Math.random() * 0.3;
            this._spawn(w[0], 0.2, w[1],
              vx * 0.30 + (Math.random() - 0.5) * 2.2, 0.7 + Math.random() * 1.2, vz * 0.30 + (Math.random() - 0.5) * 2.2,
              1.0 + Math.random() * 0.8, 0.55 + Math.random() * 0.3, 2.8 + Math.random() * 1.6,
              0.30 * tint, 0.235 * tint, 0.155 * tint, 0.30, 0.0, 0, -0.15, 1.2);
          }
        }

        // boost exhaust flames
        const bfx = car.boostFx || 0;
        if (bfx > 0.06) {
          fx.flame += bfx * 105 * budget * dt;
          let g3 = 0;
          while (fx.flame >= 1 && g3++ < 8) {
            fx.flame -= 1;
            const side = Math.random() < 0.5 ? -1 : 1;
            const e = wpos(side * 0.24, 2.30);
            const hot = Math.random() < 0.45;
            this._spawn(e[0], 0.40, e[1],
              vx * 0.82 - c * (4 + Math.random() * 4) + (Math.random() - 0.5) * 0.6,
              (Math.random() - 0.3) * 0.5,
              vz * 0.82 - s * (4 + Math.random() * 4) + (Math.random() - 0.5) * 0.6,
              0.085 + Math.random() * 0.07, 0.20 + Math.random() * 0.08, 0.05,
              hot ? 0.55 : 2.6, hot ? 0.95 : 1.1, hot ? 2.4 : 0.35, 0.85, 0.0, 1, 0, 2.5);
          }
        }

        // wall / car impact sparks
        if ((car.wallImpact || 0) > 0.45 && fx.sparkCd <= 0) {
          fx.sparkCd = 0.1;
          const n = 16 + Math.floor((car.wallImpact || 0) * 14);
          for (let k = 0; k < n; k++) {
            const side = Math.random() < 0.5 ? -1 : 1;
            const e = wpos(side * 0.92, -0.6 + Math.random() * 1.6);
            this._spawn(e[0], 0.35 + Math.random() * 0.3, e[1],
              vx * 0.55 + (Math.random() - 0.5) * 9, 0.6 + Math.random() * 3.8, vz * 0.55 + (Math.random() - 0.5) * 9,
              0.22 + Math.random() * 0.3, 0.085 + Math.random() * 0.05, 0.02,
              3.4, 1.7, 0.45, 1.0, 0.0, 1, -13, 0.8);
          }
        }
      }
    }

    // ------------------------------------------------------------------ camera
    _updateCamera(state, dt) {
      const car = state.player || (state.cars && state.cars[0]);
      if (!car) return;
      const cam = this.cam;
      if (state.camSnap) { cam.snap = true; state.camSnap = false; }
      const menu = !!state.menu;
      const mode = menu ? 'menu' : (state.camMode || 'chase');
      const h = car.heading, fx = Math.cos(h), fz = Math.sin(h), rx = -fz, rz = fx;
      const spd = Math.abs(car.speed || 0), boost = car.boostFx || 0;
      let px, py, pz, tx, ty, tz, fovT;

      if (mode === 'menu' || mode === 'orbit') {
        const isMenu = mode === 'menu';
        cam.orbit += dt * (isMenu ? 0.12 : 0.24);
        const ang = (state.orbitAngle !== undefined ? state.orbitAngle : cam.orbit);
        const ca = Math.cos(ang), sa = Math.sin(ang);
        let r, hgt, offs;
        if (isMenu) {
          // adaptive showroom framing: works cleanly in both landscape and portrait
          const cw = this.cssW || 1600, chh = this.cssH || 900, cAsp = cw / Math.max(1, chh);
          const tV = Math.tan(35 * Math.PI / 360);
          if (cAsp < 1.05) {
            r = clamp(3.1 / (0.86 * tV * cAsp), 8.2, 16.5);
            hgt = 1.45 + r * 0.095 + 0.08 * Math.sin(ang * 0.7 + 0.4);
            offs = 0;
          } else {
            const leftFrac = cw < 980 ? 0.578 : (cw < 1200 ? 0.525 : 0.475);
            const rightFrac = cw < 980 ? 0.962 : 0.935;
            const cxN = (leftFrac + rightFrac) - 1, hwN = (rightFrac - leftFrac);
            r = clamp(2.72 / (hwN * tV * cAsp), 7.6, 14.2);
            hgt = 1.12 + r * 0.082 + 0.09 * Math.sin(ang * 0.7 + 0.4);
            offs = cxN * r * tV * cAsp * (state.menuOffset !== undefined ? state.menuOffset : 1);
          }
        } else {
          r = 7.8; hgt = 2.35; offs = 0;
        }
        // orbit angle is relative to the car's heading: 0 = directly ahead of the nose
        px = car.x + (fx * ca + rx * sa) * r;
        pz = car.z + (fz * ca + rz * sa) * r;
        py = hgt;
        // camera right vector; in the showroom the car is framed right of centre, clear of the setup panel
        let dfx = car.x - px, dfz = car.z - pz; const dl = Math.hypot(dfx, dfz) || 1; dfx /= dl; dfz /= dl;
        const crx = -dfz, crz = dfx;
        tx = car.x - crx * offs; tz = car.z - crz * offs; ty = isMenu ? 0.56 : 0.72;
        fovT = isMenu ? 35 : 48;
        cam.snap = true;
      } else if (mode === 'hood') {
        px = car.x + fx * 0.88; py = 1.10; pz = car.z + fz * 0.88;
        const st = (car.steerNorm || 0) * 1.1;
        tx = car.x + fx * 34 + rx * st; ty = 0.86; tz = car.z + fz * 34 + rz * st;
        fovT = 64 + spd * 0.085 + boost * 7;
        cam.heading = h;
        cam.snap = true;
      } else {
        if (cam.snap || cam.mode !== mode) {
          cam.heading = h; cam.snap = false;
          cam.x = car.x; cam.z = car.z; cam.fov = mode === 'wide' ? 62 : 56;
        }
        // smooth camera heading toward the car heading (handles spins gracefully)
        cam.heading += angleDiff(h, cam.heading) * (1 - Math.exp(-5.2 * dt));
        const ch = cam.heading, cfx = Math.cos(ch), cfz = Math.sin(ch);
        const wide = mode === 'wide';
        let dist, height, ahead, lookY, fovBase;
        if (wide) { dist = 10.4 + spd * 0.022 + boost * 0.7; height = 3.45 + spd * 0.004; ahead = 3.6; lookY = 0.82; fovBase = 60; }
        else { dist = 6.35 + spd * 0.024 + boost * 0.55; height = 2.18 + spd * 0.006; ahead = 3.2; lookY = 0.92; fovBase = 56; }
        px = car.x - cfx * dist; pz = car.z - cfz * dist; py = height;
        tx = car.x + cfx * ahead; tz = car.z + cfz * ahead; ty = lookY;
        fovT = fovBase + spd * 0.11 + boost * 7.5;
        if (cam.mode !== mode) cam.fov = fovT;
        cam.x = car.x; cam.z = car.z; // remember for teleport detection (not used as smoothed pos)
      }
      cam.mode = mode;
      if (mode !== 'hood') cam.fov = damp(cam.fov, fovT, 4.5, dt);

      // impact shake
      if (!menu) {
        const wi = (car.wallImpact || 0), ci = (car.carImpact || 0), hit = Math.max(wi, ci);
        if (hit > 0.4) cam.shake = Math.max(cam.shake, clamp(hit, 0, 1) * 0.30);
        cam.shake *= Math.exp(-5.5 * dt);
        const t = this.time;
        const sh = cam.shake + (spd > 30 ? 0.0045 * Math.pow(clamp(spd / 82, 0, 1), 2) : 0);
        const ox = (Math.sin(t * 53.1) + Math.sin(t * 31.7 + 1.3)) * sh;
        const oy = (Math.sin(t * 47.3 + 0.7) + Math.sin(t * 71.9)) * sh * 0.8;
        const oz = Math.sin(t * 39.7 + 2.1) * sh;
        px += ox; py += oy; pz += oz; tx += ox * 0.6; ty += oy * 0.6; tz += oz * 0.6;
      }
      this.camPos[0] = px; this.camPos[1] = py; this.camPos[2] = pz;
      const aspect = this.sceneW / Math.max(1, this.sceneH);
      this._eye[0] = px; this._eye[1] = py; this._eye[2] = pz;
      this._tgt[0] = tx; this._tgt[1] = ty; this._tgt[2] = tz;
      M4.lookAtOut(this._mView, this._eye, this._tgt, this._up);
      M4.perspectiveOut(this._mProj, cam.fov * Math.PI / 180, aspect, 0.1, 5200);
      M4.mulOut(this._mViewProj, this._mProj, this._mView);
      this.viewProj = this._mViewProj;
      // mirrored camera for the planar reflection (mirror about the road plane y = 0)
      this._rEye[0] = px; this._rEye[1] = -py; this._rEye[2] = pz;
      this._rTgt[0] = tx; this._rTgt[1] = -ty; this._rTgt[2] = tz;
      this.reflCamPos = this._rEye;
      M4.lookAtOut(this._mReflView, this._rEye, this._rTgt, this._rUp);
      M4.mulOut(this._mReflVP, this._mProj, this._mReflView);
      this.reflVP = this._mReflVP;
    }

    _updateShadowVP(focus) {
      const th = this.theme, L = th.sunDir, R = th.shadowRange, size = this.shadow.size;
      this._lEye[0] = focus[0] + L[0] * 170; this._lEye[1] = L[1] * 170; this._lEye[2] = focus[2] + L[2] * 170;
      this._lTgt[0] = focus[0]; this._lTgt[1] = 0; this._lTgt[2] = focus[2];
      const lv = M4.lookAtOut(this._mLightView, this._lEye, this._lTgt, this._up);
      const texel = 2 * R / size;
      const px = lv[0] * focus[0] + lv[8] * focus[2] + lv[12];
      const py = lv[1] * focus[0] + lv[9] * focus[2] + lv[13];
      lv[12] += Math.round(px / texel) * texel - px;
      lv[13] += Math.round(py / texel) * texel - py;
      const proj = M4.orthoOut(this._mLightProj, -R, R, -R, R, 12, 330);
      M4.mulOut(this._mLightVP, proj, lv);
      this.lightVP = this._mLightVP;
    }

    _updateLamps(cars) {
      this.lampPow.fill(0);
      const on = this.theme.headlamp;
      if (on <= 0.001) return;
      let i = 0;
      for (const car of cars) {
        if (i >= 6) break;
        const h = car.heading, c = Math.cos(h), s = Math.sin(h);
        this.lampPos[i * 3] = car.x + c * 2.15; this.lampPos[i * 3 + 1] = 0.62; this.lampPos[i * 3 + 2] = car.z + s * 2.15;
        const dl = Math.hypot(1, 0.24);
        this.lampDir[i * 3] = c / dl; this.lampDir[i * 3 + 1] = -0.24 / dl; this.lampDir[i * 3 + 2] = s / dl;
        this.lampPow[i] = on * (car.headlights === false ? 0 : 1);
        i++;
      }
    }

    _updatePods(state) {
      const gl = this.gl, pods = this.world.pods;
      const lights = state.lights || { on: 0, green: false };
      const sig = (lights.on | 0) + '|' + (lights.green ? 1 : 0) + '|' + (lights.blink ? 1 : 0);
      if (sig === this.podSig && this.podMesh) return;
      this.podSig = sig;
      const mb = new global.GL.MeshBuilder();
      for (let i = 0; i < pods.length; i++) {
        const lit = i < (lights.on | 0);
        const c = lit ? (lights.green ? [0.05, 1.0, 0.22] : [1.0, 0.03, 0.015]) : [0.025, 0.026, 0.03];
        const m = lit ? [0.4, 0, 2.6, 0] : [0.3, 0, 0, 0];
        mb.addSphere(pods[i], 0.30, 14, 10, c, m);
        // hood ring
        mb.addBox(pods[i], [0.72, 0.72, 0.26], [0.02, 0.022, 0.026], [0.5, 0.4, 0, 0]);
      }
      if (this.podMesh) { gl.deleteVertexArray(this.podMesh.vao); gl.deleteBuffer(this.podMesh.vbo); gl.deleteBuffer(this.podMesh.ibo); }
      this.podMesh = mb.build(gl);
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
      const th = this.theme, u = this._uAtmo;
      u.uCamPos = this.camPos; u.uSunDir = th.sunDir; u.uSunLight = th.sunLight; u.uSkyZenith = th.skyZenith;
      u.uSkyHorizon = th.skyHorizon; u.uSkyGround = th.skyGround; u.uSunGlow = th.sunGlow; u.uFogColor = this.fogColor;
      u.uFogDensity = th.fogDensity; u.uAmbientSky = th.ambientSky; u.uAmbientGround = th.ambientGround;
      u.uTime = this.time;
      return u;
    }
    _shadowU() {
      const u = this._uShadow;
      u.uShadowMap = 1; u.uLightVP = this.lightVP; u.uShadowTexel = 1 / this.shadow.size; u.uShadowOn = 1;
      return u;
    }
    _lampU() {
      const u = this._uLamp;
      u.uLampPos = this.lampPos; u.uLampDir = this.lampDir; u.uLampPow = this.lampPow;
      return u;
    }

    _sunScreenU() {
      const th = this.theme, sun = th.sunDir, m = this.viewProj, out = this._sunScreen;
      const x = this.camPos[0] + sun[0] * 1000, y = this.camPos[1] + sun[1] * 1000, z = this.camPos[2] + sun[2] * 1000;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= 0.001) { out[0] = 0.5; out[1] = 0.5; out[2] = 0; return out; }
      const nx = cx / cw, ny = cy / cw;
      const edge = 1 - Math.max(Math.abs(nx), Math.abs(ny));
      const inten = th.flare * clamp(edge * 3.2, 0, 1) * (sun[1] > -0.04 ? 1 : 0);
      out[0] = nx * 0.5 + 0.5; out[1] = ny * 0.5 + 0.5; out[2] = inten;
      return out;
    }

    // ------------------------------------------------------------------ car transforms
    _carBase(car) {
      const h = car.heading, c = Math.cos(h), s = Math.sin(h);
      const r = this._basisR, b = this._basisB, p = this._basisP;
      r[0] = -s; r[1] = 0; r[2] = c;
      b[0] = -c; b[1] = 0; b[2] = -s;
      p[0] = car.x; p[1] = 0; p[2] = car.z;
      return M4.fromBasisOut(this._mCarBase, r, this._basisU, b, p);
    }
    _carBody(car) {
      const base = this._carBase(car);
      const roll = clamp((car.aySmooth || 0) * 0.0115, -0.058, 0.058);
      const pitch = clamp((car.axSmooth || 0) * 0.0075, -0.042, 0.032);
      if (Math.abs(roll) < 0.0005 && Math.abs(pitch) < 0.0005) return base;
      M4.rotXOut(this._mRotX, pitch);
      M4.rotZOut(this._mRotZ, roll);
      M4.mulOut(this._mWheelTmp, this._mRotX, this._mRotZ);
      return M4.mulOut(this._mCarBody, base, this._mWheelTmp);
    }

    _fxState(car) {
      return car.__fx || null;
    }

    _carWheelSpin(car) {
      // recover the per-car spin accumulator from the particle emitter state
      const cars = this._lastCars || [];
      const i = cars.indexOf(car);
      const fx = i >= 0 ? this.carFx[i] : null;
      return fx ? fx.spinAnim : 0;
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
        gl.bindVertexArray(g.mesh.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, g.mesh.count, gl.UNSIGNED_INT, 0, g.mesh.instances);
        this.stats.draws++; this.stats.tris += g.mesh.triCount;
      }
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uLightVP, false, this.lightVP);
      const maxDist2 = (this.theme.shadowRange + 8) * (this.theme.shadowRange + 8);
      for (const car of cars) {
        const dx = car.x - focus[0], dz = car.z - focus[2];
        if (dx * dx + dz * dz > maxDist2) continue;
        const cm = this.carMeshes[car.carModel | 0] || this.car;
        gl.uniformMatrix4fv(p.u.uModel, false, this._carBase(car));
        for (const part of cm.parts) {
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
      this._setU(pr, atmo);
      this._setU(pr, {
        uInvViewProj: M4.invertOut(this._mInvVP, this.viewProj), uTime: this.time,
        uCloudLit: th.cloudLit, uCloudDark: th.cloudDark, uCloudCover: th.cloudCover, uCloudScale: th.cloudScale,
        uCloudSpeed: th.cloudSpeed, uStars: th.stars, uSunDisc: th.sunDisc
      });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);

      // ---- terrain (PBR grass / soil detail) ----
      pr = p.terrain; gl.useProgram(pr.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white);
      this._setU(pr, atmo); this._setU(pr, shU); this._setU(pr, lampU);
      gl.uniformMatrix4fv(pr.u.uViewProj, false, this.viewProj);
      gl.uniform1f(pr.u.uTime, this.time);
      gl.uniform1i(pr.u.uPbr, TU_PBR);
      gl.bindVertexArray(this.world.terrain.vao);
      gl.drawElements(gl.TRIANGLES, this.world.terrain.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.terrain.triCount;

      // ---- ocean ----
      pr = p.ocean; gl.useProgram(pr.prog);
      this._setU(pr, atmo);
      gl.uniformMatrix4fv(pr.u.uViewProj, false, this.viewProj);
      gl.uniform1f(pr.u.uTime, this.time);
      gl.bindVertexArray(this.world.ocean.vao);
      gl.drawElements(gl.TRIANGLES, this.world.ocean.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++;

      // ---- mountains ----
      pr = p.mountain; gl.useProgram(pr.prog);
      this._setU(pr, atmo);
      gl.uniformMatrix4fv(pr.u.uViewProj, false, this.viewProj);
      gl.bindVertexArray(this.world.mountains.vao);
      gl.drawElements(gl.TRIANGLES, this.world.mountains.count, gl.UNSIGNED_INT, 0);
      this.stats.draws++; this.stats.tris += this.world.mountains.triCount;

      // ---- world program: road (PBR + planar reflection), runoff, props (PBR concrete), start pods ----
      pr = p.world; gl.useProgram(pr.prog);
      const reflOn = (this.q.refl && this.refl.fbo && this._perfLevel < 2) ? 1 : 0;
      this._setU(pr, atmo); this._setU(pr, shU); this._setU(pr, lampU);
      this._setU(pr, {
        uViewProj: this.viewProj, uBaseColor: [1, 1, 1], uMetallicBias: 0, uRoughnessBias: 0,
        uAtlas: TU_ATLAS, uTime: this.time, uNightLights: th.nightLights, uTrackLength: this.track.length,
        uPbr: TU_PBR, uRefl: TU_REFL, uReflVP: this.reflVP, uReflOn: reflOn,
        uWetness: th.wetness !== undefined ? th.wetness : 0.5,
        uReflStrength: th.reflStrength !== undefined ? th.reflStrength : 0.85
      });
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

      // ---- instanced props: trees, shrubs, crowd, tyre walls ----
      this._drawInstanced(this.viewProj, atmo, th, true);

      // ---- cars ----
      this._drawCars(cars, atmo, shU);

      // ---- volumetric headlamp beams (twilight) ----
      this._drawBeams();

      // ---- decals & particles ----
      this._drawDecals(cars);
      this._drawParticles();

      gl.bindVertexArray(null);
    }

    _drawInstanced(vp, atmo, th, countStats) {
      const gl = this.gl, pr = this.p.inst, groups = this.world.instanced;
      if (!groups || !groups.length) return;
      gl.useProgram(pr.prog);
      this._setU(pr, atmo); this._setU(pr, this._shadowU());
      gl.uniformMatrix4fv(pr.u.uViewProj, false, vp);
      gl.uniform1f(pr.u.uTime, this.time);
      gl.uniform1f(pr.u.uNightLights, th.nightLights);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
      for (const g of groups) {
        gl.bindVertexArray(g.mesh.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, g.mesh.count, gl.UNSIGNED_INT, 0, g.mesh.instances);
        if (countStats) { this.stats.draws++; this.stats.tris += g.mesh.triCount; }
      }
    }

    // Planar reflection pass: render sky, mountains, props, instanced props and cars from the camera mirrored about y = 0
    _drawReflection(state, cars) {
      const gl = this.gl, th = this.theme, p = this.p, rf = this.refl;
      if (!this.q.refl || !rf || !rf.fbo || this._perfLevel >= 2) return;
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
      this._setU(pr, reflAtmo);
      this._setU(pr, {
        uInvViewProj: M4.invertOut(this._mReflInvVP, this.reflVP), uTime: this.time,
        uCloudLit: th.cloudLit, uCloudDark: th.cloudDark, uCloudCover: th.cloudCover, uCloudScale: th.cloudScale,
        uCloudSpeed: th.cloudSpeed, uStars: th.stars, uSunDisc: th.sunDisc
      });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);

      // mountains across the bay
      pr = p.mountain; gl.useProgram(pr.prog);
      this._setU(pr, reflAtmo);
      gl.uniformMatrix4fv(pr.u.uViewProj, false, this.reflVP);
      gl.bindVertexArray(this.world.mountains.vao);
      gl.drawElements(gl.TRIANGLES, this.world.mountains.count, gl.UNSIGNED_INT, 0);

      // static props (stands, pit building, gantry, boards, barriers)
      pr = p.world; gl.useProgram(pr.prog);
      this._setU(pr, reflAtmo); this._setU(pr, shU);
      this._setU(pr, {
        uViewProj: this.reflVP, uBaseColor: [1, 1, 1], uMetallicBias: 0, uRoughnessBias: 0,
        uAtlas: TU_ATLAS, uPbr: TU_PBR, uTime: this.time, uNightLights: th.nightLights, uTrackLength: this.track.length,
        uRefl: TU_REFL, uReflVP: IDENT, uReflOn: 0, uWetness: 0, uReflStrength: 0
      });
      gl.uniform1i(pr.u.uMode, 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.bindVertexArray(this.world.world.vao);
      gl.drawElements(gl.TRIANGLES, this.world.world.count, gl.UNSIGNED_INT, 0);
      if (this.podMesh) {
        gl.bindVertexArray(this.podMesh.vao);
        gl.drawElements(gl.TRIANGLES, this.podMesh.count, gl.UNSIGNED_INT, 0);
      }

      // instanced props (trees, crowd, tyres) — skip on mobile in the blurry road reflection pass
      if (!this.isMobile) this._drawInstanced(this.reflVP, reflAtmo, th, false);

      // cars: bodywork only (wheels stay out of the reflection to keep the pass light)
      this._drawCars(cars, reflAtmo, shU, this.reflVP, true);

      gl.bindVertexArray(null);
    }

    _drawCars(cars, atmo, shU, vp, bodyOnly) {
      const gl = this.gl, p = this.p.car, th = this.theme;
      const count = !bodyOnly;
      gl.useProgram(p.prog);
      this._setU(p, atmo); this._setU(p, shU);
      gl.uniformMatrix4fv(p.u.uViewProj, false, vp || this.viewProj);
      gl.uniform1i(p.u.uShadowMap, TU_SHADOW);
      gl.uniform1i(p.u.uPbr, TU_PBR);
      gl.uniform1f(p.u.uCarNight, th.nightLights);
      gl.uniform1f(p.u.uShadowStrength, 1.0);
      gl.uniform1f(p.u.uWetness, th.wetness !== undefined ? th.wetness : 0.5);
      const cp = this._uCarPaint;
      for (let ci = 0; ci < cars.length; ci++) {
        const car = cars[ci];
        const cm = this.carMeshes[car.carModel | 0] || this.car;
        const livIdx = ((car.colorSet | 0) % LIV.length + LIV.length) % LIV.length;
        const liv = LIV[livIdx];
        const metal = METALS[((car.colorSet | 0) % METALS.length + METALS.length) % METALS.length];
        const brake = clamp(0.42 + (car.brakeOut || 0) * 2.4 + (car.braking ? 0.5 : 0), 0.35, 3.4);
        const head = th.headLight * (car.isPlayer ? 1.15 : 1.0);
        cp.uPaintA = liv.a; cp.uPaintB = liv.b; cp.uPaintC = liv.c; cp.uMetalColor = metal;
        cp.uBrakeLight = brake; cp.uHeadLight = head; cp.uLiveryId = livIdx;
        this._setU(p, cp);
        const base = this._carBase(car);
        const body = this._carBody(car);
        gl.uniformMatrix4fv(p.u.uModel, false, body);
        for (const part of cm.parts) {
          gl.uniform1i(p.u.uMatId, part.matId);
          gl.bindVertexArray(part.mesh.vao);
          gl.drawElements(gl.TRIANGLES, part.mesh.count, gl.UNSIGNED_INT, 0);
          if (count) { this.stats.draws++; this.stats.tris += part.mesh.triCount; }
        }
        if (bodyOnly) continue;
        // wheels
        const steer = car.frontWheelAngle || 0;
        const spin = -(car.wheelRot || 0) - this._carWheelSpin(car);
        for (let wi = 0; wi < 4; wi++) {
          const wx = (wi & 1) ? 0.845 : -0.845;
          const front = wi < 2;
          const wz = front ? -1.50 : 1.22;
          const set = front ? cm.wheelF : cm.wheelR;
          M4.translationOut(this._mWheelT, wx, 0.355, wz);
          M4.rotXOut(this._mRotX, spin);
          if (front) {
            M4.rotYOut(this._mRotY, -steer);
            M4.mulOut(this._mWheelR, this._mRotY, this._mRotX);
          } else {
            this._mWheelR.set(this._mRotX);
          }
          M4.mulOut(this._mWheelTmp, this._mWheelT, this._mWheelR);
          const m = M4.mulOut(this._mWheelModel, base, this._mWheelTmp);
          gl.uniformMatrix4fv(p.u.uModel, false, m);
          for (const part of set) {
            gl.uniform1i(p.u.uMatId, part.matId);
            gl.bindVertexArray(part.mesh.vao);
            gl.drawElements(gl.TRIANGLES, part.mesh.count, gl.UNSIGNED_INT, 0);
            this.stats.draws++; this.stats.tris += part.mesh.triCount;
          }
        }
      }
      gl.bindVertexArray(null);
    }
    
    // Additive volumetric headlamp cones (twilight): two crossed camera-facing fins per lamp
    _drawBeams() {
      const gl = this.gl, th = this.theme;
      if ((th.beam || 0) <= 0.001) return;
      let any = false;
      for (let i = 0; i < 6; i++) if (this.lampPow[i] > 0.001) { any = true; break; }
      if (!any) return;
      const B = this.beamBuf, cam = this.camPos;
      let n = 0;
      const push = (p, r, g, b, u, v) => {
        const o = n * 9; B[o] = p[0]; B[o + 1] = p[1]; B[o + 2] = p[2];
        B[o + 3] = r; B[o + 4] = g; B[o + 5] = b; B[o + 6] = 0; B[o + 7] = u; B[o + 8] = v; n++;
      };
      const LEN = 22.0, W0 = 0.10, W1 = 2.05;
      for (let i = 0; i < 6; i++) {
        const pw = this.lampPow[i];
        if (pw <= 0.001) continue;
        const P = [this.lampPos[i * 3], this.lampPos[i * 3 + 1], this.lampPos[i * 3 + 2]];
        const D = [this.lampDir[i * 3], this.lampDir[i * 3 + 1], this.lampDir[i * 3 + 2]];
        const tc = [cam[0] - P[0], cam[1] - P[1], cam[2] - P[2]];
        let s1 = [D[1] * tc[2] - D[2] * tc[1], D[2] * tc[0] - D[0] * tc[2], D[0] * tc[1] - D[1] * tc[0]];
        let l = Math.hypot(s1[0], s1[1], s1[2]) || 1; s1 = [s1[0] / l, s1[1] / l, s1[2] / l];
        let s2 = [D[1] * s1[2] - D[2] * s1[1], D[2] * s1[0] - D[0] * s1[2], D[0] * s1[1] - D[1] * s1[0]];
        l = Math.hypot(s2[0], s2[1], s2[2]) || 1; s2 = [s2[0] / l, s2[1] / l, s2[2] / l];
        const A = [P[0] + D[0] * 0.15, P[1] + D[1] * 0.15, P[2] + D[2] * 0.15];
        const E = [P[0] + D[0] * LEN, P[1] + D[1] * LEN, P[2] + D[2] * LEN];
        const inten = (th.beam || 0) * pw * 0.26;
        const r = inten, g = 0.82 * inten, b = 0.58 * inten;
        for (const S of [s1, s2]) {
          const a0 = [A[0] - S[0] * W0, A[1] - S[1] * W0, A[2] - S[2] * W0];
          const a1 = [A[0] + S[0] * W0, A[1] + S[1] * W0, A[2] + S[2] * W0];
          const b0 = [E[0] - S[0] * W1, E[1] - S[1] * W1, E[2] - S[2] * W1];
          const b1 = [E[0] + S[0] * W1, E[1] + S[1] * W1, E[2] + S[2] * W1];
          push(a0, r, g, b, 0, 0); push(a1, r, g, b, 1, 0); push(b1, r, g, b, 1, 1);
          push(a0, r, g, b, 0, 0); push(b1, r, g, b, 1, 1); push(b0, r, g, b, 0, 1);
        }
      }
      if (!n) return;
      const pr = this.p.beam;
      gl.useProgram(pr.prog);
      this._setU(pr, { uViewProj: this.viewProj, uCamPos: this.camPos });
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
      gl.bindVertexArray(this.beamMesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.beamMesh.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, B.subarray(0, n * 9));
      gl.drawArrays(gl.TRIANGLES, 0, n);
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.bindVertexArray(null);
    }

    // Volumetric sun shafts: radial light march from the sun's screen position over the HDR scene
    _godrays(sun) {
      const gl = this.gl, rf = this.rays, th = this.theme, pr = this.p.godray;
      if (!rf) return;
      const eq = this._effQuality();
      const active = !!eq.godray && this._perfLevel < 1 && (th.godray || 0) > 0.001 && sun[2] > 0.001;
      gl.bindFramebuffer(gl.FRAMEBUFFER, rf.fbo);
      gl.viewport(0, 0, rf.w, rf.h);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false);
      if (!active) {
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return;
      }
      gl.useProgram(pr.prog);
      // detach the ray target from any texture unit before rendering into it (no feedback loop)
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.uniform1i(pr.u.uTex, 0);
      gl.uniform2f(pr.u.uSun, clamp(sun[0], 0.06, 0.94), clamp(sun[1], 0.05, 0.95));
      gl.uniform1f(pr.u.uAspect, rf.w / rf.h);
      gl.uniform1f(pr.u.uStrength, (th.godray || 0) * (0.45 + 0.55 * Math.min(1, sun[2] * 1.5)));
      gl.uniform1f(pr.u.uSteps, eq.raysSteps || 20);
      gl.uniform1f(pr.u.uThreshold, th.godrayThreshold !== undefined ? th.godrayThreshold : 0.95);
      gl.uniform1f(pr.u.uTime, this.time);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _drawDecals(cars) {
      const gl = this.gl, p = this.p.decal;
      gl.useProgram(p.prog);
      this._setU(p, { uViewProj: this.viewProj });
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1.5, -3.0);

      // contact (blob) shadows
      const b = this.blobBuf; let n = 0;
      const y = 0.052;
      for (let ci = 0; ci < cars.length && ci < MAX_CARS; ci++) {
        const car = cars[ci], h = car.heading, c = Math.cos(h), s = Math.sin(h);
        const fx = c, fz = s, rx = -s, rz = c;
        const hw = 1.32, hl = 2.78;
        const pt = (sl, sf) => [car.x + rx * sl * hw + fx * sf * hl, y, car.z + rz * sl * hw + fz * sf * hl];
        const corners = [pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1)];
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
        const order = [0, 1, 2, 0, 2, 3];
        for (const k of order) {
          const o = n * 9; n++;
          b[o] = corners[k][0]; b[o + 1] = corners[k][1]; b[o + 2] = corners[k][2];
          b[o + 3] = 0; b[o + 4] = 0; b[o + 5] = 0.004; b[o + 6] = 0.62;
          b[o + 7] = uvs[k][0]; b[o + 8] = uvs[k][1];
        }
      }
      if (n > 0) {
        gl.uniform1f(p.u.uSkid, 0);
        gl.bindVertexArray(this.blobMesh.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.blobMesh.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.subarray(0, n * 9));
        gl.drawArrays(gl.TRIANGLES, 0, n);
      }
      // skid marks
      if (this.skidDirty) { this._uploadSkids(); this.skidDirty = false; }
      gl.uniform1f(p.u.uSkid, 1);
      gl.bindVertexArray(this.skidMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, SKID_SEGS * 6);

      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.bindVertexArray(null);
    }

    _drawParticles() {
      const gl = this.gl, A = this.partBufA, B = this.partBufB;
      let n = 0, m = 0;
      for (let i = 0; i < this.maxParts; i++) {
        const p = this.parts[i]; if (!p.on) continue;
        if (p.add) {
          const o = m * 9; m++;
          B[o] = p.x; B[o + 1] = p.y; B[o + 2] = p.z;
          B[o + 3] = p.r; B[o + 4] = p.g; B[o + 5] = p.b; B[o + 6] = p.alpha;
          B[o + 7] = p.size; B[o + 8] = 0;
        } else {
          const o = n * 9; n++;
          A[o] = p.x; A[o + 1] = p.y; A[o + 2] = p.z;
          A[o + 3] = p.r; A[o + 4] = p.g; A[o + 5] = p.b; A[o + 6] = p.alpha;
          A[o + 7] = p.size; A[o + 8] = 0;
        }
      }
      if (n === 0 && m === 0) return;
      const pr = this.p.particle;
      gl.useProgram(pr.prog);
      this._setU(pr, { uViewProj: this.viewProj, uViewport: [this.sceneW, this.sceneH] });
      gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
      if (n > 0) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(this.fxMeshA.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.fxMeshA.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, A.subarray(0, n * 9));
        gl.drawArrays(gl.POINTS, 0, n);
      }
      if (m > 0) {
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(this.fxMeshB.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.fxMeshB.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, B.subarray(0, m * 9));
        gl.drawArrays(gl.POINTS, 0, m);
      }
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.bindVertexArray(null);
    }

    _bloom() {
      const gl = this.gl, chain = this.bloom, th = this.theme;
      if (!chain.length) return;
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false);
      let pr = this.p.bloomDown;
      gl.useProgram(pr.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      // downsample chain: scene -> bloom[0], bloom[i-1] -> bloom[i]
      for (let i = 0; i < chain.length; i++) {
        const dst = chain[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.uniform1i(pr.u.uTex, 0);
        if (i === 0) {
          gl.uniform2f(pr.u.uTexel, 1 / this.sceneW, 1 / this.sceneH);
          gl.uniform1f(pr.u.uFirst, 1); gl.uniform1f(pr.u.uThreshold, th.bloomThreshold);
        } else {
          const src = chain[i - 1];
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
          gl.uniform2f(pr.u.uTexel, 1 / src.w, 1 / src.h);
          gl.uniform1f(pr.u.uFirst, 0); gl.uniform1f(pr.u.uThreshold, 0);
        }
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      // upsample chain: additively accumulate each blurred level into the next larger one.
      // (uBase is bound to a dummy white texture with weight 0 so the destination target is never sampled while attached.)
      pr = this.p.bloomUp;
      gl.useProgram(pr.prog);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.uniform1i(pr.u.uLow, 0); gl.uniform1i(pr.u.uBase, 1);
      gl.uniform1f(pr.u.uLowWeight, 1.0); gl.uniform1f(pr.u.uBaseWeight, 0.0);
      for (let i = chain.length - 2; i >= 0; i--) {
        const dst = chain[i], low = chain[i + 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, low.tex);
        gl.uniform2f(pr.u.uLowTexel, 1 / low.w, 1 / low.h);
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE1);
    }

    _composite(state) {
      const gl = this.gl, th = this.theme, pr = this.p.composite;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvasW, this.canvasH);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
      gl.useProgram(pr.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.bloom.length ? this.bloom[0].tex : this.scene.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.rays ? this.rays.tex : this.white);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      const car = state.player || (state.cars && state.cars[0]) || null;
      let speedBlur = 0, boostFx = 0;
      if (car && !state.menu) {
        const sp = clamp(Math.abs(car.speed || 0) / 82, 0, 1);
        speedBlur = Math.pow(sp, 1.6) * 0.62 + (car.boostFx || 0) * 0.38;
        boostFx = car.boostFx || 0;
        if (state.paused) { speedBlur *= 0.3; }
      }
      const raysOn = (this.q.godray && this.rays && this._perfLevel < 1) ? 1.0 : 0.0;
      const lutOn = this.lutTex ? 1.0 : 0.0;
      const uc = this._uComp;
      uc.uScene = 0; uc.uBloom = 1; uc.uRays = TU_RAYS; uc.uLUT = TU_LUT;
      uc.uRaysStrength = raysOn; uc.uLutOn = lutOn;
      uc.uResolution = [this.sceneW, this.sceneH]; uc.uTime = this.time;
      uc.uExposure = th.exposure; uc.uSpeedBlur = speedBlur; uc.uBoost = boostFx; uc.uBloomStrength = th.bloom;
      uc.uSaturation = th.saturation; uc.uContrast = th.contrast; uc.uVignette = th.vignette;
      uc.uFade = state.fade !== undefined ? state.fade : 1; uc.uGrain = th.grain;
      uc.uShadowTint = th.shadowTint; uc.uHighlightTint = th.highlightTint; uc.uSunScreen = this._sunScreenU();
      uc.uChromatic = th.chromatic; uc.uAntialias = 1.0;
      uc.uSharpness = this.isMobile ? clamp(0.28 + (1.0 - (this._appliedDrs || 1.0)) * 1.15, 0.28, 0.68) : 0.14;
      this._setU(pr, uc);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
    }

    // ------------------------------------------------------------------ frame
    render(state, dt) {
      const gl = this.gl;
      dt = Math.min(Math.max(dt || 0, 0), 0.06);
      this.time += dt;
      if (this.isMobile && !state.paused && dt > 0) {
        this._perfAccT += dt;
        this._perfFrames++;
        if (this._perfAccT >= 2.0) {
          const avgFps = this._perfFrames / this._perfAccT;
          let nextDrs = this._drsScale;
          if (avgFps < 34) nextDrs -= 0.08;
          else if (avgFps < 46) nextDrs -= 0.04;
          else if (avgFps > 54) nextDrs += 0.04;
          nextDrs = clamp(nextDrs, 0.68, 1.0);
          if (Math.abs(nextDrs - this._drsScale) >= 0.001) {
            this._drsScale = nextDrs;
            if (Math.abs(this._drsScale - this._appliedDrs) >= 0.075 || (this._drsScale === 1.0 && this._appliedDrs < 1.0)) {
              this.resizeIfNeeded(true);
            }
          }
          // Keep godrays, shadows, and planar reflections ON at all times via DRS
          this._perfLevel = 0;
          this._perfAccT = 0; this._perfFrames = 0;
        }
      }
      this._frameIdx = (this._frameIdx + 1) | 0;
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

      // shadow focus ahead of the action
      const pc = state.player || cars[0];
      const focus = this._focus;
      if (pc) {
        const sp = clamp(Math.abs(pc.speed || 0) / 60, 0, 1);
        focus[0] = pc.x + Math.cos(pc.heading) * 14 * sp; focus[1] = 0; focus[2] = pc.z + Math.sin(pc.heading) * 14 * sp;
      } else {
        focus[0] = 0; focus[1] = 0; focus[2] = 0;
      }
      const altPasses = this.isMobile && !state.menu && !state.paused && this._frameIdx > 2;
      if (!altPasses || (this._frameIdx & 1) === 0) {
        this._drawShadow(cars, focus);
      }
      this._drawScene(state, cars);
      const sun = this._sunScreenU();
      if (!altPasses || (this._frameIdx & 1) === 1) {
        this._drawReflection(state, cars);
      }
      this._godrays(sun);
      this._bloom();
      this._composite(state);
    }

    getStats() {
      return {
        sceneW: this.sceneW, sceneH: this.sceneH, canvasW: this.canvasW, canvasH: this.canvasH,
        tris: this.stats.tris, draws: this.stats.draws, shadow: this.shadow.size,
        hdr: this.hdr, quality: this.qualityKey, pixelRatio: this.canvasW / Math.max(1, this.cssW)
      };
    }
  }

  global.RCar.LIVERIES = LIVERIES;
  global.RCar.LIV = LIV;
  global.Renderer = Renderer;
})(window);
