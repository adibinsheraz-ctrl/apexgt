/* APEX GT — WebGL2 helpers and procedural mesh builder (mesh quantization + dynamic instancing) */
(function (global) {
  'use strict';
  const { clamp, lerp } = global.MathX;

  function compileShader(gl, type, src, label) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error('Shader compile failed:', label, '\n', log, '\n', src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
      throw new Error('Shader compile error (' + label + '): ' + log);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc, label = '') {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, label + ' VS');
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, label + ' FS');
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      throw new Error('Program link error (' + label + '): ' + log);
    }
    gl.deleteShader(vs); gl.deleteShader(fs);
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      const name = info.name.replace(/\[0\]$/, '');
      uniforms[name] = gl.getUniformLocation(prog, name);
    }
    return { prog, u: uniforms };
  }

  function srgbToLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function col(hex) {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    return [srgbToLin(r), srgbToLin(g), srgbToLin(b)];
  }
  function shade(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }

  // Euler rotation helper (X then Y then Z)
  function rotVec(v, rx, ry, rz) {
    let x = v[0], y = v[1], z = v[2];
    if (rx) { const c = Math.cos(rx), s = Math.sin(rx); const y1 = y * c - z * s, z1 = y * s + z * c; y = y1; z = z1; }
    if (ry) { const c = Math.cos(ry), s = Math.sin(ry); const x1 = x * c + z * s, z1 = -x * s + z * c; x = x1; z = z1; }
    if (rz) { const c = Math.cos(rz), s = Math.sin(rz); const x1 = x * c - y * s, y1 = x * s + y * c; x = x1; y = y1; }
    return [x, y, z];
  }
  function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul3(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }

  // Source (float) vertex layout used by MeshBuilder before quantization.
  const VERTEX_STRIDE = 15; // pos3 normal3 uv2 color3 mat4
  // Quantized GPU vertex layout (32 bytes, down from 60):
  //   +0  pos    3 x int16 normalized (decoded in shader: aQPos * uQScale + uQOffset)
  //   +8  normal 3 x int8 normalized
  //   +12 uv     2 x float32
  //   +20 color  3 x uint8 normalized
  //   +24 mat    4 x int8 normalized, decoded * 4.0 in shader
  //   +28 bake   4 x uint8 normalized (r = baked AO, g = baked sky visibility)
  const QSTRIDE = 32;

  function _quantize(verts, indices, bakes) {
    const n = (verts.length / VERTEX_STRIDE) | 0;
    let minx = Infinity, miny = Infinity, minz = Infinity, maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = i * 15, x = verts[v], y = verts[v + 1], z = verts[v + 2];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    if (!n) { minx = miny = minz = maxx = maxy = maxz = 0; }
    const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5, cz = (minz + maxz) * 0.5;
    const hx = Math.max((maxx - minx) * 0.5, 1e-4), hy = Math.max((maxy - miny) * 0.5, 1e-4), hz = Math.max((maxz - minz) * 0.5, 1e-4);
    const buf = new ArrayBuffer(n * QSTRIDE);
    const i16 = new Int16Array(buf), i8 = new Int8Array(buf), u8 = new Uint8Array(buf), f32 = new Float32Array(buf);
    const sx = 32767 / hx, sy = 32767 / hy, sz = 32767 / hz;
    for (let i = 0; i < n; i++) {
      const v = i * 15;
      const q16 = i * 16, b8 = i * 32, f8 = i * 8;
      i16[q16] = Math.max(-32767, Math.min(32767, Math.round((verts[v] - cx) * sx)));
      i16[q16 + 1] = Math.max(-32767, Math.min(32767, Math.round((verts[v + 1] - cy) * sy)));
      i16[q16 + 2] = Math.max(-32767, Math.min(32767, Math.round((verts[v + 2] - cz) * sz)));
      i16[q16 + 3] = 0;
      i8[b8 + 8] = Math.round(clamp(verts[v + 3], -1, 1) * 127);
      i8[b8 + 9] = Math.round(clamp(verts[v + 4], -1, 1) * 127);
      i8[b8 + 10] = Math.round(clamp(verts[v + 5], -1, 1) * 127);
      i8[b8 + 11] = 0;
      f32[f8 + 3] = verts[v + 6];
      f32[f8 + 4] = verts[v + 7];
      u8[b8 + 20] = Math.round(clamp(verts[v + 8], 0, 1) * 255);
      u8[b8 + 21] = Math.round(clamp(verts[v + 9], 0, 1) * 255);
      u8[b8 + 22] = Math.round(clamp(verts[v + 10], 0, 1) * 255);
      u8[b8 + 23] = 0;
      i8[b8 + 24] = Math.round(clamp(verts[v + 11] / 4, -1, 1) * 127);
      i8[b8 + 25] = Math.round(clamp(verts[v + 12] / 4, -1, 1) * 127);
      i8[b8 + 26] = Math.round(clamp(verts[v + 13] / 4, -1, 1) * 127);
      i8[b8 + 27] = Math.round(clamp(verts[v + 14] / 4, -1, 1) * 127);
      if (bakes && bakes.length >= (i + 1) * 4) {
        u8[b8 + 28] = Math.round(clamp(bakes[i * 4], 0, 1) * 255);
        u8[b8 + 29] = Math.round(clamp(bakes[i * 4 + 1], 0, 1) * 255);
        u8[b8 + 30] = Math.round(clamp(bakes[i * 4 + 2], 0, 1) * 255);
        u8[b8 + 31] = Math.round(clamp(bakes[i * 4 + 3], 0, 1) * 255);
      } else {
        u8[b8 + 28] = 255; u8[b8 + 29] = 255; u8[b8 + 30] = 0; u8[b8 + 31] = 255;
      }
    }
    return { buf, n, qScale: [hx, hy, hz], qOffset: [cx, cy, cz], bounds: { min: [minx, miny, minz], max: [maxx, maxy, maxz] }, reverse: indices ? new Uint32Array(indices) : null };
  }

  function _setupBaseAttribs(gl) {
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, true, QSTRIDE, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, QSTRIDE, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, QSTRIDE, 12);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.UNSIGNED_BYTE, true, QSTRIDE, 20);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.BYTE, true, QSTRIDE, 24);
    gl.enableVertexAttribArray(8); gl.vertexAttribPointer(8, 4, gl.UNSIGNED_BYTE, true, QSTRIDE, 28);
  }

  function _buildQ(gl, q) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, q.buf, gl.STATIC_DRAW);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, q.reverse, gl.STATIC_DRAW);
    _setupBaseAttribs(gl);
    return { vao, vbo, ibo, count: q.reverse.length, triCount: q.reverse.length / 3, vertexCount: q.n, qScale: q.qScale, qOffset: q.qOffset, bounds: q.bounds };
  }

  class MeshBuilder {
    constructor() {
      this.verts = [];
      this.idx = [];
      this.bakes = []; // 4 floats per vertex: baked AO, sky visibility, spare, spare
      this.mats = [];  // temporary material copy used by the static light baker, dropped after build
      this.bake = [1, 1, 0, 1];
    }
    get vertexCount() { return this.verts.length / VERTEX_STRIDE; }
    setBake(ao, sky, spare, w) { this.bake = [ao, sky, spare || 0, w === undefined ? 1 : w]; return this; }
    resetBake() { this.bake = [1, 1, 0, 1]; return this; }
    _v(p, n, u, v, c, m) {
      this.verts.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, c[0], c[1], c[2], m[0], m[1], m[2], m[3]);
      const b = this.bake; this.bakes.push(b[0], b[1], b[2], b[3]);
      this.mats.push(m[0], m[1], m[2], m[3]);
      return this.verts.length / VERTEX_STRIDE - 1;
    }
    _bakeFor(vi, ao, sky, spare, w) {
      if (!this.bakes.length) this.bakes = new Array(this.vertexCount * 4).fill(1);
      const o = vi * 4;
      this.bakes[o] = ao; this.bakes[o + 1] = sky; this.bakes[o + 2] = spare || 0; this.bakes[o + 3] = w === undefined ? 1 : w;
    }
    addQuad(p1, p2, p3, p4, c, m, opts = {}) {
      let n = opts.normal || norm3(cross3(sub3(p2, p1), sub3(p4, p1)));
      if (opts.flipNormal) n = mul3(n, -1);
      const uvs = opts.uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
      const i0 = this._v(p1, n, uvs[0][0], uvs[0][1], c, m);
      const i1 = this._v(p2, n, uvs[1][0], uvs[1][1], c, m);
      const i2 = this._v(p3, n, uvs[2][0], uvs[2][1], c, m);
      const i3 = this._v(p4, n, uvs[3][0], uvs[3][1], c, m);
      this.idx.push(i0, i1, i2, i0, i2, i3);
      return [i0, i1, i2, i3];
    }
    addTri(p1, p2, p3, c, m, opts = {}) {
      let n = opts.normal || norm3(cross3(sub3(p2, p1), sub3(p3, p1)));
      const uvs = opts.uvs || [[0, 0], [1, 0], [0.5, 1]];
      const i0 = this._v(p1, n, uvs[0][0], uvs[0][1], c, m);
      const i1 = this._v(p2, n, uvs[1][0], uvs[1][1], c, m);
      const i2 = this._v(p3, n, uvs[2][0], uvs[2][1], c, m);
      this.idx.push(i0, i1, i2);
      return [i0, i1, i2];
    }
    // Axis-aligned box with optional Euler rotation around its centre
    addBox(center, size, c, m, opts = {}) {
      const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2;
      const rx = opts.rx || 0, ry = opts.ry || 0, rz = opts.rz || 0;
      const topC = opts.topColor || c;
      const faces = [
        { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
        { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
        { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], top: true },
        { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
        { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
        { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] }
      ];
      const base = this.vertexCount;
      for (const f of faces) {
        const n = rotVec(f.n, rx, ry, rz);
        const fc = f.top ? topC : c;
        const pts = f.v.map(v => add3(rotVec(v, rx, ry, rz), center));
        const uvs = opts.uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
        this._v(pts[0], n, uvs[0][0], uvs[0][1], fc, m);
        this._v(pts[1], n, uvs[1][0], uvs[1][1], fc, m);
        this._v(pts[2], n, uvs[2][0], uvs[2][1], fc, m);
        this._v(pts[3], n, uvs[3][0], uvs[3][1], fc, m);
      }
      for (let f = 0; f < 6; f++) {
        const b = base + f * 4;
        this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      return base;
    }
    // Tapered cylinder between two world points
    addCylinder(p0, p1, r0, r1, segs, c, m, opts = {}) {
      const axis = sub3(p1, p0);
      const len = Math.hypot(axis[0], axis[1], axis[2]);
      if (len < 1e-6) return;
      const ay = mul3(axis, 1 / len);
      let ref = Math.abs(ay[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let ax = norm3(cross3(ref, ay));
      let az = cross3(ax, ay);
      const base = this.vertexCount;
      const smooth = opts.smooth !== false;
      const ringCount = (opts.midBulge ? 3 : 2);
      for (let ri = 0; ri < ringCount; ri++) {
        const t = ri === 0 ? 0 : ri === ringCount - 1 ? 1 : 0.5;
        const radius = (ri === 1) ? Math.max(r0, r1) * (opts.midBulge || 1.07) : lerp(r0, r1, t);
        const center = add3(p0, mul3(axis, t));
        for (let s = 0; s <= segs; s++) {
          const a = (s / segs) * Math.PI * 2;
          const dir = add3(mul3(ax, Math.cos(a)), mul3(az, Math.sin(a)));
          const pos = add3(center, mul3(dir, radius));
          let n = dir;
          if (opts.bulgeNormal && ri === 1) n = dir;
          this._v(pos, n, s / segs, t, c, m);
        }
      }
      const rowLen = segs + 1;
      for (let ri = 0; ri < ringCount - 1; ri++) {
        for (let s = 0; s < segs; s++) {
          const a = base + ri * rowLen + s, b = a + 1, d = a + rowLen, e = d + 1;
          this.idx.push(a, d, b, b, d, e);
        }
      }
      if (opts.caps !== false) {
        for (const end of [0, 1]) {
          const center = end === 0 ? p0 : p1;
          const radius = end === 0 ? r0 : r1;
          if (radius < 1e-5) continue;
          const ci = this._v(center, mul3(ay, end === 0 ? -1 : 1), 0.5, 0.5, c, m);
          const first = this._v(add3(center, add3(mul3(ax, radius), mul3(az, 0))), mul3(ay, end === 0 ? -1 : 1), 1, 0.5, c, m);
          const ring = [];
          for (let s = 1; s <= segs; s++) {
            const a = (s / segs) * Math.PI * 2;
            const pos = add3(center, add3(mul3(ax, Math.cos(a) * radius), mul3(az, Math.sin(a) * radius)));
            ring.push(this._v(pos, mul3(ay, end === 0 ? -1 : 1), 0.5, 0.5, c, m));
          }
          for (let s = 0; s < segs; s++) {
            const pA = s === 0 ? first : ring[s - 1];
            const pB = ring[s];
            if (end === 0) this.idx.push(ci, pA, pB); else this.idx.push(ci, pB, pA);
          }
        }
      }
    }
    addSphere(center, radii, segU, segV, c, m, opts = {}) {
      if (typeof radii === 'number') radii = [radii, radii, radii];
      const base = this.vertexCount;
      for (let j = 0; j <= segV; j++) {
        const phi = (j / segV) * Math.PI;
        const cy = Math.cos(phi), sy = Math.sin(phi);
        for (let i = 0; i <= segU; i++) {
          const th = (i / segU) * Math.PI * 2;
          const nx = sy * Math.cos(th), ny = cy, nz = sy * Math.sin(th);
          const p = [center[0] + nx * radii[0], center[1] + ny * radii[1], center[2] + nz * radii[2]];
          const n = norm3([nx / radii[0], ny / radii[1], nz / radii[2]]);
          const cc = opts.colorFn ? opts.colorFn(p, nx, ny, nz) : c;
          this._v(p, n, i / segU, j / segV, cc, m);
        }
      }
      const row = segU + 1;
      for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
        const a = base + j * row + i, b = a + 1, d = a + row, e = d + 1;
        this.idx.push(a, d, b, b, d, e);
      }
    }
    build(gl) {
      const q = _quantize(this.verts, this.idx, this.bakes);
      return _buildQ(gl, q);
    }
  }

  // arbitrary triangle soup mesh from raw float arrays, quantized on upload
  function createRawMesh(gl, verts, indices, dynamic = false) {
    const q = _quantize(verts, indices, null);
    if (dynamic) q.reverse = new Uint32Array(indices);
    return _buildQ(gl, q);
  }

  // Instanced mesh: quantized base geometry from a MeshBuilder + per-instance float data
  // (12 floats each: posX,posY,posZ,yaw, scaleX,scaleY,scaleZ,phase, r,g,b,wind).
  // Dynamic meshes reserve `count` slots and are refilled per frame with updateInstances().
  function buildInstanced(gl, mb, instances, count, dynamic = false) {
    const q = _quantize(mb.verts, mb.idx, mb.bakes);
    const base = _buildQ(gl, q);
    gl.bindVertexArray(base.vao);
    const n = count === undefined ? ((instances && instances.length ? instances.length / 12 : 0) | 0) : (count | 0);
    const inst = new Float32Array(n * 12);
    if (instances) { const lim = Math.min(n * 12, instances.length); for (let i = 0; i < lim; i++) inst[i] = instances[i]; }
    const ivbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ivbo);
    gl.bufferData(gl.ARRAY_BUFFER, inst, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    const is = 48;
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, is, 0); gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, is, 16); gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 4, gl.FLOAT, false, is, 32); gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);
    const baseTris = base.triCount;
    return {
      vao: base.vao, vbo: base.vbo, ibo: base.ibo, ivbo, count: base.count, baseTris,
      triCount: baseTris * n, instances: n, maxInstances: n, dynamic: !!dynamic,
      qScale: base.qScale, qOffset: base.qOffset, bounds: base.bounds
    };
  }

  function updateInstances(gl, mesh, data, count) {
    if (!mesh || !mesh.ivbo) return;
    const n = Math.min(count | 0, mesh.maxInstances);
    if (n <= 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.ivbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 12);
  }

  // Instanced wheel/car buffer: 20 floats per instance = 4x4 model matrix columns (16) + metal tint rgba (4).
  // Instance attributes live at locations 9..13 (4 matrix columns + tint).
  function buildCarInstanced(gl, mb, maxInstances) {
    const q = _quantize(mb.verts, mb.idx, mb.bakes);
    const base = _buildQ(gl, q);
    gl.bindVertexArray(base.vao);
    const n = Math.max(1, maxInstances | 0);
    const ivbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ivbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(n * 20), gl.DYNAMIC_DRAW);
    const is = 80;
    for (let k = 0; k < 4; k++) {
      gl.enableVertexAttribArray(9 + k);
      gl.vertexAttribPointer(9 + k, 4, gl.FLOAT, false, is, k * 16);
      gl.vertexAttribDivisor(9 + k, 1);
    }
    gl.enableVertexAttribArray(13);
    gl.vertexAttribPointer(13, 4, gl.FLOAT, false, is, 64);
    gl.vertexAttribDivisor(13, 1);
    gl.bindVertexArray(null);
    return {
      vao: base.vao, vbo: base.vbo, ibo: base.ibo, ivbo, count: base.count, baseTris: base.triCount,
      maxInstances: n, qScale: base.qScale, qOffset: base.qOffset, bounds: base.bounds
    };
  }

  function updateCarInstances(gl, mesh, data, count) {
    if (!mesh || !mesh.ivbo) return;
    const n = Math.min(count | 0, mesh.maxInstances);
    if (n <= 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.ivbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 20);
  }

  // Attribute-less billboard quad (6 vertices generated in the vertex shader from gl_VertexID).
  // Only the per-instance stream at locations 5..7 exists; used by far-tree impostors.
  function buildBillboardInstanced(gl, maxInstances) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const n = Math.max(1, maxInstances | 0);
    const ivbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ivbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(n * 12), gl.DYNAMIC_DRAW);
    const is = 48;
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, is, 0); gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, is, 16); gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 4, gl.FLOAT, false, is, 32); gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);
    return { vao, ivbo, maxInstances: n, instances: 0, dynamic: true, billboard: true };
  }

  global.GL = {
    compileShader, createProgram, srgbToLin, col, shade, rotVec, norm3, cross3, sub3, add3, mul3,
    MeshBuilder, createRawMesh, buildInstanced, updateInstances, buildCarInstanced, updateCarInstances,
    buildBillboardInstanced, VERTEX_STRIDE, QSTRIDE
  };
})(window);
