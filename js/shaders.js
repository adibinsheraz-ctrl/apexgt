/* APEX GT — GLSL ES 3.00 shaders */
(function (global) {
  'use strict';
  const H = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DArray;\nprecision highp sampler3D;\n';

  // ---------------------------------------------------------------------------
  // Shared GLSL chunks
  // ---------------------------------------------------------------------------
  const NOISE = `
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = m * p + 11.7; a *= 0.5; }
  return s;
}
float fbm3(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = m * p + 7.3; a *= 0.5; }
  return s;
}
`;

  const ATMOS = `
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGround;
uniform vec3 uSunGlow;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;

vec3 skyGradient(vec3 dir){
  dir = normalize(dir);
  float y = dir.y;
  float h = clamp(y, 0.0, 1.0);
  vec3 col = mix(uSkyZenith, uSkyHorizon, pow(1.0 - h, 6.5));
  vec3 flatDir = normalize(vec3(dir.x, 0.0001, dir.z));
  float sd = max(dot(flatDir, vec3(normalize(uSunDir.xz).x, 0.0, normalize(uSunDir.xz).y)), 0.0);
  float sunH = pow(sd, 7.0);
  // warm scattering concentrated around the sun's azimuth, cooler dusk/blue away from it
  col = mix(col, uSunGlow, sunH * pow(1.0 - h, 4.2) * 0.92);
  col = mix(col, uSkyHorizon, pow(1.0 - h, 11.0) * 0.55 * (1.0 - sunH));
  float sd3 = max(dot(dir, uSunDir), 0.0);
  col += uSunGlow * pow(sd3, 48.0) * 0.22;
  col += uSunGlow * pow(sd3, 420.0) * 1.25;
  if (y < 0.0) {
    vec3 gnd = mix(uFogColor, uSkyGround, clamp(-y * 2.5, 0.0, 1.0));
    col = mix(col, gnd, clamp(-y * 12.0, 0.0, 1.0));
  }
  return col;
}

vec3 fogColorDir(vec3 dir){
  vec3 d = normalize(vec3(dir.x, 0.035, dir.z));
  return skyGradient(d);
}

vec3 fogApply(vec3 col, vec3 worldPos){
  vec3 v = worldPos - uCamPos;
  float dist = length(v);
  float low = exp(-max(worldPos.y, 0.0) * 0.018);
  float f = 1.0 - exp(-dist * uFogDensity * (0.82 + 0.26 * low));
  f = clamp(f, 0.0, 0.985);
  return mix(col, fogColorDir(v / max(dist, 0.001)), f);
}

vec3 ambientLight(vec3 n){
  return mix(uAmbientGround, uAmbientSky, 0.5 + 0.5 * n.y);
}
`;

  const SHADOW = `
uniform sampler2D uShadowMap;
uniform mat4 uLightVP;
uniform float uShadowTexel;
uniform float uShadowOn;
float shadowSample(vec3 worldPos, vec3 N, vec3 L){
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc = uLightVP * vec4(worldPos, 1.0);
  vec3 p = sc.xyz / sc.w * 0.5 + 0.5;
  if (p.x < 0.003 || p.x > 0.997 || p.y < 0.003 || p.y > 0.997 || p.z > 1.0) return 1.0;
  float ndl = max(dot(N, L), 0.0);
  float bias = max(0.0022 * (1.0 - ndl), 0.0006);
  float sum = 0.0;
  vec2 o = vec2(uShadowTexel * 0.85);
  sum += step(p.z - bias, texture(uShadowMap, p.xy + vec2(-o.x, -o.y)).r);
  sum += step(p.z - bias, texture(uShadowMap, p.xy + vec2( o.x, -o.y)).r);
  sum += step(p.z - bias, texture(uShadowMap, p.xy + vec2(-o.x,  o.y)).r);
  sum += step(p.z - bias, texture(uShadowMap, p.xy + vec2( o.x,  o.y)).r);
  return sum * 0.25;
}
`;

  const HEADLAMPS = `
uniform vec3 uLampPos[6];
uniform vec3 uLampDir[6];
uniform float uLampPow[6];
vec3 headlampGlow(vec3 wp, vec3 N){
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float pw = uLampPow[i];
    if (pw <= 0.001) continue;
    vec3 d = wp - uLampPos[i];
    float dist2 = dot(d, d);
    if (dist2 > 1300.0) continue;
    float dist = sqrt(dist2);
    vec3 dn = d / max(dist, 0.01);
    float cone = smoothstep(0.42, 0.93, dot(dn, uLampDir[i]));
    float atten = 1.0 / (1.0 + dist2 * 0.045);
    float ground = 0.30 + 0.70 * max(N.y, 0.0);
    acc += vec3(1.0, 0.86, 0.64) * pw * cone * atten * ground;
  }
  return acc;
}
`;

  const VERT_ATTRS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in vec3 aColor;
layout(location=4) in vec4 aMat;
`;

  // procedural PBR texture array (baked at boot by r_pbr.js): albedo+height / normal+roughness layers
  const PBR = `
uniform sampler2DArray uPbr;
vec3 perturbNormalPBR(vec3 N, vec3 wp, vec2 tuv, vec3 nT, float strength){
  vec3 dp1 = dFdx(wp), dp2 = dFdy(wp);
  vec2 duv1 = dFdx(tuv), duv2 = dFdy(tuv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float m = max(dot(T, T), dot(B, B));
  if (m < 1e-14) return N;
  float invmax = inversesqrt(m);
  mat3 TBN = mat3(T * invmax, B * invmax, N);
  return normalize(TBN * normalize(vec3(nT.xy * strength, nT.z)));
}
`;

  const INST_ATTRS = `
layout(location=5) in vec4 iXA;   // world position xyz + yaw
layout(location=6) in vec4 iXB;   // scale xyz + variation phase
layout(location=7) in vec4 iTint; // rgb tint + wind (+ sway / - crowd bob)
`;

  // ---------------------------------------------------------------------------
  // Sky
  // ---------------------------------------------------------------------------
  const skyVS = H + `
out vec2 vUV;
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUV = p * 0.5 + 0.5;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

  const skyFS = H + NOISE + ATMOS + `
uniform mat4 uInvViewProj;
uniform float uTime;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uCloudCover;
uniform float uCloudScale;
uniform float uCloudSpeed;
uniform float uStars;
uniform float uSunDisc;

in vec2 vUV;
out vec4 fragColor;

float cloudNoise(vec2 p){
  float n = fbm3(p);
  float n2 = fbm3(p * 2.9 + vec2(3.7, 1.9));
  float n3 = vnoise(p * 7.0 + 5.2);
  return n * 0.60 + n2 * 0.30 + n3 * 0.10;
}

vec3 starField(vec3 dir){
  vec2 sph = vec2(atan(dir.z, dir.x), asin(clamp(dir.y, -1.0, 1.0)));
  vec2 g = sph * vec2(150.0, 190.0);
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float h = hash12(cell);
  float h2 = hash12(cell + 17.3);
  vec2 pos = vec2(0.25 + 0.5 * h2, 0.25 + 0.5 * hash12(cell + 5.1));
  float d = length(f - pos);
  float star = smoothstep(0.075 + 0.07 * h, 0.0, d) * step(0.72, h);
  float tw = 0.65 + 0.35 * sin(uTime * (1.5 + 4.0 * h2) + h * 40.0);
  vec3 tint = mix(vec3(0.75, 0.84, 1.0), vec3(1.0, 0.86, 0.72), h2);
  return tint * star * tw * (0.5 + 1.3 * h) * smoothstep(0.0, 0.18, dir.y);
}

void main(){
  vec4 wp = uInvViewProj * vec4(vUV * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(wp.xyz / wp.w - uCamPos);
  vec3 col = skyGradient(dir);

  // sun disc & inner halo
  float sd = max(dot(dir, uSunDir), 0.0);
  float disc = smoothstep(0.99978, 0.99993, sd) * step(-0.015, uSunDir.y);
  col += uSunLight * disc * 14.0 + uSunGlow * pow(sd, 1400.0) * uSunDisc * 3.0;
  col += uSunGlow * pow(sd, 14.0) * 0.10 * uSunDisc;

  // stars at twilight
  if (uStars > 0.01) col += starField(dir) * uStars;

  // layered clouds on a virtual dome
  if (dir.y > 0.005) {
    float t = 1.0 / (dir.y + 0.085);
    vec2 cp = (uCamPos.xz * 0.0002 + dir.xz * t) * uCloudScale;
    cp += vec2(uTime * 0.0045 * uCloudSpeed, uTime * 0.0018 * uCloudSpeed);
    float n = cloudNoise(cp);
    float shape = smoothstep(0.64 - uCloudCover * 0.32, 0.98 - uCloudCover * 0.12, n);
    // wispy high layer
    vec2 cp2 = cp * 2.6 + vec2(uTime * 0.006, -uTime * 0.002);
    float n2 = fbm3(cp2);
    float wisp = smoothstep(0.62, 0.86, n2) * 0.38;
    float cover = clamp(shape + wisp * (1.0 - shape), 0.0, 1.0);
    // lighting from sun direction and density
    float sunSide = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 2.2);
    float lit = clamp(0.30 + 0.55 * n2 + 0.45 * sunSide, 0.0, 1.0);
    float thick = smoothstep(0.60, 0.92, n);
    vec3 cCol = mix(uCloudDark, uCloudLit, lit);
    cCol = mix(cCol, uCloudLit * 1.25, sunSide * (1.0 - thick) * 0.55);
    cCol += uSunGlow * pow(max(dot(dir, uSunDir), 0.0), 9.0) * 0.55;
    float horizonFade = smoothstep(0.002, 0.048, dir.y);
    float alpha = cover * horizonFade * 0.94;
    col = mix(col, cCol, alpha);
  }

  // subtle dithering against banding
  float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 13.7) - 0.5) / 255.0;
  col += dither * 0.6;
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // World props / road / runoff
  // ---------------------------------------------------------------------------
  const worldVS = H + VERT_ATTRS + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec2 vUV; out vec3 vColor; out vec4 vMat;
void main(){
  vWorld = aPos; vNormal = aNormal; vUV = aUV; vColor = aColor; vMat = aMat;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

  const worldFS = H + NOISE + ATMOS + SHADOW + HEADLAMPS + PBR + `
uniform int uMode;
uniform vec3 uBaseColor;
uniform float uMetallicBias;
uniform float uRoughnessBias;
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uNightLights;
uniform float uTrackLength;
uniform float uLightBoost;
uniform sampler2D uRefl;
uniform mat4 uReflVP;
uniform float uReflOn;
uniform float uWetness;
uniform float uReflStrength;

in vec3 vWorld; in vec3 vNormal; in vec2 vUV; in vec3 vColor; in vec4 vMat;
out vec4 fragColor;

vec3 shadeGeneric(vec3 base, vec3 N, vec3 V, float rough, float metal, float ao){
  vec3 L = uSunDir;
  float sh = shadowSample(vWorld, N, L) * ao;
  float ndl = max(dot(N, L), 0.0);
  vec3 sun = uSunLight * ndl * sh;
  vec3 amb = ambientLight(N) * (0.35 + 0.65 * ao);
  vec3 col = base * (1.0 - metal) * (sun * 0.36 + amb * 0.80);
  vec3 Hv = normalize(L + V);
  float ndh = max(dot(N, Hv), 0.0);
  float gloss = 1.0 - clamp(rough, 0.02, 1.0);
  float specPow = mix(14.0, 420.0, gloss * gloss);
  float spec = pow(ndh, specPow) * (specPow + 8.0) / 28.0;
  vec3 F0 = mix(vec3(0.04), base, metal);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 F = F0 + (max(vec3(1.0 - rough), F0) - F0) * fres;
  vec3 R = reflect(-V, N);
  vec3 env = skyGradient(R);
  if (R.y < 0.0) env = mix(uFogColor, env, 0.25);
  float envF = (1.0 - rough * 0.82) * (0.45 + 0.55 * metal);
  col += env * F * envF * (0.65 + 0.35 * ao);
  col += uSunLight * F * spec * sh * 0.20;
  return col;
}

void main(){
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = uSunDir;
  vec3 outCol;

  if (uMode == 0) {
    // ---------------- generic props (concrete PBR triplanar detail) ----------------
    vec3 base = vColor * uBaseColor;
    float texW = vMat.w;
    float concW = smoothstep(0.74, 0.86, vMat.x) * (1.0 - smoothstep(0.06, 0.28, vMat.y)) * (1.0 - clamp(vMat.z * 3.0, 0.0, 1.0)) * (1.0 - texW);
    if (texW > 0.001) {
      vec3 t = texture(uAtlas, vUV).rgb;
      base = mix(base, t * vColor * uBaseColor, texW);
    }
    float rough = clamp(vMat.x + uRoughnessBias, 0.03, 1.0);
    float metal = clamp(vMat.y + uMetallicBias, 0.0, 1.0);
    vec3 Np = N;
    if (concW > 0.01) {
      vec3 aw = abs(N);
      vec2 cuv; vec3 T; vec3 B;
      if (aw.y >= aw.x && aw.y >= aw.z) { cuv = vWorld.xz * 0.21; T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 0.0, 1.0); }
      else if (aw.x >= aw.z) { cuv = vec2(vWorld.z, -vWorld.y) * 0.23; T = vec3(0.0, 0.0, 1.0); B = vec3(0.0, 1.0, 0.0); }
      else { cuv = vec2(vWorld.x, -vWorld.y) * 0.23; T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 1.0, 0.0); }
      vec4 ca = texture(uPbr, vec3(cuv, 2.0));
      vec4 cn = texture(uPbr, vec3(cuv, 3.0));
      vec3 nT = cn.xyz * 2.0 - 1.0;
      vec3 Tp = normalize(T - N * dot(N, T) + vec3(1e-5));
      vec3 Bp = normalize(cross(N, Tp));
      Np = normalize(N + (Tp * nT.x + Bp * nT.y) * 0.9 * concW);
      // keep the prop tint, inject concrete grain + pores; drives roughness from the PBR map
      float grain = dot(ca.rgb, vec3(0.333)) / 0.60;
      base *= mix(1.0, clamp(grain, 0.55, 1.35), concW * 0.9);
      rough = mix(rough, clamp(cn.a, 0.15, 1.0), concW * 0.75);
    }
    float ao = 0.82 + 0.18 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = shadeGeneric(base, Np, V, rough, metal, ao);
    // HDR emissive elements: LED billboards, neon strips, garage lights, start pods
    float emis = vMat.z;
    if (emis > 0.001) {
      float e = emis * (2.2 + uNightLights * 4.6);
      vec3 ecol = base * (texW > 0.5 ? 1.15 : 1.0);
      col += ecol * e * 1.35;
    }
    col += (ambientLight(Np) * 0.55 + vec3(0.14)) * base * headlampGlow(vWorld, Np) * 2.2;
    outCol = fogApply(col, vWorld);
  } else if (uMode == 1) {
    // ---------------- race asphalt: PBR maps + damp sheen + planar reflection ----------------
    float x = vUV.x; // -1..1 across
    float s = vUV.y; // metres along circuit
    float ax = abs(x);
    vec2 puv = vec2(x * 1.7, s * 0.24);
    vec4 a0 = texture(uPbr, vec3(puv, 0.0)); // albedo + height
    vec4 a1 = texture(uPbr, vec3(puv, 1.0)); // normal + roughness
    vec3 nT = a1.xyz * 2.0 - 1.0;
    vec3 Np = perturbNormalPBR(vec3(0.0, 1.0, 0.0), vWorld, puv, nT, 1.35);

    float nA = fbm(vec2(x * 6.5 + 4.0, s * 0.42));
    float nD = vnoise(vec2(x * 9.0, s * 0.14));
    vec3 alb = a0.rgb * vec3(1.02, 1.03, 1.08) * (0.76 + 0.34 * nA + 0.28 * (nD - 0.5));
    // darker rubbered-in racing line
    float rub = exp(-pow((x - 0.05) / 0.54, 2.0)) * (0.55 + 0.45 * nA);
    alb *= 1.0 - 0.44 * rub;
    // white edge lines
    float edge = smoothstep(0.916, 0.930, ax) * (1.0 - smoothstep(0.958, 0.972, ax));
    float edgeWear = 0.78 + 0.22 * vnoise(vec2(s * 6.0, ax * 12.0));
    float lineM = edge * edgeWear;
    alb = mix(alb, vec3(0.52, 0.53, 0.54) * edgeWear, lineM);
    // start/finish chequered bands (straddling s = 0)
    float TL = uTrackLength;
    float dline = min(s, TL - s);
    float checkM = 0.0;
    if (dline < 1.25) {
      float gx = floor((x * 0.5 + 0.5) * 14.0);
      float gy = floor(s * 2.2);
      float checker = mod(gx + gy, 2.0);
      vec3 c1 = vec3(0.74, 0.74, 0.72) * (0.82 + 0.18 * a1.a);
      vec3 c2 = vec3(0.022, 0.022, 0.026);
      vec3 cc = mix(c2, c1, checker);
      checkM = smoothstep(1.25, 1.17, dline) * smoothstep(0.86, 0.82, ax);
      alb = mix(alb, cc, checkM * 0.96);
    }
    // wetness field: damp asphalt everywhere, mirror-like puddles pooled in the low spots
    float pn = fbm(vec2(x * 1.25 + 2.3, s * 0.045));
    float puddle = smoothstep(0.61 - uWetness * 0.12, 0.72 - uWetness * 0.10, pn);
    puddle *= 1.0 - 0.85 * edge;
    puddle *= 1.0 - 0.90 * lineM;
    puddle *= smoothstep(-0.92, -0.55, x) * (1.0 - smoothstep(0.55, 0.92, x)) * 0.42 + 0.58;
    float damp = 0.52 + 0.48 * fbm(vec2(x * 3.1 + 1.7, s * 0.21));
    float wetMask = clamp(puddle * (0.86 + 0.14 * uWetness) + uWetness * 0.15 * damp, 0.0, 1.0) * (1.0 - 0.82 * checkM) * (1.0 - 0.85 * lineM);
    float rough = mix(clamp(a1.a * 0.95 + 0.10, 0.32, 1.0), 0.035, wetMask);

    float ndl = max(dot(Np, L), 0.0);
    float sh = shadowSample(vWorld, Np, L);
    vec3 diff = alb * (1.0 - wetMask * 0.50) * (uSunLight * ndl * sh * 0.30 + ambientLight(Np) * 0.66);
    // GGX sun glint (the wet-track sparkle)
    vec3 Hv = normalize(L + V);
    float NdH = max(dot(Np, Hv), 0.0), NdV = max(dot(Np, V), 0.001);
    float a2 = rough * rough; a2 *= a2;
    float dn = NdH * NdH * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159 * dn * dn + 1e-5);
    float Fs = pow(1.0 - NdV, 5.0);
    vec3 F = vec3(0.04) + vec3(0.96) * Fs;
    vec3 spec = uSunLight * min(D * 0.22, 36.0) * F * ndl * sh;
    // sky environment sheen
    vec3 env = skyGradient(reflect(-V, Np));
    vec3 col = diff + spec + env * F * (1.0 - rough) * (0.18 + 0.82 * wetMask) * 0.34;

    // planar reflection (rendered from the camera mirrored about y = 0); only wet asphalt & puddles mirror the scene
    vec4 rc = uReflVP * vec4(vWorld, 1.0);
    vec2 ruv = rc.xy / max(rc.w, 1e-4) * 0.5 + 0.5;
    float rip = fbm(vWorld.xz * 1.35 + vec2(0.0, uTime * 0.12));
    vec2 distort = nT.xy * (0.008 + 0.022 * uWetness) * (0.35 + 0.65 * puddle) + (vec2(rip, fbm(vWorld.xz * 1.35 + 7.3)) - 0.5) * 0.008;
    vec3 puddleCol = texture(uRefl, clamp(ruv + distort, 0.003, 0.997)).rgb;
    float edgeFade = smoothstep(0.0, 0.055, ruv.x) * smoothstep(1.0, 0.945, ruv.x) * smoothstep(0.0, 0.055, ruv.y) * smoothstep(1.0, 0.945, ruv.y);
    float reflW = uReflOn * uReflStrength * edgeFade * wetMask * (0.34 + 0.66 * Fs) * (1.0 - 0.30 * rub);
    col = mix(col, puddleCol * vec3(0.80, 0.84, 0.93), clamp(reflW, 0.0, 0.90));
    // fine bright water glints on disturbed ripples
    col += uSunLight * pow(NdH, 900.0) * wetMask * 0.18 * sh;

    col += alb * headlampGlow(vWorld, vec3(0.0, 1.0, 0.0)) * (3.0 - 1.6 * wetMask);
    outCol = fogApply(col, vWorld);
  } else {
    // ---------------- gravel run-off apron (PBR pebbles) ----------------
    float x = vUV.x; // 0..1 across the strip
    float s = vUV.y;
    vec2 puv = vec2(x * 2.1, s * 0.25);
    vec4 g0 = texture(uPbr, vec3(puv, 4.0));
    vec4 g1 = texture(uPbr, vec3(puv, 5.0));
    vec3 nT = g1.xyz * 2.0 - 1.0;
    vec3 Np = perturbNormalPBR(N, vWorld, puv, nT, 1.35);
    float n1 = fbm(vec2(x * 4.5, s * 0.32));
    vec3 gravel = g0.rgb * vec3(1.34, 1.22, 1.04) * (0.72 + 0.44 * n1);
    // darker wet / compacted edge near the kerb
    gravel *= 0.86 + 0.22 * smoothstep(0.0, 1.0, x);
    float rough = clamp(g1.a, 0.35, 1.0);
    vec3 col = shadeGeneric(gravel, Np, V, rough, 0.0, 0.92);
    col += gravel * headlampGlow(vWorld, Np) * 2.6;
    outCol = fogApply(col, vWorld);
  }
  fragColor = vec4(outCol, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Terrain
  // ---------------------------------------------------------------------------
  const terrainVS = H + VERT_ATTRS + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor;
void main(){
  vWorld = aPos; vNormal = aNormal; vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

  const terrainFS = H + NOISE + ATMOS + SHADOW + HEADLAMPS + PBR + `
uniform float uTime;
in vec3 vWorld; in vec3 vNormal; in vec3 vColor;
out vec4 fragColor;

void main(){
  vec3 N = normalize(vNormal);
  vec3 L = uSunDir, V = normalize(uCamPos - vWorld);
  float dist = length(vWorld - uCamPos);
  // PBR grass/soil detail maps (two scales), weighted to grass-covered ground
  float grassW = clamp((vColor.g - vColor.b) * 5.0 + 0.25, 0.2, 1.0);
  vec2 tuvA = vWorld.xz * 0.115;
  vec2 tuvB = vWorld.xz * 0.026 + 0.37;
  vec4 t0 = texture(uPbr, vec3(tuvA, 16.0));
  vec4 t1 = texture(uPbr, vec3(tuvA, 17.0));
  vec4 t0b = texture(uPbr, vec3(tuvB, 16.0));
  float nearF = 1.0 - smoothstep(60.0, 330.0, dist);
  vec3 Np = perturbNormalPBR(N, vWorld, tuvA, t1.xyz * 2.0 - 1.0, 1.25 * mix(0.0, 1.0, nearF));
  vec3 detail = t0.rgb * 1.42 + t0b.rgb * 0.34;
  vec3 base = vColor * mix(vec3(1.0), detail, grassW);
  float n1 = fbm3(vWorld.xz * 0.035 + 2.0);
  base *= 0.84 + 0.30 * n1;

  float rough = clamp(t1.a, 0.5, 1.0);
  float sh = shadowSample(vWorld, Np, L);
  float ndl = max(dot(Np, L), 0.0);
  vec3 col = base * (uSunLight * ndl * sh * 0.30 + ambientLight(Np) * (0.62 + 0.20 * (1.0 - rough)));
  // specular sheen from damp grass + backlit wrap
  vec3 Hv = normalize(L + V);
  col += uSunLight * pow(max(dot(Np, Hv), 0.0), 42.0) * 0.045 * (1.0 - rough) * sh * grassW;
  col += base * uSunLight * 0.035 * max(dot(N, normalize(L + vec3(0.0, 0.35, 0.0))), 0.0);
  col += base * headlampGlow(vWorld, N) * 3.6;
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Distant mountains
  // ---------------------------------------------------------------------------
  const mountainVS = H + VERT_ATTRS + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor;
void main(){
  vWorld = aPos; vNormal = aNormal; vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

  const mountainFS = H + NOISE + ATMOS + `
in vec3 vWorld; in vec3 vNormal; in vec3 vColor;
out vec4 fragColor;
void main(){
  vec3 N = normalize(vNormal);
  vec3 L = uSunDir;
  float ndl = max(dot(N, L), 0.0);
  vec3 base = vColor * (0.86 + 0.28 * fbm3(vWorld.xz * 0.012));
  vec3 col = base * (uSunLight * ndl * 0.30 + ambientLight(N) * 0.62);
  // aerial perspective: distance + altitude haze
  vec3 v = vWorld - uCamPos; float dist = length(v);
  float haze = 1.0 - exp(-dist * uFogDensity * 0.72);
  vec3 hazeCol = mix(fogColorDir(v / dist), uSkyHorizon, 0.25);
  haze = clamp(haze + max(vWorld.y, 0.0) * 0.00007, 0.0, 0.97);
  col = mix(col, hazeCol, haze);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Ocean
  // ---------------------------------------------------------------------------
  const oceanVS = H + VERT_ATTRS + `
uniform mat4 uViewProj;
out vec3 vWorld;
void main(){
  vWorld = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

  const oceanFS = H + NOISE + ATMOS + `
uniform float uTime;
in vec3 vWorld;
out vec4 fragColor;

vec2 waveGrad(vec2 p, float t){
  vec2 g = vec2(0.0);
  // direction, wavelength, amplitude, speed
  const int N = 6;
  vec2 dirs[6] = vec2[6](vec2(0.86, 0.51), vec2(0.62, -0.78), vec2(-0.32, 0.95), vec2(0.95, -0.31), vec2(0.32, 0.95), vec2(-0.70, 0.71));
  float lens[6] = float[6](47.0, 29.0, 17.0, 9.5, 5.2, 2.9);
  float amps[6] = float[6](0.62, 0.42, 0.26, 0.15, 0.08, 0.045);
  float spds[6] = float[6](4.2, 5.6, 7.0, 8.5, 10.5, 12.5);
  for (int i = 0; i < N; i++) {
    vec2 d = normalize(dirs[i]);
    float k = 6.28318 / lens[i];
    float ph = dot(d, p) * k + t * spds[i] * k * 0.55;
    float c = cos(ph);
    g += d * k * amps[i] * c;
  }
  return g;
}

void main(){
  vec2 p = vWorld.xz;
  float t = uTime;
  float dist = length(vWorld - uCamPos);
  vec2 g = waveGrad(p, t);
  // far away flatten normals to avoid scintillating aliasing
  float atten = 1.0 / (1.0 + dist * 0.0011);
  g *= mix(0.35, 1.0, atten);
  // fine ripples
  float e = 0.55;
  float n0 = fbm3(p * 0.35 + vec2(t * 0.25, -t * 0.18));
  float nx = fbm3((p + vec2(e, 0.0)) * 0.35 + vec2(t * 0.25, -t * 0.18));
  float nz = fbm3((p + vec2(0.0, e)) * 0.35 + vec2(t * 0.25, -t * 0.18));
  g += vec2(nx - n0, nz - n0) / e * 0.22 * atten;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(uCamPos - vWorld);
  float ndv = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.008;
  vec3 refl = skyGradient(R);
  vec3 deep = vec3(0.007, 0.036, 0.060) + vec3(0.010, 0.045, 0.048) * (n0 - 0.5);
  vec3 col = mix(deep, refl, clamp(fres * 1.12, 0.0, 1.0));
  // sun glitter path
  vec3 Hv = normalize(V + uSunDir);
  float ndh = max(dot(N, Hv), 0.0);
  float glit = pow(ndh, 520.0) * 5.5 + pow(ndh, 70.0) * 0.40;
  float sparkle = 0.55 + 0.45 * step(0.42, vnoise(p * 1.8 + vec2(t * 0.7, t * 0.4)));
  col += uSunLight * glit * sparkle * 0.42;
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Cars
  // ---------------------------------------------------------------------------
  const carVS = H + VERT_ATTRS + `
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld; out vec3 vNormal; out vec3 vLocal; out vec2 vUV;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vLocal = aPos;
  vUV = aUV;
  vNormal = normalize(mat3(uModel) * aNormal);
  gl_Position = uViewProj * w;
}`;

  const carFS = H + NOISE + ATMOS + SHADOW + PBR + `
uniform int uMatId;
uniform vec3 uPaintA;
uniform vec3 uPaintB;
uniform vec3 uPaintC;
uniform vec3 uMetalColor;
uniform float uBrakeLight;
uniform float uHeadLight;
uniform float uCarNight;
uniform float uShadowStrength;
uniform float uCarImpact;

in vec3 vWorld; in vec3 vNormal; in vec3 vLocal; in vec2 vUV;
out vec4 fragColor;

vec3 groundBounce(vec3 R, vec3 env){
  if (R.y < 0.0) {
    vec3 gnd = mix(uFogColor * 0.75, uSkyGround * 0.8, clamp(-R.y * 2.5, 0.0, 1.0));
    env = mix(gnd, env, clamp(1.0 + R.y * 5.0, 0.0, 1.0));
  }
  return env;
}

void main(){
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = uSunDir;
  vec3 amb = ambientLight(N);
  vec3 Hv = normalize(L + V);
  vec3 col;

  if (uMatId == 0 || uMatId == 7) {
    // ---- metallic paint + clear coat, micro-flake + orange peel from PBR maps ----
    vec2 puv = vec2(vLocal.x * 0.9 + vLocal.z * 0.12, vLocal.z * 0.9 + vLocal.y * 0.2);
    vec4 pa = texture(uPbr, vec3(puv, 12.0)); // flake brightness + density
    vec4 pn = texture(uPbr, vec3(puv, 13.0)); // micro normal + roughness
    vec3 Np = perturbNormalPBR(N, vWorld, puv, pn.xyz * 2.0 - 1.0, 0.42);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 sun = uSunLight * ndl * sh;
    vec3 env = groundBounce(reflect(-V, Np), skyGradient(reflect(-V, Np)));
    vec3 albedo = uPaintA;
    if (uMatId == 0) {
      float ax = abs(vLocal.x);
      float stripe = smoothstep(0.180, 0.170, ax) * smoothstep(0.058, 0.068, ax);
      float pin = smoothstep(0.215, 0.205, ax) * smoothstep(0.192, 0.200, ax);
      albedo = mix(albedo, uPaintB, clamp(stripe, 0.0, 1.0));
      albedo = mix(albedo, uPaintC, clamp(pin, 0.0, 1.0) * 0.92);
      // dark hood vents (two slots)
      float vent = smoothstep(0.26, 0.31, ax) * (1.0 - smoothstep(0.52, 0.57, ax))
                 * smoothstep(-1.86, -1.80, vLocal.z) * (1.0 - smoothstep(-1.38, -1.32, vLocal.z))
                 * smoothstep(0.60, 0.72, vLocal.y);
      albedo = mix(albedo, vec3(0.015, 0.016, 0.02), clamp(vent, 0.0, 1.0));
      // subtle darker boot / engine cover panel
      float rearDeck = smoothstep(1.36, 1.48, vLocal.z) * smoothstep(0.76, 0.84, vLocal.y) * (1.0 - smoothstep(0.42, 0.50, ax));
      albedo *= 1.0 - 0.10 * rearDeck;
    } else {
      albedo = uPaintC;
    }
    albedo *= 0.88 + 0.16 * pa.r;
    vec3 F0 = mix(vec3(0.055), albedo, 0.62);
    vec3 F = F0 + (1.0 - F0) * fres;
    vec3 diffuse = albedo * (sun * 0.36 + amb * 0.55);
    vec3 metalEnv = albedo * env * 0.16;
    vec3 coatEnv = env * F * (0.62 + 0.38 * fres) * (1.04 - pn.a * 0.35);
    float clearSpec = pow(ndh, 380.0) * 2.7 + pow(ndh, 56.0) * 0.22;
    col = diffuse + metalEnv + coatEnv + uSunLight * clearSpec * sh * (1.08 - pn.a * 0.45);
    // metallic flake sparkle under direct sun
    float flake = smoothstep(0.42, 0.95, pa.g);
    float sparkle = pow(max(dot(Np, Hv), 0.0), 190.0);
    col += albedo * flake * (0.10 + 2.2 * sparkle) * (0.30 + 0.70 * sh);
    col += uAmbientSky * fres * 0.22;
    // crash impact flash & damage overlay
    float impact = uCarImpact;
    if (impact > 0.0) {
      // flash white/red on impact, proportional to impact strength
      float flash = smoothstep(0.3, 0.7, impact);
      col = mix(col, vec3(1.0, 0.4, 0.3) * flash, 0.20 * impact);
      // add slight desaturation/roughness effect from damage
      col = mix(col, albedo * 0.4 + vec3(0.1, 0.1, 0.1) * 0.6, 0.15 * impact);
    }
    col *= 0.72 + 0.28 * smoothstep(0.10, 0.46, vLocal.y + max(N.y, 0.0) * 0.25);
  } else if (uMatId == 1) {
    // ---- tinted glass canopy with droplet roughness / normal break-up ----
    vec2 guv = vec2(vLocal.x * 0.8, vLocal.z * 0.75 + vLocal.y * 0.3) * 1.6;
    vec4 ga = texture(uPbr, vec3(guv, 14.0));
    vec4 gn = texture(uPbr, vec3(guv, 15.0));
    vec3 Np = perturbNormalPBR(N, vWorld, guv, gn.xyz * 2.0 - 1.0, 0.30);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 env = groundBounce(reflect(-V, Np), skyGradient(reflect(-V, Np)));
    vec3 base = vec3(0.008, 0.012, 0.018);
    float dirt = clamp((0.92 - ga.r) * 3.0, 0.0, 1.0);
    float rough = clamp(gn.a, 0.03, 0.45);
    col = base * (uSunLight * ndl * sh * 0.16 + amb * 0.55) * (1.0 + dirt * 0.8);
    col += env * (0.075 + 0.925 * fres) * (1.05 - rough * 0.42);
    col += uSunLight * (pow(ndh, 500.0) * 3.4 + pow(ndh, 48.0) * 0.18) * sh * (1.1 - rough);
  } else if (uMatId == 2) {
    // ---- carbon fibre: real 2x2 twill weave maps (albedo + normal) ----
    vec3 aw = abs(N);
    vec2 cuv = aw.y > 0.55 ? vLocal.xz : (aw.x > aw.z ? vec2(vLocal.z, vLocal.y) : vec2(vLocal.x, vLocal.y));
    cuv *= 4.6;
    vec4 ca = texture(uPbr, vec3(cuv, 6.0));
    vec4 cn = texture(uPbr, vec3(cuv, 7.0));
    vec3 Np = perturbNormalPBR(N, vWorld, cuv, cn.xyz * 2.0 - 1.0, 0.55);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 env = skyGradient(reflect(-V, Np));
    if (reflect(-V, Np).y < 0.0) env = mix(uFogColor * 0.7, env, 0.25);
    vec3 base = ca.rgb * 0.62;
    col = base * (uSunLight * ndl * sh * 0.42 + amb * 0.85 * (0.72 + 0.40 * ca.a));
    col += env * (0.04 + 0.96 * fres) * 0.36 * (0.55 + 0.72 * ca.a);
    col += uSunLight * pow(ndh, 140.0) * 0.34 * sh * (0.40 + 1.2 * ca.a);
  } else if (uMatId == 3) {
    // ---- tyre rubber: sidewall/tread maps in cylindrical coords ----
    float ang = atan(vLocal.z, vLocal.y);
    vec2 tuv = vec2(ang * 0.15915 + 0.5, vLocal.x * 1.3) * vec2(2.2, 1.2);
    vec4 ra = texture(uPbr, vec3(tuv, 8.0));
    vec4 rn = texture(uPbr, vec3(tuv, 9.0));
    vec3 Np = perturbNormalPBR(N, vWorld, tuv, rn.xyz * 2.0 - 1.0, 0.85);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 base = ra.rgb * 0.42;
    col = base * (uSunLight * ndl * sh * 0.50 + amb * 1.10);
    col += skyGradient(reflect(-V, Np)) * 0.016 * (0.25 + fres);
    col += uSunLight * pow(ndh, 22.0) * 0.05 * sh;
  } else if (uMatId == 4) {
    // ---- machined metal (rims, exhausts, trims): brushed maps ----
    vec3 aw = abs(N);
    vec2 muv = (aw.x > 0.6 ? vec2(vLocal.z, vLocal.y) : (aw.y > 0.6 ? vec2(vLocal.x, vLocal.z * 0.5 + 0.2) : vec2(vLocal.x, vLocal.y))) * 3.2;
    vec4 ma = texture(uPbr, vec3(muv, 10.0));
    vec4 mn = texture(uPbr, vec3(muv, 11.0));
    vec3 Np = perturbNormalPBR(N, vWorld, muv, mn.xyz * 2.0 - 1.0, 0.55);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 env = groundBounce(reflect(-V, Np), skyGradient(reflect(-V, Np)));
    vec3 base = uMetalColor * (0.55 + 0.55 * ma.r);
    vec3 F = base + (1.0 - base) * fres * 0.55;
    col = base * (uSunLight * ndl * sh * 0.055 + amb * 0.10);
    col += env * F * (0.72 + 0.28 * fres) * (0.82 + 0.26 * ma.g);
    col += uSunLight * (pow(ndh, 180.0) * 1.5 + pow(ndh, 32.0) * 0.18) * sh;
  } else if (uMatId == 5) {
    // ---- LED headlights (HDR emissive -> bloom) ----
    vec3 base = vec3(0.95, 0.97, 1.0);
    col = base * uHeadLight * (5.4 + uCarNight * 1.8) + skyGradient(reflect(-V, N)) * 0.25;
    col += vec3(1.0, 0.95, 0.85) * pow(max(dot(N, L), 0.0), 2.0) * 0.6;
  } else if (uMatId == 6) {
    // ---- LED tail lights (HDR emissive, surges under braking) ----
    vec3 base = vec3(1.0, 0.035, 0.018);
    col = base * uBrakeLight * (2.5 + uCarNight * 1.8) + skyGradient(reflect(-V, N)) * 0.10;
  } else {
    // ---- matte dark trim / interior ----
    float ndl = max(dot(N, L), 0.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 base = vec3(0.014, 0.015, 0.018);
    col = base * (uSunLight * ndl * sh * 0.45 + amb * 0.9) + skyGradient(reflect(-V, N)) * 0.035 * (0.4 + fres);
  }

  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Shadow pass
  // ---------------------------------------------------------------------------
  const shadowVS = H + `
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main(){ gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;
  const shadowFS = H + `
void main(){}`;

  // ---------------------------------------------------------------------------
  // Instanced geometry (trees, crowd, tyre walls): per-instance attributes at locations 5..7
  // iXA = (pos xyz, yaw rad), iXB = (scale xyz, phase 0..1), iTint = (rgb tint, wind: + sway m, - crowd bob)
  // ---------------------------------------------------------------------------
  const instVS = H + VERT_ATTRS + INST_ATTRS + `
uniform mat4 uViewProj;
uniform float uTime;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor; out vec4 vMat;
void main(){
  vec3 p = aPos * iXB.xyz;
  float wind = iTint.w;
  float ph = iXB.w * 6.28318;
  if (wind > 0.0) {
    float k = max(p.y - 0.6, 0.0);
    float s1 = sin(uTime * 1.55 + ph * 6.283 + iXA.x * 0.11 + iXA.z * 0.07);
    float s2 = sin(uTime * 2.65 + ph * 11.0 + iXA.x * 0.19);
    p.x += (s1 * 0.65 + s2 * 0.35) * wind * k * 0.042;
    p.z += (s2 * 0.55 - s1 * 0.25) * wind * k * 0.030;
  } else if (wind < 0.0) {
    // spectators bob and sway on the terraces
    p.y += (0.5 + 0.5 * sin(uTime * 2.1 + ph * 21.0)) * (-wind) * 0.055 * max(p.y, 0.0);
    p.x += sin(uTime * 0.9 + ph * 9.0) * (-wind) * 0.012;
  }
  float c = cos(iXA.w), s = sin(iXA.w);
  vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iXA.xyz;
  vWorld = w;
  vec3 n = aNormal / max(iXB.xyz, vec3(0.001));
  vNormal = normalize(vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c));
  float tintSel = step(0.5, aMat.z);
  vColor = aColor * mix(vec3(1.0), iTint.rgb, tintSel);
  vMat = aMat;
  gl_Position = uViewProj * vec4(w, 1.0);
}`;

  const instFS = H + NOISE + ATMOS + SHADOW + `
uniform float uNightLights;
in vec3 vWorld; in vec3 vNormal; in vec3 vColor; in vec4 vMat;
out vec4 fragColor;
void main(){
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = uSunDir;
  vec3 base = vColor;
  float rough = clamp(vMat.x, 0.05, 1.0), metal = clamp(vMat.y, 0.0, 1.0);
  float wrap = clamp(vMat.w, 0.0, 1.0);
  float ao = 0.80 + 0.20 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float sh = shadowSample(vWorld, N, L) * ao;
  float ndl = max(dot(N, L), 0.0);
  float back = max(dot(N, L) * 0.5 + 0.5, 0.0);
  // leaf translucency / wrapped diffuse for foliage and fabric
  vec3 sun = uSunLight * mix(ndl, back * back, wrap * 0.85) * sh;
  vec3 amb = ambientLight(N) * (0.35 + 0.65 * ao);
  vec3 col = base * (1.0 - metal * 0.7) * (sun * 0.34 + amb * 0.84);
  vec3 Hv = normalize(L + V);
  float ndh = max(dot(N, Hv), 0.0);
  float gloss = 1.0 - rough;
  float specPow = mix(10.0, 150.0, gloss * gloss);
  float spec = pow(ndh, specPow) * (specPow + 8.0) / 28.0;
  vec3 F0 = mix(vec3(0.04), base, metal);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 F = F0 + (max(vec3(1.0 - rough), F0) - F0) * fres;
  vec3 R = reflect(-V, N);
  vec3 env = skyGradient(R);
  if (R.y < 0.0) env = mix(uFogColor, env, 0.22);
  col += env * F * (1.0 - rough * 0.85) * (0.30 + 0.55 * metal + 0.22 * gloss) * (0.58 + 0.42 * ao);
  col += uSunLight * F * spec * sh * 0.06;
  // warm rim scatter for backlit foliage at golden hour
  col += base * uSunGlow * pow(1.0 - max(dot(N, V), 0.0), 3.0) * wrap * 0.12 * (0.4 + 0.6 * sh);
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  const shadowInstVS = H + `
layout(location=0) in vec3 aPos;
layout(location=5) in vec4 iXA;
layout(location=6) in vec4 iXB;
uniform mat4 uLightVP;
void main(){
  vec3 p = aPos * iXB.xyz;
  float c = cos(iXA.w), s = sin(iXA.w);
  vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iXA.xyz;
  gl_Position = uLightVP * vec4(w, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Volumetric headlamp beams (additive camera-facing quads, twilight)
  // ---------------------------------------------------------------------------
  const beamVS = H + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in vec2 aUV;
uniform mat4 uViewProj;
out vec3 vCol; out vec2 vUV;
void main(){ vCol = aColor.rgb; vUV = aUV; gl_Position = uViewProj * vec4(aPos, 1.0); }`;
  const beamFS = H + `
in vec3 vCol; in vec2 vUV; out vec4 fragColor;
void main(){
  float x = abs(vUV.x * 2.0 - 1.0);
  float across = 1.0 - x; across = across * across;
  float along = smoothstep(0.0, 0.10, vUV.y) * (1.0 - smoothstep(0.30, 1.0, vUV.y));
  float a = across * along;
  fragColor = vec4(vCol * a, a);
}`;

  // ---------------------------------------------------------------------------
  // Volumetric light: screen-space sun shafts (radial march over the HDR scene)
  // ---------------------------------------------------------------------------
  const godrayFS = H + `
uniform sampler2D uTex;
uniform vec2 uSun;       // sun screen uv (clamped into frame)
uniform float uAspect;
uniform float uStrength;
uniform float uSteps;
uniform float uThreshold;
uniform float uTime;
in vec2 vUV;
out vec4 fragColor;
float gh12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec2 uv = vUV;
  vec2 delta = (uSun - uv) * 0.94;
  float distToSun = length((uSun - uv) * vec2(uAspect, 1.0));
  delta /= max(uSteps, 1.0);
  float jitter = gh12(gl_FragCoord.xy + fract(uTime) * 71.3);
  vec2 p = uv + delta * jitter;
  vec3 acc = vec3(0.0);
  float decay = 1.0, wsum = 0.0;
  for (int i = 0; i < 36; i++) {
    if (float(i) >= uSteps) break;
    vec3 s = texture(uTex, clamp(p, 0.002, 0.998)).rgb;
    float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
    // only genuinely bright (sun disc / HDR sky) samples feed the shafts; dark occluders carve them
    float m = smoothstep(uThreshold, uThreshold + 1.8, l);
    acc += s * m * decay;
    wsum += decay;
    decay *= 0.935;
    p += delta;
  }
  acc /= max(wsum, 1e-4);
  // energy concentrates near the sun and fades out toward the frame edges
  float fall = 0.42 + 0.58 / (1.0 + distToSun * 1.7);
  vec2 e = smoothstep(0.0, 0.07, uv) * smoothstep(1.0, 0.93, uv);
  float edge = e.x * e.y;
  fragColor = vec4(min(acc * uStrength * fall * edge, vec3(6.0)), 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Particles (smoke, dust, sparks, boost flames)
  // ---------------------------------------------------------------------------
  const particleVS = H + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in vec2 aParams; // x=size(m), y=kind
uniform mat4 uViewProj;
uniform vec2 uViewport;
out vec4 vColor;
out float vKind;
void main(){
  vec4 vp = uViewProj * vec4(aPos, 1.0);
  gl_Position = vp;
  float px = aParams.x * uViewport.y / max(vp.w, 0.3) * 1.1;
  gl_PointSize = clamp(px, 1.5, 420.0);
  vColor = aColor;
  vKind = aParams.y;
}`;
  const particleFS = H + NOISE + `
in vec4 vColor;
in float vKind;
out vec4 fragColor;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float soft = smoothstep(1.0, 0.0, r);
  soft = soft * soft;
  float a = vColor.a * soft;
  // slightly denser centre for smoke-like puffs
  float core = smoothstep(0.75, 0.15, r);
  vec3 rgb = vColor.rgb * (0.82 + 0.22 * core);
  fragColor = vec4(rgb * a, a);
}`;

  // ---------------------------------------------------------------------------
  // Decals: skid marks + contact shadows (premultiplied alpha)
  // ---------------------------------------------------------------------------
  const decalVS = H + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in vec2 aUV;
uniform mat4 uViewProj;
out vec4 vColor; out vec2 vUV;
void main(){
  vColor = aColor; vUV = aUV;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;
  const decalFS = H + `
uniform float uSkid;
in vec4 vColor; in vec2 vUV;
out vec4 fragColor;
void main(){
  float a = vColor.a;
  if (uSkid < 0.5) {
    // soft blob shadow mode: uv is a 0..1 quad
    float r = length(vUV - vec2(0.5)) * 2.0;
    a *= smoothstep(1.0, 0.2, r);
  } else {
    // skid strip: uv.x across fades at edges
    a *= smoothstep(0.0, 0.3, vUV.x) * smoothstep(1.0, 0.7, vUV.x);
  }
  fragColor = vec4(vColor.rgb * a, a);
}`;

  // ---------------------------------------------------------------------------
  // Post-processing
  // ---------------------------------------------------------------------------
  const postVS = H + `
out vec2 vUV;
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUV = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

  const bloomDownFS = H + `
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThreshold;
in vec2 vUV;
out vec4 fragColor;
vec3 fetch(vec2 uv){ return texture(uTex, uv).rgb; }
void main(){
  vec2 t = uTexel;
  vec3 A = fetch(vUV + t * vec2(-2.0, -2.0));
  vec3 B = fetch(vUV + t * vec2( 0.0, -2.0));
  vec3 C = fetch(vUV + t * vec2( 2.0, -2.0));
  vec3 D = fetch(vUV + t * vec2(-2.0,  0.0));
  vec3 E = fetch(vUV);
  vec3 F = fetch(vUV + t * vec2( 2.0,  0.0));
  vec3 G = fetch(vUV + t * vec2(-2.0,  2.0));
  vec3 Hh = fetch(vUV + t * vec2( 0.0,  2.0));
  vec3 I = fetch(vUV + t * vec2( 2.0,  2.0));
  vec3 J = fetch(vUV + t * vec2(-1.0, -1.0));
  vec3 K = fetch(vUV + t * vec2( 1.0, -1.0));
  vec3 L = fetch(vUV + t * vec2(-1.0,  1.0));
  vec3 M = fetch(vUV + t * vec2( 1.0,  1.0));
  vec3 col = E * 0.125 + (A + C + G + I) * 0.03125 + (B + D + F + Hh) * 0.0625 + (J + K + L + M) * 0.125;
  if (uFirst > 0.5) {
    float br = max(col.r, max(col.g, col.b));
    float soft = clamp(br - uThreshold + 0.35, 0.0, 0.7);
    soft = soft * soft / 1.4;
    float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
    col *= max(contrib, 0.0) * 1.35;
    col = min(col, vec3(20.0));
  }
  fragColor = vec4(col, 1.0);
}`;

  const bloomUpFS = H + `
uniform sampler2D uLow;
uniform sampler2D uBase;
uniform vec2 uLowTexel;
uniform float uLowWeight;
uniform float uBaseWeight;
in vec2 vUV;
out vec4 fragColor;
void main(){
  vec2 t = uLowTexel;
  vec3 up = texture(uLow, vUV).rgb * 4.0;
  up += (texture(uLow, vUV + t * vec2(1.0, 0.0)).rgb + texture(uLow, vUV - t * vec2(1.0, 0.0)).rgb
       + texture(uLow, vUV + t * vec2(0.0, 1.0)).rgb + texture(uLow, vUV - t * vec2(0.0, 1.0)).rgb) * 2.0;
  up += (texture(uLow, vUV + t * vec2(1.0, 1.0)).rgb + texture(uLow, vUV + t * vec2(-1.0, 1.0)).rgb
       + texture(uLow, vUV + t * vec2(1.0, -1.0)).rgb + texture(uLow, vUV + t * vec2(-1.0, -1.0)).rgb);
  up /= 16.0;
  vec3 base = texture(uBase, vUV).rgb;
  fragColor = vec4(up * uLowWeight + base * uBaseWeight, 1.0);
}`;

  const compositeFS = H + NOISE + `
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uRays;
uniform sampler3D uLUT;
uniform float uRaysStrength;
uniform float uLutOn;
uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;
uniform float uSpeedBlur;
uniform float uBoost;
uniform float uBloomStrength;
uniform float uSaturation;
uniform float uContrast;
uniform float uVignette;
uniform float uFade;
uniform float uGrain;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform vec3 uSunScreen; // xy uv, z intensity
uniform float uChromatic;
uniform float uAntialias;
in vec2 vUV;
out vec4 fragColor;

float luminance(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 fxaa(vec2 uv){
  vec2 px = 1.0 / uResolution;
  vec3 cM = texture(uScene, uv).rgb;
  float lM = luminance(cM);
  float lN = luminance(texture(uScene, uv + vec2(0.0, px.y)).rgb);
  float lS = luminance(texture(uScene, uv - vec2(0.0, px.y)).rgb);
  float lE = luminance(texture(uScene, uv + vec2(px.x, 0.0)).rgb);
  float lW = luminance(texture(uScene, uv - vec2(px.x, 0.0)).rgb);
  float lMin = min(lM, min(min(lN, lS), min(lE, lW)));
  float lMax = max(lM, max(max(lN, lS), max(lE, lW)));
  vec2 dir = vec2(-(lN - lS), (lE - lW));
  float reduce = max((lN + lS + lE + lW) * 0.03125, 0.0078125);
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * px;
  vec3 cA = 0.5 * (texture(uScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(uScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 cB = cA * 0.5 + 0.25 * (texture(uScene, uv + dir * -0.5).rgb + texture(uScene, uv + dir * 0.5).rgb);
  float lB = luminance(cB);
  if (lB < lMin || lB > lMax) return cA;
  return cB;
}

vec3 aces(vec3 x){
  x = max(x, 0.0);
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 sceneCA(vec2 uv, float ca){
  vec2 d = uv - 0.5;
  float amt = ca * (0.35 + dot(d, d) * 3.8);
  vec3 c;
  c.r = texture(uScene, uv + d * amt).r;
  c.g = texture(uScene, uv).g;
  c.b = texture(uScene, uv - d * amt).b;
  return c;
}

vec3 lensFlare(vec2 uv){
  vec2 sp = uSunScreen.xy;
  float on = uSunScreen.z;
  if (on < 0.01) return vec3(0.0);
  vec3 col = vec3(0.0);
  // occlusion approximation from scene brightness at sun
  vec3 sc = texture(uScene, clamp(sp, 0.002, 0.998)).rgb;
  float occl = smoothstep(0.35, 2.2, luminance(sc));
  on *= occl;
  // anamorphic streak
  float dy = (uv.y - sp.y) * uResolution.y / uResolution.x;
  float dx = abs(uv.x - sp.x);
  float streak = exp(-abs(dy) * 150.0) * exp(-dx * 2.8) * 0.34 + exp(-abs(dy) * 38.0) * exp(-dx * 5.5) * 0.10;
  col += vec3(1.0, 0.78, 0.55) * streak * on;
  // ghosts along sun->centre axis
  vec2 axis = vec2(0.5) - sp;
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    float scale = 0.45 + f * 0.42;
    vec2 gp = sp + axis * scale;
    float r = 0.030 + f * 0.020;
    float d = length((uv - gp) * vec2(uResolution.x / uResolution.y, 1.0));
    float g = smoothstep(r, r * 0.62, d) * (0.055 - f * 0.009);
    vec3 tint = mix(vec3(1.0, 0.62, 0.32), vec3(0.40, 0.62, 1.0), fract(float(i) * 0.37 + 0.2));
    col += tint * g * on;
  }
  // halo ring
  vec2 an = (uv - sp) * vec2(uResolution.x / uResolution.y, 1.0);
  float rr = length(an);
  float ring = smoothstep(0.012, 0.0, abs(rr - 0.23)) * 0.06;
  col += vec3(1.0, 0.5, 0.3) * ring * on;
  return col;
}

void main(){
  vec2 uv = vUV;
  vec2 d = uv - 0.5;
  float ca = uChromatic + uBoost * 0.0035;
  vec3 col = uAntialias > 0.5 ? fxaa(uv) : sceneCA(uv, ca * 0.6);
  col = mix(col, col + (sceneCA(uv, ca * 1.6) - col) * 0.55, clamp(uBoost * 0.8 + uChromatic * 14.0, 0.0, 0.75));

  // radial speed blur (stronger toward the edges and under boost)
  if (uSpeedBlur > 0.004) {
    vec3 acc = col; float wsum = 1.0;
    for (int i = 1; i <= 3; i++) {
      float f = float(i) / 3.0;
      vec2 off = d * f * 0.05 * uSpeedBlur;
      float w = 1.0 - f * 0.5;
      acc += sceneCA(uv + off, ca * 0.6) * w;
      wsum += w;
    }
    float edge = smoothstep(0.10, 0.62, length(d));
    col = mix(col, acc / wsum, uSpeedBlur * (0.20 + 0.55 * edge));
  }

  // bloom (HDR emissive glow)
  vec3 bloom = texture(uBloom, uv).rgb;
  col += bloom * uBloomStrength * (1.0 + uBoost * 0.14);

  // subtle directional halation around very bright areas
  col += bloom * bloom * 0.045;

  // volumetric light shafts (sun through haze and around silhouettes)
  if (uRaysStrength > 0.001) {
    vec3 rays = texture(uRays, uv).rgb;
    col += rays * uRaysStrength;
  }

  // lens flare
  col += lensFlare(uv);

  // filmic tone mapping
  col *= uExposure;
  col = aces(col);

  if (uLutOn > 0.5) {
    // display-referred 3D LUT colour grade (split-tone, S-curve contrast, lift/gamma/gain, saturation)
    vec3 g = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
    g = texture(uLUT, g * (31.0 / 32.0) + (0.5 / 32.0)).rgb;
    col = g;
  } else {
    // legacy analytic grade (fallback when LUTs are unavailable)
    float l0 = luminance(col);
    col = mix(vec3(l0), col, uSaturation);
    col += uShadowTint * (1.0 - smoothstep(0.0, 0.60, l0)) * 0.22;
    col += uHighlightTint * smoothstep(0.45, 1.0, l0) * 0.10;
    col = clamp(col, 0.0, 1.0);
    vec3 sc = col * col * (3.0 - 2.0 * col);
    col = mix(col, sc, clamp(uContrast, 0.0, 1.0));
    col = pow(col, vec3(1.0 / 2.2));
  }
  float l = luminance(col);

  // vignette
  float vig = smoothstep(0.28, 0.92, length(d * vec2(1.0, 0.86)) * 1.22);
  col *= 1.0 - uVignette * vig;

  // film grain
  float grain = hash12(gl_FragCoord.xy * 0.71 + fract(uTime * 0.37) * 291.0) - 0.5;
  col += grain * uGrain * (0.55 + 0.45 * (1.0 - l));

  col *= uFade;
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  global.Shaders = {
    sky: { vs: skyVS, fs: skyFS },
    world: { vs: worldVS, fs: worldFS },
    terrain: { vs: terrainVS, fs: terrainFS },
    mountain: { vs: mountainVS, fs: mountainFS },
    ocean: { vs: oceanVS, fs: oceanFS },
    car: { vs: carVS, fs: carFS },
    shadow: { vs: shadowVS, fs: shadowFS },
    shadowInst: { vs: shadowInstVS, fs: shadowFS },
    inst: { vs: instVS, fs: instFS },
    beam: { vs: beamVS, fs: beamFS },
    particle: { vs: particleVS, fs: particleFS },
    decal: { vs: decalVS, fs: decalFS },
    postVS: postVS,
    bloomDown: { vs: postVS, fs: bloomDownFS },
    bloomUp: { vs: postVS, fs: bloomUpFS },
    godray: { vs: postVS, fs: godrayFS },
    composite: { vs: postVS, fs: compositeFS }
  };
})(window);
