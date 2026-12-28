/* APEX GT — procedural PBR materials: GPU-baked albedo/height + normal/roughness texture array,
 * plus display-space 3D LUT colour grading baked per time-of-day theme. */
(function (global) {
  'use strict';
  const { createProgram, compileShader } = global.GL;

  // material id -> texture-array layers: albedo+height = id*2, normal+roughness = id*2+1
  const MAT = { ASPHALT: 0, CONCRETE: 1, GRAVEL: 2, CARBON: 3, RUBBER: 4, METAL: 5, PAINT: 6, GLASS: 7, TERRAIN: 8, PAINTED: 9, FABRIC: 10, FACADE: 11 };
  const LAYERS = 24;
  const SIZE = 512;

  const bakeVS = `#version 300 es
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

  const bakeFS = `#version 300 es
precision highp float;
uniform int uLayer;
uniform float uSize;
out vec4 o;

float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pn(vec2 p, float per){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 i0 = mod(i, per), i1 = mod(i + 1.0, per);
  float a = h21(i0), b = h21(vec2(i1.x, i0.y)), c = h21(vec2(i0.x, i1.y)), d = h21(i1);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float pfbm(vec2 p, float per, int oct){
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * pn(p, per); n += a; p = p * 2.0 + vec2(13.0, 7.0); per *= 2.0; a *= 0.5;
  }
  return s / n;
}

// ---------------------------------------------------------------- asphalt
float hAsphalt(vec2 uv){
  vec2 p = uv * 6.0;
  float base = pfbm(p, 6.0, 4);
  float agg = pn(p * 24.0, 144.0);
  float agg2 = pn(p * 61.0 + 5.0, 366.0);
  float ridge = abs(pfbm(p * 2.0 + 3.0, 12.0, 3) - 0.5);
  float crack = smoothstep(0.040, 0.0, ridge) * smoothstep(0.42, 0.62, pfbm(p + 17.0, 6.0, 2));
  return base * 0.42 + smoothstep(0.52, 0.9, agg) * 0.36 + agg2 * 0.16 - crack * 0.55;
}
vec4 colAsphalt(vec2 uv){
  vec2 p = uv * 6.0;
  float base = pfbm(p, 6.0, 4);
  float agg = pn(p * 24.0, 144.0);
  float agg2 = pn(p * 61.0 + 5.0, 366.0);
  float tarSeal = smoothstep(0.46, 0.72, pfbm(p + 11.0, 6.0, 3));
  vec3 c = vec3(0.215, 0.220, 0.235) * (0.68 + 0.48 * base);
  c += vec3(0.17, 0.17, 0.18) * smoothstep(0.66, 0.92, agg) * (0.45 + 0.55 * agg2);
  c *= 1.0 - 0.22 * tarSeal;
  c *= 0.86 + 0.28 * agg2;
  return vec4(clamp(c, 0.0, 1.0), clamp(hAsphalt(uv), 0.0, 1.0));
}
float rAsphalt(vec2 uv){
  vec2 p = uv * 6.0;
  return 0.58 + 0.30 * pfbm(p + 2.0, 6.0, 3) + 0.10 * pn(p * 24.0, 144.0);
}

// ---------------------------------------------------------------- concrete
float hConcrete(vec2 uv){
  vec2 p = uv * 4.0;
  float base = pfbm(p, 4.0, 4);
  float pores = smoothstep(0.74, 0.96, pn(p * 52.0, 208.0));
  float seam = smoothstep(0.020, 0.0, min(abs(uv.y - 0.5), 0.5 - abs(uv.x - 0.5)));
  float streak = pfbm(vec2(p.x * 4.0, p.y), 16.0, 2);
  return base * 0.55 - pores * 0.30 - seam * 0.42 + streak * 0.18;
}
vec4 colConcrete(vec2 uv){
  vec2 p = uv * 4.0;
  float base = pfbm(p, 4.0, 4);
  float pores = smoothstep(0.74, 0.96, pn(p * 52.0, 208.0));
  float stain = smoothstep(0.52, 0.80, pfbm(vec2(p.x * 4.0, p.y * 0.75), 16.0, 3));
  float drip = smoothstep(0.55, 0.85, pfbm(vec2(p.x * 20.0, p.y * 1.0), 20.0, 2));
  vec3 c = vec3(0.62, 0.605, 0.575) * (0.74 + 0.34 * base);
  c *= 1.0 - 0.24 * stain;
  c *= 1.0 - 0.10 * drip * (0.4 + 0.6 * uv.y);
  c *= 1.0 - 0.42 * pores;
  c = mix(c, vec3(0.52, 0.50, 0.47), smoothstep(0.020, 0.0, min(abs(uv.y - 0.5), 0.5 - abs(uv.x - 0.5))) * 0.8);
  return vec4(clamp(c, 0.0, 1.0), clamp(hConcrete(uv) * 0.5 + 0.5, 0.0, 1.0));
}
float rConcrete(vec2 uv){
  vec2 p = uv * 4.0;
  return clamp(0.66 + 0.24 * pfbm(p + 8.0, 4.0, 3) - 0.12 * smoothstep(0.52, 0.80, pfbm(vec2(p.x * 4.0, p.y * 0.75), 16.0, 3)), 0.2, 1.0);
}

// ---------------------------------------------------------------- gravel / grass runoff
vec4 colGravel(vec2 uv){
  vec2 p = uv * 7.0;
  float big = pfbm(p, 7.0, 4);
  float peb = smoothstep(0.44, 0.80, pn(p * 13.0, 91.0));
  float peb2 = pn(p * 29.0 + 4.0, 203.0);
  vec3 c = mix(vec3(0.26, 0.235, 0.20), vec3(0.46, 0.40, 0.32), big);
  c *= 0.72 + 0.42 * peb2;
  c += vec3(0.24, 0.22, 0.19) * peb * (0.5 + 0.5 * peb2);
  return vec4(clamp(c, 0.0, 1.0), clamp(pfbm(p, 7.0, 4) * 0.35 + peb * 0.42 + peb2 * 0.23, 0.0, 1.0));
}
float hGravel(vec2 uv){
  vec2 p = uv * 7.0;
  float big = pfbm(p, 7.0, 4);
  float peb = smoothstep(0.44, 0.80, pn(p * 13.0, 91.0));
  float peb2 = pn(p * 29.0 + 4.0, 203.0);
  return big * 0.35 + peb * 0.42 + peb2 * 0.23;
}
float rGravel(vec2 uv){ return 0.86 + 0.12 * pfbm(uv * 5.0 + 3.0, 5.0, 2); }

// ---------------------------------------------------------------- carbon fibre (2x2 twill)
float carbonH(vec2 uv, out float prof, out float fibre){
  vec2 p = uv * 24.0; vec2 cc = floor(p);
  float horiz = mod(floor(cc.x * 0.5) + floor(cc.y * 0.5), 2.0);
  float across = mix(fract(p.y), fract(p.x), horiz);
  float along = mix(p.x * 0.5, p.y * 0.5, horiz);
  prof = sin(across * 3.14159265);
  prof = pow(max(prof, 0.0), 0.65);
  fibre = 0.5 + 0.5 * sin(along * 21.0 + sin(across * 3.14159) * 1.6);
  return prof * 0.78 + fibre * 0.14;
}
vec4 colCarbon(vec2 uv){
  float prof, fibre;
  float h = carbonH(uv, prof, fibre);
  vec2 p = uv * 24.0; vec2 cc = floor(p);
  float horiz = mod(floor(cc.x * 0.5) + floor(cc.y * 0.5), 2.0);
  vec3 base = mix(vec3(0.095, 0.10, 0.115), vec3(0.115, 0.12, 0.135), horiz);
  vec3 c = base * (0.36 + 0.80 * prof) * (0.84 + 0.30 * fibre);
  return vec4(clamp(c, 0.0, 1.0), clamp(h, 0.0, 1.0));
}
float hCarbon(vec2 uv){ float prof, fibre; return carbonH(uv, prof, fibre); }
float rCarbon(vec2 uv){ float prof, fibre; carbonH(uv, prof, fibre); return 0.22 + 0.24 * (1.0 - prof) + 0.06 * (1.0 - fibre); }

// ---------------------------------------------------------------- tyre rubber
float hRubber(vec2 uv){
  vec2 p = uv * 8.0;
  float g = pn(p * 32.0, 256.0);
  float g2 = pfbm(p, 8.0, 3);
  float rib = 0.5 + 0.5 * sin(uv.x * 62.8318);
  return g * 0.42 + g2 * 0.38 + rib * rib * 0.20;
}
vec4 colRubber(vec2 uv){
  vec2 p = uv * 8.0;
  float g = pn(p * 32.0, 256.0), g2 = pfbm(p, 8.0, 3);
  vec3 c = vec3(0.10, 0.10, 0.105) * (0.70 + 0.42 * g2 + 0.22 * g);
  return vec4(clamp(c, 0.0, 1.0), clamp(g * 0.5 + g2 * 0.5, 0.0, 1.0));
}
float rRubber(vec2 uv){
  vec2 p = uv * 8.0;
  return 0.76 + 0.16 * pfbm(p + 1.0, 8.0, 3) - 0.06 * pn(p * 32.0, 256.0);
}

// ---------------------------------------------------------------- brushed metal
float hMetal(vec2 uv){
  vec2 p = uv * 4.0;
  float s1 = pn(vec2(p.x * 2.0, p.y * 96.0), 96.0);
  float s2 = pn(vec2(p.x * 6.0, p.y * 33.0), 33.0);
  float big = pfbm(p, 4.0, 2);
  return s1 * 0.45 + s2 * 0.25 + big * 0.30;
}
vec4 colMetal(vec2 uv){
  vec2 p = uv * 4.0;
  float s1 = pn(vec2(p.x * 2.0, p.y * 96.0), 96.0);
  float big = pfbm(p, 4.0, 2);
  float scratch = smoothstep(0.80, 0.96, pn(vec2(p.x * 1.0, p.y * 48.0), 48.0));
  vec3 c = vec3(0.80, 0.81, 0.84) * (0.82 + 0.24 * s1 * (0.6 + 0.4 * big)) + vec3(0.10) * scratch;
  return vec4(clamp(c, 0.0, 1.0), clamp(s1 * 0.6 + big * 0.4, 0.0, 1.0));
}
float rMetal(vec2 uv){
  vec2 p = uv * 4.0;
  float s1 = pn(vec2(p.x * 2.0, p.y * 96.0), 96.0);
  return 0.20 + 0.16 * s1 + 0.12 * pfbm(p + 5.0, 4.0, 2);
}

// ---------------------------------------------------------------- metallic paint flake / clear-coat
float hPaint(vec2 uv){
  float peel = pfbm(uv * 7.0, 7.0, 2);
  float flake = pn(uv * 110.0, 110.0);
  float flake2 = pn(uv * 55.0 + 3.0, 55.0);
  return peel * 0.55 + flake * 0.30 + flake2 * 0.15;
}
vec4 colPaint(vec2 uv){
  float flake = pn(uv * 110.0, 110.0);
  float flake2 = pn(uv * 55.0 + 3.0, 55.0);
  float spk = smoothstep(0.62, 0.92, flake) * (0.55 + 0.45 * flake2);
  float v = 0.72 + 0.16 * flake2 + 0.26 * spk;
  return vec4(clamp(vec3(v, v, v), 0.0, 1.0), clamp(flake * 0.6 + flake2 * 0.4, 0.0, 1.0));
}
float rPaint(vec2 uv){
  float flake = pn(uv * 110.0, 110.0);
  return 0.14 + 0.10 * flake + 0.06 * pfbm(uv * 7.0, 7.0, 2);
}

// ---------------------------------------------------------------- glass (rain droplets / grime)
float hGlass(vec2 uv){
  float wave = pfbm(uv * 5.0, 5.0, 2);
  float drop = smoothstep(0.76, 0.94, pn(uv * 34.0, 34.0));
  return wave * 0.35 + drop * 0.60;
}
vec4 colGlass(vec2 uv){
  float wave = pfbm(uv * 5.0, 5.0, 2);
  float drop = smoothstep(0.76, 0.94, pn(uv * 34.0, 34.0));
  float v = 0.80 + 0.2 * wave;
  return vec4(vec3(v, v, v) * (0.75 + 0.25 * drop), clamp(wave * 0.5 + drop * 0.5, 0.0, 1.0));
}
float rGlass(vec2 uv){
  float drop = smoothstep(0.76, 0.94, pn(uv * 34.0, 34.0));
  return 0.035 + 0.13 * drop + 0.04 * pfbm(uv * 5.0, 5.0, 2);
}

// ---------------------------------------------------------------- terrain grass / soil detail
float hTerrain(vec2 uv){
  vec2 p = uv * 6.0;
  float clump = pfbm(p, 6.0, 4);
  float blades = pn(p * 44.0, 264.0);
  float fine = pn(p * 96.0 + 3.0, 576.0);
  return clump * 0.44 + blades * 0.36 + fine * 0.20;
}
vec4 colTerrain(vec2 uv){
  vec2 p = uv * 6.0;
  float clump = pfbm(p, 6.0, 4);
  float blades = pn(p * 44.0, 264.0);
  float fine = pn(p * 96.0 + 3.0, 576.0);
  float v = 0.36 + 0.44 * clump + 0.24 * blades + 0.10 * fine;
  vec3 c = vec3(v * 0.92, v * 1.0, v * 0.82);
  return vec4(clamp(c, 0.0, 1.0), clamp(clump * 0.3 + blades * 0.5 + fine * 0.2, 0.0, 1.0));
}
float rTerrain(vec2 uv){ return 0.82 + 0.16 * pfbm(uv * 4.0 + 6.0, 4.0, 2); }

// ---------------------------------------------------------------- chipped painted surface
float hPainted(vec2 uv){
  vec2 p = uv * 3.0;
  float base = pfbm(p, 3.0, 3);
  float chip = smoothstep(0.80, 0.95, pn(p * 20.0, 60.0) + (pfbm(p * 2.0, 6.0, 2) - 0.5) * 0.5);
  return base * 0.35 + chip * 0.30 + pn(p * 60.0, 180.0) * 0.15;
}
vec4 colPainted(vec2 uv){
  vec2 p = uv * 3.0;
  float base = pfbm(p, 3.0, 3);
  float chip = smoothstep(0.80, 0.95, pn(p * 20.0, 60.0) + (pfbm(p * 2.0, 6.0, 2) - 0.5) * 0.5);
  vec3 c = vec3(0.78, 0.76, 0.72) * (0.80 + 0.26 * base);
  c = mix(c, vec3(0.32, 0.30, 0.27), chip * 0.85);
  return vec4(clamp(c, 0.0, 1.0), clamp(base * 0.4 + (1.0 - chip) * 0.4 + 0.2, 0.0, 1.0));
}
float rPainted(vec2 uv){
  vec2 p = uv * 3.0;
  float chip = smoothstep(0.80, 0.95, pn(p * 20.0, 60.0) + (pfbm(p * 2.0, 6.0, 2) - 0.5) * 0.5);
  return 0.38 + 0.22 * pfbm(p + 2.0, 3.0, 3) + 0.30 * chip;
}

// ---------------------------------------------------------------- woven fabric (cloth canopies & flags)
float hFabric(vec2 uv){
  float wx = sin(uv.x * 188.4955) * 0.5 + 0.5;
  float wy = sin(uv.y * 188.4955) * 0.5 + 0.5;
  float weave = mix(wx, wy, 0.5 + 0.5 * sin((floor(uv.x * 30.0) + floor(uv.y * 30.0)) * 3.14159));
  float slub = pfbm(uv * 8.0, 8.0, 3);
  return weave * 0.55 + slub * 0.45;
}
vec4 colFabric(vec2 uv){
  float h = hFabric(uv);
  float slub = pfbm(uv * 8.0, 8.0, 3);
  vec3 c = vec3(0.86, 0.85, 0.83) * (0.82 + 0.26 * h) * (0.90 + 0.14 * slub);
  return vec4(clamp(c, 0.0, 1.0), clamp(h, 0.0, 1.0));
}
float rFabric(vec2 uv){ return 0.82 + 0.14 * (1.0 - hFabric(uv)); }

// ---------------------------------------------------------------- architectural facade cladding (stone/travertine blocks)
float hFacade(vec2 uv){
  vec2 g = uv * vec2(4.0, 8.0);
  vec2 cell = floor(g);
  float stagger = mod(cell.y, 2.0) * 0.5;
  vec2 f = fract(vec2(g.x + stagger, g.y));
  float seam = smoothstep(0.035, 0.0, min(f.x, 1.0 - f.x)) + smoothstep(0.055, 0.0, min(f.y, 1.0 - f.y));
  float stone = pfbm(uv * 6.0 + cell * 0.17, 6.0, 3);
  float pores = pn(uv * 42.0, 42.0);
  return clamp(0.62 + 0.26 * stone + 0.12 * pores - clamp(seam, 0.0, 1.0) * 0.55, 0.0, 1.0);
}
vec4 colFacade(vec2 uv){
  vec2 g = uv * vec2(4.0, 8.0);
  vec2 cell = floor(g);
  float stagger = mod(cell.y, 2.0) * 0.5;
  vec2 f = fract(vec2(g.x + stagger, g.y));
  float seam = clamp(smoothstep(0.035, 0.0, min(f.x, 1.0 - f.x)) + smoothstep(0.055, 0.0, min(f.y, 1.0 - f.y)), 0.0, 1.0);
  float blockTint = 0.91 + 0.14 * h21(vec2(cell.x + stagger * 2.0, cell.y));
  float stone = pfbm(uv * 6.0, 6.0, 3);
  vec3 c = vec3(0.84, 0.80, 0.74) * blockTint * (0.86 + 0.24 * stone);
  c = mix(c, vec3(0.52, 0.49, 0.45), seam * 0.75);
  return vec4(clamp(c, 0.0, 1.0), hFacade(uv));
}
float rFacade(vec2 uv){ return clamp(0.68 + 0.24 * (1.0 - hFacade(uv)), 0.25, 0.98); }

vec4 albedoOf(int id, vec2 uv){
  if (id == 0) return colAsphalt(uv);
  if (id == 1) return colConcrete(uv);
  if (id == 2) return colGravel(uv);
  if (id == 3) return colCarbon(uv);
  if (id == 4) return colRubber(uv);
  if (id == 5) return colMetal(uv);
  if (id == 6) return colPaint(uv);
  if (id == 7) return colGlass(uv);
  if (id == 8) return colTerrain(uv);
  if (id == 9) return colPainted(uv);
  if (id == 10) return colFabric(uv);
  return colFacade(uv);
}
float heightOf(int id, vec2 uv){
  if (id == 0) return hAsphalt(uv);
  if (id == 1) return hConcrete(uv);
  if (id == 2) return hGravel(uv);
  if (id == 3) return hCarbon(uv);
  if (id == 4) return hRubber(uv);
  if (id == 5) return hMetal(uv);
  if (id == 6) return hPaint(uv);
  if (id == 7) return hGlass(uv);
  if (id == 8) return hTerrain(uv);
  if (id == 9) return hPainted(uv);
  if (id == 10) return hFabric(uv);
  return hFacade(uv);
}
float roughOf(int id, vec2 uv){
  if (id == 0) return rAsphalt(uv);
  if (id == 1) return rConcrete(uv);
  if (id == 2) return rGravel(uv);
  if (id == 3) return rCarbon(uv);
  if (id == 4) return rRubber(uv);
  if (id == 5) return rMetal(uv);
  if (id == 6) return rPaint(uv);
  if (id == 7) return rGlass(uv);
  if (id == 8) return rTerrain(uv);
  if (id == 9) return rPainted(uv);
  if (id == 10) return rFabric(uv);
  return rFacade(uv);
}

void main(){
  vec2 uv = gl_FragCoord.xy / uSize;
  int id = uLayer / 2;
  bool nr = (uLayer - id * 2) == 1;
  if (!nr) {
    vec4 a = albedoOf(id, uv);
    o = vec4(clamp(a.rgb, 0.0, 1.0), clamp(a.a, 0.0, 1.0));
  } else {
    float e = 1.75 / uSize;
    float hx = heightOf(id, uv + vec2(e, 0.0)) - heightOf(id, uv - vec2(e, 0.0));
    float hy = heightOf(id, uv + vec2(0.0, e)) - heightOf(id, uv - vec2(0.0, e));
    // slope scaling per material (baked so the shader can use a single normal scale)
    float s = 1.0;
    if (id == 0) s = 0.085; else if (id == 1) s = 0.060; else if (id == 2) s = 0.105;
    else if (id == 3) s = 0.070; else if (id == 4) s = 0.075; else if (id == 5) s = 0.050;
    else if (id == 6) s = 0.065; else if (id == 7) s = 0.055; else if (id == 8) s = 0.095;
    else if (id == 9) s = 0.065; else if (id == 10) s = 0.055; else s = 0.085;
    vec3 n = normalize(vec3(-hx * s, -hy * s, 1.0));
    float r = clamp(roughOf(id, uv), 0.02, 1.0);
    o = vec4(n * 0.5 + 0.5, r);
  }
}`;

  function makeProgram(gl) {
    return createProgram(gl, bakeVS, bakeFS, 'pbr-bake');
  }

  function fallbackArray(gl, layers, size) {
    const data = new Uint8Array(size * size * layers * 4);
    for (let l = 0; l < layers; l++) {
      const id = l >> 1, nr = l & 1;
      for (let i = 0; i < size * size; i++) {
        const o = (l * size * size + i) * 4;
        if (nr) {
          data[o] = 128; data[o + 1] = 128; data[o + 2] = 255;
          const rr = [0.7, 0.8, 0.9, 0.3, 0.86, 0.28, 0.18, 0.06, 0.9, 0.5, 0.88, 0.72];
          data[o + 3] = Math.round((rr[id] || 0.6) * 255);
        } else {
          const cc = [58, 190, 110, 28, 20, 230, 180, 200, 170, 220, 215, 208][id] || 128;
          data[o] = cc; data[o + 1] = cc; data[o + 2] = cc; data[o + 3] = 128;
        }
      }
    }
    return data;
  }

  function build(gl, size, aniso) {
    size = size || SIZE;
    const tex = gl.createTexture();
    let ok = true;
    try {
      if (!gl.getExtension('EXT_color_buffer_float')) { /* RGBA8 FBO attachments are core in WebGL2 */ }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(size)) + 1, gl.RGBA8, size, size, LAYERS);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const prog = makeProgram(gl);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      gl.colorMask(true, true, true, true);
      gl.useProgram(prog.prog);
      gl.uniform1f(prog.u.uSize, size);
      gl.bindVertexArray(null);
      for (let l = 0; l < LAYERS; l++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, l);
        const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (st !== gl.FRAMEBUFFER_COMPLETE) throw new Error('pbr fbo incomplete ' + st);
        gl.uniform1i(prog.u.uLayer, l);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (aniso && gl.getExtension('EXT_texture_filter_anisotropic')) {
        const ex = gl.getExtension('EXT_texture_filter_anisotropic');
        const mx = gl.getParameter(ex.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, ex.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(aniso, mx));
      }
    } catch (e) {
      console.warn('APEX PBR: GPU bake unavailable, using flat fallback:', e && e.message);
      ok = false;
      try {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        const fbSize = 4;
        const data = fallbackArray(gl, LAYERS, fbSize);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, fbSize, fbSize, LAYERS, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      } catch (e2) { console.warn('APEX PBR fallback failed', e2); }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
    return { tex, size: ok ? size : 4, layers: LAYERS, baked: ok };
  }

  // ------------------------------------------------------------------ 3D LUT colour grading
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function smoothstep(a, b, x) { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }

  // p: { contrast, pivot, sat, lift[3], gain[3], gamma[3], shadowTint[3], shadowAmt, highTint[3], highAmt, midTint[3], midAmt }
  function buildLut(p, N) {
    N = N || 32;
    const data = new Uint8Array(N * N * N * 4);
    const lift = p.lift || [0, 0, 0], gain = p.gain || [1, 1, 1], gam = p.gamma || [1, 1, 1];
    const sT = p.shadowTint || [0, 0, 0], hT = p.highTint || [0, 0, 0], mT = p.midTint || [0, 0, 0];
    const contrast = p.contrast || 0, sat = p.sat == null ? 1 : p.sat;
    const sAmt = p.shadowAmt == null ? 1 : p.shadowAmt, hAmt = p.highAmt == null ? 1 : p.highAmt, mAmt = p.midAmt == null ? 1 : p.midAmt;
    const pivot = p.pivot == null ? 0.42 : p.pivot;
    const lw = [0.2126, 0.7152, 0.0722];
    let idx = 0;
    for (let b = 0; b < N; b++) {
      const cb = b / (N - 1);
      for (let g = 0; g < N; g++) {
        const cg = g / (N - 1);
        for (let r = 0; r < N; r++) {
          const cr = r / (N - 1);
          let c = [cr, cg, cb];
          const l0 = lw[0] * c[0] + lw[1] * c[1] + lw[2] * c[2];
          // filmic S-curve around a pivot, blended by contrast
          let out = [0, 0, 0];
          for (let k = 0; k < 3; k++) {
            const s = c[k] * c[k] * (3 - 2 * c[k]);
            // pivot-shifted contrast
            const shifted = c[k] + (c[k] - pivot) * 0.55 * contrast + (s - c[k]) * contrast * 1.5;
            out[k] = clamp01(shifted);
          }
          c = out;
          // split toning: shadows, mids, highlights
          const sm = 1 - smoothstep(0.0, 0.55, l0);
          const hm = smoothstep(0.50, 1.0, l0);
          const mm = 4 * l0 * (1 - l0);
          for (let k = 0; k < 3; k++) {
            c[k] += sT[k] * sm * sAmt + hT[k] * hm * hAmt + mT[k] * mm * mAmt;
          }
          // lift / gain / gamma (per channel)
          for (let k = 0; k < 3; k++) {
            let v = c[k] * gain[k] + lift[k] * (1 - c[k]);
            v = clamp01(v);
            v = Math.pow(v, 1 / gam[k]);
            c[k] = v;
          }
          // saturation
          const l2 = lw[0] * c[0] + lw[1] * c[1] + lw[2] * c[2];
          for (let k = 0; k < 3; k++) c[k] = clamp01(l2 + (c[k] - l2) * sat);
          data[idx++] = Math.round(c[0] * 255);
          data[idx++] = Math.round(c[1] * 255);
          data[idx++] = Math.round(c[2] * 255);
          data[idx++] = 255;
        }
      }
    }
    return { data, size: N };
  }

  function createLutTexture(gl, lut) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return tex;
  }

  // software fallback convention: clamp any LINEAR 3D texture support issues
  global.RPBR = { MAT, LAYERS, SIZE, build, buildLut, createLutTexture };
})(window);
