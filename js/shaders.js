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
float ridgedFbm(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 3; i++) {
    float r = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    s += a * r * r;
    p = m * p + 5.9;
    a *= 0.5;
  }
  return s;
}
// Dual-layer refractive water caustics pattern (procedural interference / cellular ridges)
float causticLayer(vec2 p, float t){
  vec2 uv = p * 0.24;
  float a = sin(uv.x * 3.1 + t * 1.35 + sin(uv.y * 2.4 - t * 0.9))
          + cos(uv.y * 2.8 - t * 1.15 + sin(uv.x * 3.3 + t * 0.8));
  vec2 uv2 = vec2(uv.x * 0.82 - uv.y * 0.57, uv.x * 0.57 + uv.y * 0.82) * 1.38;
  float b = sin(uv2.x * 3.4 - t * 1.45 + cos(uv2.y * 2.9 + t * 1.05))
          + cos(uv2.y * 3.0 + t * 1.25 + cos(uv2.x * 2.7 - t * 0.95));
  float c1 = 1.0 - abs(a * 0.5);
  float c2 = 1.0 - abs(b * 0.5);
  float web = pow(clamp(c1 * c2 * 1.35, 0.0, 1.0), 4.5);
  float ripple = vnoise(p * 0.45 + vec2(t * 0.35, -t * 0.28));
  return web * (0.65 + 0.55 * ripple);
}
float waterCaustics(vec2 p, float t){
  float cA = causticLayer(p, t);
  float cB = causticLayer(p * 1.47 + vec2(19.3, -11.7), -t * 0.85);
  return clamp(cA * 0.65 + cB * 0.55, 0.0, 1.5);
}
// Exact match for r_world.js landField(x, z) so coastal shallows & caustics align with geometry
float coastSignedDist(vec2 xz){
  float ce = 640.0 + 70.0 * sin(xz.y * 0.0052 + 1.1) + 26.0 * sin(xz.y * 0.0145 + 0.3);
  float cs = 760.0 + 75.0 * sin(xz.x * 0.0045 + 0.5) + 24.0 * sin(xz.x * 0.012 + 2.1);
  return min(ce - xz.x, cs - xz.y);
}
// Procedural spherical water droplets with analytical dome normals for clear-coat & glass droplet reflection
void waterDroplets(vec2 uv, float t, out vec2 dropN, out float dropMask){
  dropN = vec2(0.0);
  dropMask = 0.0;
  for (int i = 0; i < 2; i++) {
    float sc = i == 0 ? 11.0 : 23.0;
    vec2 p = uv * sc + vec2(0.0, t * (i == 0 ? 0.045 : 0.02));
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    float h = hash12(id + float(i) * 17.3);
    if (h > 0.38) {
      vec2 offs = vec2(hash12(id + 3.1) - 0.5, hash12(id + 9.7) - 0.5) * 0.44;
      vec2 d = f - offs;
      float r = mix(0.14, 0.30, fract(h * 13.7));
      float len = length(d);
      if (len < r) {
        float w = smoothstep(r, r * 0.25, len);
        dropN += (d / max(r, 0.001)) * w * (i == 0 ? 1.0 : 0.65);
        dropMask = max(dropMask, w);
      }
    }
  }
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
uniform float uTime;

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

// Volumetric atmospheric fog: height-stratified coastal mist + procedural noise wisps + Henyey-Greenstein Mie forward scatter
float hgPhase(float cosTheta, float g){
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.05), 1.5));
}
float forwardScatter(vec3 V, vec3 L, float g){
  return hgPhase(clamp(dot(-V, L), 0.0, 1.0), g);
}

vec3 fogApply(vec3 col, vec3 worldPos){
  vec3 v = worldPos - uCamPos;
  float dist = length(v);
  vec3 dir = v / max(dist, 0.001);
  // analytical exponential height-fog optical depth
  float hFall = 0.022;
  float y0 = max(uCamPos.y + 2.4, 0.0);
  float y1 = max(worldPos.y + 2.4, 0.0);
  float dyy = abs(y1 - y0);
  float heightTerm = dyy < 0.05
    ? exp(-y0 * hFall)
    : (exp(-min(y0, y1) * hFall) - exp(-max(y0, y1) * hFall)) / (dyy * hFall);
  // drifting coastal volumetric mist banks along the ray midpoint
  vec2 midXZ = (uCamPos.xz + worldPos.xz) * 0.5;
  float mistNoise = 0.80 + 0.42 * vnoise(midXZ * 0.0055 + vec2(uTime * 0.018, -uTime * 0.011));
  float coastMist = 1.0 + 0.35 * (1.0 - smoothstep(-30.0, 110.0, coastSignedDist(worldPos.xz)));
  float optical = dist * uFogDensity * (0.62 + 0.58 * clamp(heightTerm, 0.0, 1.4)) * mistNoise * coastMist;
  float f = clamp(1.0 - exp(-optical), 0.0, 0.985);
  // Mie forward scattering around the sun inside the volumetric medium
  float cosS = max(dot(dir, uSunDir), 0.0);
  float mie = hgPhase(cosS, 0.68) * 1.45;
  vec3 baseFog = fogColorDir(dir);
  vec3 volCol = baseFog + uSunGlow * mie * (0.28 + 0.38 * clamp(uSunDir.y * 2.5 + 0.3, 0.0, 1.0));
  return mix(col, volCol, f);
}

vec3 ambientLight(vec3 n){
  return mix(uAmbientGround, uAmbientSky, 0.5 + 0.5 * n.y);
}

// Physically inspired subsurface scattering (wrap + view-dependent forward Mie translucency)
vec3 subsurfaceScatter(vec3 N, vec3 L, vec3 V, float thickness, vec3 sssCol){
  vec3 H = normalize(L + N * 0.45);
  float VdotH = pow(clamp(dot(V, -H), 0.0, 1.0), 3.0);
  float wrap = max(0.0, (dot(N, L) + 0.45) / 1.45);
  return sssCol * (VdotH * 0.85 + wrap * 0.28) * (1.0 - thickness * 0.55);
}
`;

  const SHADOW = `
uniform sampler2D uShadowMap;
uniform mat4 uLightVP;
uniform float uShadowTexel;
uniform float uShadowOn;

// Soft directional shadows: 8-tap rotated Poisson-disk PCF with screen-space IGN jitter
float shadowSample(vec3 worldPos, vec3 N, vec3 L){
  if (uShadowOn < 0.5) return 1.0;
  float ndl = max(dot(N, L), 0.0);
  vec3 offsetPos = worldPos + N * (0.045 * (1.0 - ndl));
  vec4 sc = uLightVP * vec4(offsetPos, 1.0);
  vec3 p = sc.xyz / sc.w * 0.5 + 0.5;
  if (p.x < 0.004 || p.x > 0.996 || p.y < 0.004 || p.y > 0.996 || p.z > 1.0) return 1.0;
  float bias = max(0.0018 * (1.0 - ndl), 0.00045);
  float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float cs = cos(ang), sn = sin(ang);
  mat2 rot = mat2(cs, -sn, sn, cs);
  float rad = uShadowTexel * 1.95;
  const vec2 k[8] = vec2[8](
    vec2(-0.7071,  0.7071), vec2(-0.0000, -0.8750),
    vec2( 0.5303,  0.5303), vec2(-0.6250, -0.0000),
    vec2( 0.3536, -0.3536), vec2(-0.0000,  0.3750),
    vec2(-0.1768, -0.1768), vec2( 0.8750, -0.0000)
  );
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 off = (rot * k[i]) * rad;
    sum += step(p.z - bias, texture(uShadowMap, p.xy + off).r);
  }
  float sh = sum * 0.125;
  float edge = smoothstep(0.0, 0.04, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
  return mix(1.0, sh, edge);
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

  // Quantized static vertex layout (32 bytes/vertex): int16 position in mesh-local bounds,
  // int8 normal, float uv, unorm8 colour, int8 material (decoded *4 in shader), unorm8 baked light.
  const VERT_ATTRS = `
layout(location=0) in vec3 aQPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in vec3 aColor;
layout(location=4) in vec4 aMat;
layout(location=8) in vec4 aBake;
`;

  // Quantized position decode shared by every static mesh shader
  const QATTR = `
uniform vec3 uQScale;
uniform vec3 uQOffset;
vec3 qDecode(vec3 q){ return q * uQScale + uQOffset; }
`;

  // Per-instance car transform (4x4 model matrix columns) + metal tint / brake factor
  const CAR_INST_ATTRS = `
layout(location=9) in vec4 iM0;
layout(location=10) in vec4 iM1;
layout(location=11) in vec4 iM2;
layout(location=12) in vec4 iM3;
layout(location=13) in vec4 iTint;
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
  const worldVS = H + VERT_ATTRS + QATTR + `
uniform mat4 uViewProj;
uniform float uTime;
out vec3 vWorld; out vec3 vNormal; out vec2 vUV; out vec3 vColor; out vec4 vMat; out vec4 vBake;
void main(){
  vec3 pos = qDecode(aQPos);
  vec3 nrm = aNormal;
  vec4 mat = aMat * 4.0;
  // Cloth wind ripple animation for flags & canopies (mat.z in -1.5..-0.7)
  if (mat.z < -0.7 && mat.z > -1.5) {
    float freePin = abs(nrm.y) > 0.5 ? sin(aUV.x * 3.14159265) * sin(aUV.y * 3.14159265) : smoothstep(0.0, 0.35, aUV.x);
    float ph = pos.x * 0.45 + pos.z * 0.38;
    float w1 = sin(uTime * 4.4 + aUV.x * 7.2 + aUV.y * 3.5 + ph);
    float w2 = sin(uTime * 7.1 + aUV.x * 13.0 - aUV.y * 5.2 + ph * 1.4) * 0.45;
    float disp = (w1 + w2) * 0.14 * freePin;
    pos += nrm * disp;
    pos.y += (w2 * 0.04) * freePin;
  }
  vWorld = pos; vNormal = nrm; vUV = aUV; vColor = aColor; vMat = mat; vBake = aBake;
  gl_Position = uViewProj * vec4(pos, 1.0);
}`;

  const worldFS = H + NOISE + ATMOS + SHADOW + HEADLAMPS + PBR + `
uniform int uMode;
uniform vec3 uBaseColor;
uniform float uMetallicBias;
uniform float uRoughnessBias;
uniform sampler2D uAtlas;
uniform float uNightLights;
uniform float uTrackLength;
uniform float uLightBoost;
uniform sampler2D uRefl;
uniform mat4 uReflVP;
uniform float uReflOn;
uniform float uWetness;
uniform float uReflStrength;

in vec3 vWorld; in vec3 vNormal; in vec2 vUV; in vec3 vColor; in vec4 vMat; in vec4 vBake;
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

// Parallax 3D Interior Mapping for pit VIP suites and Shape Grammar buildings
vec3 interiorMap(vec3 wp, vec3 N, vec3 V, float night){
  vec3 up = abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  vec3 T = normalize(cross(up, N));
  vec3 B = normalize(cross(N, T));
  vec3 vLocal = vec3(dot(-V, T), dot(-V, B), dot(-V, N));
  vec2 cellSize = vec2(4.2, 3.1);
  vec2 wallCoord = vec2(dot(wp, T), wp.y) / cellSize;
  vec2 cell = floor(wallCoord);
  vec2 f = fract(wallCoord);
  // ray-box intersection inside unit room cell [0..1] x [0..1] x [0..1 depth]
  vec3 ro = vec3(f, 0.0);
  vec3 rd = vec3(vLocal.x / cellSize.x, vLocal.y / cellSize.y, vLocal.z / 3.8);
  vec3 inv = 1.0 / (abs(rd) + 1e-5) * sign(rd + vec3(1e-7));
  vec3 t0 = (vec3(0.0) - ro) * inv;
  vec3 t1 = (vec3(1.0) - ro) * inv;
  vec3 tmax = max(t0, t1);
  float tHit = min(min(tmax.x, tmax.y), tmax.z);
  vec3 hit = ro + rd * tHit;

  float seed = hash12(cell + floor(dot(wp, N) * 0.25));
  float litOn = step(0.28 - 0.20 * night, seed);
  vec3 warmLight = mix(vec3(1.0, 0.84, 0.58), vec3(0.84, 0.92, 1.0), step(0.65, fract(seed * 7.3)));
  float lightPow = (0.35 + 1.85 * night) * litOn;

  vec3 roomCol = vec3(0.05, 0.06, 0.08);
  if (tmax.z < min(tmax.x, tmax.y)) {
    // back wall: warm plaster / monitors / partitions
    float art = step(0.28, hit.x) * step(hit.x, 0.72) * step(0.32, hit.y) * step(hit.y, 0.72);
    roomCol = mix(vec3(0.18, 0.16, 0.15), vec3(0.08, 0.16, 0.24), art * step(0.45, fract(seed * 11.1)));
    roomCol *= 0.45 + 0.55 * lightPow;
  } else if (tmax.y < tmax.x) {
    if (rd.y > 0.0) {
      // ceiling with luminous light fixture strip
      float strip = smoothstep(0.24, 0.16, abs(hit.x - 0.5)) * smoothstep(0.30, 0.18, abs(hit.z - 0.48));
      roomCol = vec3(0.20, 0.21, 0.23) * (0.4 + 0.4 * lightPow) + warmLight * strip * (0.8 + 2.6 * night) * litOn;
    } else {
      // floor (warm timber / terrazzo tiles)
      float tile = 0.88 + 0.12 * step(0.5, fract(hit.x * 4.0 + hit.z * 4.0));
      roomCol = vec3(0.16, 0.13, 0.10) * tile * (0.45 + 0.55 * lightPow);
    }
  } else {
    // side walls
    roomCol = vec3(0.15, 0.15, 0.17) * (0.40 + 0.55 * lightPow);
  }
  // architectural window mullions
  float mullion = step(f.x, 0.045) + step(0.955, f.x) + step(f.y, 0.06) + step(0.94, f.y);
  roomCol = mix(roomCol, vec3(0.03, 0.035, 0.045), clamp(mullion, 0.0, 1.0));
  return roomCol;
}

void main(){
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = uSunDir;
  vec3 outCol;

  if (uMode == 0) {
    // ---------------- generic props, shape-grammar facades, cloth folds & interior-mapped glass ----------------
    vec3 base = vColor * uBaseColor;
    float texW = clamp(vMat.w, 0.0, 1.0);
    bool isInterior = vMat.z < -1.7;
    bool isCloth = vMat.z < -0.7 && vMat.z > -1.5;
    bool isFacade = vMat.z < -0.2 && vMat.z > -0.7;

    if (isInterior) {
      // Parallax 3D interior mapping + exterior Fresnel glass & water droplet highlights
      vec3 interior = interiorMap(vWorld, N, V, uNightLights);
      vec2 dn; float dm;
      waterDroplets(vec2(dot(vWorld, vec3(0.7, 0.0, 0.7)), vWorld.y) * 0.45, uTime * 0.25, dn, dm);
      vec3 Ng = normalize(N + vec3(dn.x, dn.y, 0.0) * 0.22 * uWetness);
      float ndv = max(dot(Ng, V), 0.0);
      float fres = 0.08 + 0.92 * pow(1.0 - ndv, 5.0);
      vec3 env = skyGradient(reflect(-V, Ng));
      vec3 Hv = normalize(L + V);
      float spec = pow(max(dot(Ng, Hv), 0.0), 260.0) * 1.4;
      vec3 col = mix(interior, env, fres * 0.78) + uSunLight * spec * shadowSample(vWorld, N, L);
      col += base * headlampGlow(vWorld, Ng) * 0.5;
      outCol = fogApply(col, vWorld);
      fragColor = vec4(outCol, 1.0);
      return;
    }

    if (isCloth) {
      // Procedural cloth folds: catenary & wind-driven crease normal perturbation + fabric weave + forward scattering
      vec2 fuv = vUV * 3.2;
      vec4 fa = texture(uPbr, vec3(fuv, 20.0));
      vec4 fn = texture(uPbr, vec3(fuv, 21.0));
      float foldA = sin(vUV.x * 18.0 + sin(vUV.y * 7.5) * 1.8 + uTime * 3.6);
      float foldB = cos(vUV.y * 14.0 - vUV.x * 9.0 + uTime * 2.4);
      float foldCrease = foldA * 0.65 + foldB * 0.35;
      vec3 foldN = vec3((fn.x * 2.0 - 1.0) * 0.5 + foldCrease * 0.42, (fn.y * 2.0 - 1.0) * 0.5 + foldB * 0.28, fn.z * 2.0 - 1.0);
      vec3 Np = perturbNormalPBR(N, vWorld, vUV, foldN, 0.85);
      float foldAO = 0.72 + 0.28 * (0.5 + 0.5 * foldCrease) * (0.7 + 0.3 * fa.a);
      base *= fa.rgb * 1.12;
      float sh = shadowSample(vWorld, Np, L) * foldAO;
      float ndl = max(dot(Np, L), 0.0);
      vec3 col = base * (uSunLight * ndl * sh * 0.36 + ambientLight(Np) * 0.85 * foldAO);
      // Fabric sheen + backlit cloth forward scattering
      float sheen = pow(1.0 - max(dot(Np, V), 0.0), 3.2);
      col += base * sheen * 0.16 * (ambientLight(Np) + uSunLight * 0.12);
      col += subsurfaceScatter(Np, L, V, 0.22, base * 1.35) * uSunLight * (0.28 + 0.45 * forwardScatter(V, L, 0.58)) * (0.4 + 0.6 * sh);
      col += base * headlampGlow(vWorld, Np) * 1.8;
      outCol = fogApply(col, vWorld);
      fragColor = vec4(outCol, 1.0);
      return;
    }

    float concW = smoothstep(0.74, 0.86, vMat.x) * (1.0 - smoothstep(0.06, 0.28, vMat.y)) * (1.0 - clamp(vMat.z * 3.0, 0.0, 1.0)) * (1.0 - texW);
    if (texW > 0.001) {
      vec3 t = texture(uAtlas, vUV).rgb;
      base = mix(base, t * vColor * uBaseColor, texW);
    }
    float rough = clamp(vMat.x + uRoughnessBias, 0.03, 1.0);
    float metal = clamp(vMat.y + uMetallicBias, 0.0, 1.0);
    vec3 Np = N;
    float microAO = 1.0;
    if (isFacade) {
      // Procedural travertine / architectural stone block cladding (layers 22/23)
      vec3 aw = abs(N);
      vec2 buv = aw.y >= 0.6 ? vWorld.xz * 0.22 : (aw.x >= aw.z ? vWorld.zy : vWorld.xy) * 0.22;
      vec4 ba = texture(uPbr, vec3(buv, 22.0));
      vec4 bn = texture(uPbr, vec3(buv, 23.0));
      Np = perturbNormalPBR(N, vWorld, buv, bn.xyz * 2.0 - 1.0, 0.80);
      base *= ba.rgb * 1.18;
      rough = mix(rough, clamp(bn.a, 0.25, 0.96), 0.72);
      microAO = 0.68 + 0.34 * ba.a;
    } else if (concW > 0.01) {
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
      // keep the prop tint, inject concrete grain + pores; drives roughness and cavity AO from the PBR map
      float grain = dot(ca.rgb, vec3(0.333)) / 0.60;
      base *= mix(1.0, clamp(grain, 0.55, 1.35), concW * 0.9);
      rough = mix(rough, clamp(cn.a, 0.15, 1.0), concW * 0.75);
      microAO = mix(1.0, 0.62 + 0.45 * ca.a, concW);
    } else if (texW < 0.01 && metal < 0.3 && vMat.z < 0.05) {
      // painted / coated surfaces: subtle PBR normal, roughness & cavity micro-AO (layer 18/19)
      vec3 aw = abs(N);
      vec2 puv = aw.y >= 0.6 ? vWorld.xz * 0.35 : (aw.x >= aw.z ? vWorld.zy : vWorld.xy) * 0.35;
      vec4 pa = texture(uPbr, vec3(puv, 18.0));
      vec4 pn = texture(uPbr, vec3(puv, 19.0));
      Np = perturbNormalPBR(N, vWorld, puv, pn.xyz * 2.0 - 1.0, 0.45);
      rough = mix(rough, clamp(pn.a, 0.18, 0.95), 0.45);
      microAO = 0.74 + 0.30 * pa.a;
    }
    // baked static lighting: r = hemisphere occlusion, g = sky visibility (1,1 = unbaked fallback)
    float groundAO = mix(0.68, 1.0, smoothstep(0.0, 0.65, vWorld.y));
    float bakedOcc = mix(0.52, 1.0, clamp(vBake.r, 0.0, 1.0));
    float bakedSky = mix(0.62, 1.0, clamp(vBake.g, 0.0, 1.0));
    float ao = (0.78 + 0.22 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * microAO * groundAO * bakedOcc * bakedSky;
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
    float aspAO = mix(0.76 + 0.28 * a0.a, 1.0, wetMask * 0.7);

    float ndl = max(dot(Np, L), 0.0);
    float sh = shadowSample(vWorld, Np, L);
    vec3 diff = alb * aspAO * (1.0 - wetMask * 0.50) * (uSunLight * ndl * sh * 0.30 + ambientLight(Np) * 0.66);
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
    vec3 col = diff + spec + env * F * (1.0 - rough) * (0.18 + 0.82 * wetMask) * 0.34 * aspAO;

    // planar reflection (rendered from the camera mirrored about y = 0) with roughness-aware blur + droplet ripples
    vec2 dropN; float dropM;
    waterDroplets(vWorld.xz * 0.28, uTime * 0.35, dropN, dropM);
    vec3 Nr = normalize(Np + vec3(dropN.x, 0.0, dropN.y) * 0.16 * uWetness * (0.4 + 0.6 * wetMask));
    vec4 rc = uReflVP * vec4(vWorld, 1.0);
    vec2 ruv = rc.xy / max(rc.w, 1e-4) * 0.5 + 0.5;
    float rip = fbm(vWorld.xz * 1.35 + vec2(0.0, uTime * 0.12));
    vec2 distort = nT.xy * (0.008 + 0.022 * uWetness) * (0.35 + 0.65 * puddle) + (vec2(rip, fbm(vWorld.xz * 1.35 + 7.3)) - 0.5) * 0.008 + dropN * 0.006 * uWetness;
    vec2 rBase = clamp(ruv + distort, 0.004, 0.996);
    float blurR = mix(0.0005, 0.0095, clamp((rough - 0.035) * 1.6, 0.0, 1.0));
    vec3 puddleCol = texture(uRefl, rBase).rgb;
    if (blurR > 0.0012 && uReflOn > 0.5) {
      vec3 r1 = texture(uRefl, clamp(rBase + vec2( blurR,  blurR * 1.8), 0.004, 0.996)).rgb;
      vec3 r2 = texture(uRefl, clamp(rBase + vec2(-blurR, -blurR * 1.8), 0.004, 0.996)).rgb;
      puddleCol = puddleCol * 0.5 + (r1 + r2) * 0.25;
    }
    float edgeFade = smoothstep(0.0, 0.055, ruv.x) * smoothstep(1.0, 0.945, ruv.x) * smoothstep(0.0, 0.055, ruv.y) * smoothstep(1.0, 0.945, ruv.y);
    float reflW = uReflOn * uReflStrength * edgeFade * wetMask * (0.34 + 0.66 * Fs) * (1.0 - 0.30 * rub);
    col = mix(col, puddleCol * vec3(0.80, 0.84, 0.93), clamp(reflW, 0.0, 0.90));
    // droplet reflection glints on wet track
    col += skyGradient(reflect(-V, Nr)) * dropM * wetMask * uWetness * 0.14;
    // fine bright water glints on disturbed ripples
    col += uSunLight * pow(max(dot(Nr, Hv), 0.0), 900.0) * wetMask * 0.20 * sh;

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
    float gravAO = (0.76 + 0.28 * g0.a) * mix(0.84, 0.96, smoothstep(0.0, 0.4, x));
    vec3 col = shadeGeneric(gravel, Np, V, rough, 0.0, gravAO);
    col += gravel * headlampGlow(vWorld, Np) * 2.6;
    outCol = fogApply(col, vWorld);
  }
  fragColor = vec4(outCol, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Terrain
  // ---------------------------------------------------------------------------
  const terrainVS = H + VERT_ATTRS + QATTR + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor; out vec4 vBake;
void main(){
  vec3 pos = qDecode(aQPos);
  vWorld = pos; vNormal = aNormal; vColor = aColor; vBake = aBake;
  gl_Position = uViewProj * vec4(pos, 1.0);
}`;

  const terrainFS = H + NOISE + ATMOS + SHADOW + HEADLAMPS + PBR + `
in vec3 vWorld; in vec3 vNormal; in vec3 vColor; in vec4 vBake;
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
  float ridge = ridgedFbm(vWorld.xz * 0.022 + 4.1);
  base *= 0.80 + 0.26 * n1 + 0.10 * ridge;

  float rough = clamp(t1.a, 0.5, 1.0);
  // terrain ambient occlusion: grass clump cavity + slope/valley sky-view factor + baked horizon occlusion
  float terBake = mix(0.55, 1.0, clamp(vBake.r, 0.0, 1.0)) * mix(0.68, 1.0, clamp(vBake.g, 0.0, 1.0));
  float terAO = (0.72 + 0.28 * t0.a) * (0.74 + 0.26 * clamp(N.y, 0.0, 1.0)) * terBake;
  float sh = shadowSample(vWorld, Np, L);
  float ndl = max(dot(Np, L), 0.0);
  vec3 col = base * (uSunLight * ndl * sh * terAO * 0.30 + ambientLight(Np) * terAO * (0.62 + 0.20 * (1.0 - rough)));
  // specular sheen from damp grass + grass blade subsurface scattering
  vec3 Hv = normalize(L + V);
  col += uSunLight * pow(max(dot(Np, Hv), 0.0), 42.0) * 0.045 * (1.0 - rough) * sh * grassW;
  col += subsurfaceScatter(Np, L, V, 0.35, base * vec3(1.15, 1.32, 0.70)) * uSunLight * 0.11 * grassW * (0.35 + 0.65 * sh);
  // coastal water caustics projected onto submerged sea floor & wet shoreline rocks (SEA_Y = -2.4)
  if (vWorld.y < -0.6) {
    float subMask = smoothstep(-0.6, -2.5, vWorld.y);
    float c = waterCaustics(vWorld.xz, uTime);
    col += uSunLight * vec3(0.42, 0.85, 0.92) * c * subMask * 0.28 * max(N.y, 0.1);
  }
  col += base * headlampGlow(vWorld, N) * 3.6;
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Distant mountains
  // ---------------------------------------------------------------------------
  const mountainVS = H + VERT_ATTRS + QATTR + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor; out vec4 vBake;
void main(){
  vec3 pos = qDecode(aQPos);
  vWorld = pos; vNormal = aNormal; vColor = aColor; vBake = aBake;
  gl_Position = uViewProj * vec4(pos, 1.0);
}`;

  const mountainFS = H + NOISE + ATMOS + `
in vec3 vWorld; in vec3 vNormal; in vec3 vColor; in vec4 vBake;
out vec4 fragColor;
void main(){
  vec3 N = normalize(vNormal);
  // procedural strata normal perturbation & ridge noise for distant cliffs
  float e = 3.2;
  float r0 = ridgedFbm(vWorld.xz * 0.014);
  float rx = ridgedFbm((vWorld.xz + vec2(e, 0.0)) * 0.014);
  float rz = ridgedFbm((vWorld.xz + vec2(0.0, e)) * 0.014);
  N = normalize(N + vec3((r0 - rx) / e, 0.0, (r0 - rz) / e) * 18.0);
  vec3 L = uSunDir;
  float ndl = max(dot(N, L), 0.0);
  float mAO = (0.68 + 0.32 * clamp(N.y * 0.6 + 0.4, 0.0, 1.0) * (0.65 + 0.35 * r0)) * mix(0.60, 1.0, vBake.r) * mix(0.72, 1.0, vBake.g);
  vec3 base = vColor * (0.82 + 0.26 * fbm3(vWorld.xz * 0.012) + 0.12 * r0);
  vec3 col = base * (uSunLight * ndl * 0.30 + ambientLight(N) * 0.62 * mAO);
  col = fogApply(col, vWorld);
  // subtle upper-altitude aerial perspective blend
  float altHaze = clamp(max(vWorld.y, 0.0) * 0.00012, 0.0, 0.35);
  col = mix(col, uSkyHorizon, altHaze);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Ocean
  // ---------------------------------------------------------------------------
  const oceanVS = H + VERT_ATTRS + QATTR + `
uniform mat4 uViewProj;
out vec3 vWorld;
void main(){
  vec3 pos = qDecode(aQPos);
  vWorld = pos;
  gl_Position = uViewProj * vec4(pos, 1.0);
}`;

  const oceanFS = H + NOISE + ATMOS + `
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

  // coastal depth mask from exact shoreline field -> turquoise shallows, caustics & wave SSS
  float cd = coastSignedDist(p);
  float shallow = smoothstep(-95.0, 22.0, cd);
  vec3 deep = vec3(0.007, 0.036, 0.060) + vec3(0.010, 0.045, 0.048) * (n0 - 0.5);
  vec3 shallowCol = vec3(0.018, 0.115, 0.135) + vec3(0.015, 0.055, 0.050) * (n0 - 0.5);
  vec3 waterBody = mix(deep, shallowCol, shallow);

  // subsurface scattering + wave-crest forward scattering through coastal shallows
  float waveCrest = smoothstep(0.15, 1.15, length(g));
  float fwd = forwardScatter(V, uSunDir, 0.62);
  vec3 sss = subsurfaceScatter(N, uSunDir, V, 0.35 - 0.25 * shallow, vec3(0.03, 0.24, 0.23)) * uSunLight * (0.28 * waveCrest + 0.22 * shallow + 0.18 * fwd * waveCrest);
  waterBody += sss;

  // shimmering water caustics in coastal shallows & near-shore waves (attenuated with distance)
  float caustVis = shallow * atten;
  if (caustVis > 0.01) {
    float c = waterCaustics(p + g * 1.4, t);
    waterBody += uSunLight * vec3(0.10, 0.32, 0.34) * c * caustVis * 0.42;
  }

  vec3 col = mix(waterBody, refl, clamp(fres * 1.12, 0.0, 1.0));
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
  const carVS = H + VERT_ATTRS + QATTR + `
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld; out vec3 vNormal; out vec3 vLocal; out vec2 vUV;
void main(){
  vec3 pos = qDecode(aQPos);
  vec4 w = uModel * vec4(pos, 1.0);
  vWorld = w.xyz;
  vLocal = pos;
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
uniform float uWetness;
uniform int uLiveryId;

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
    // ---- metallic paint + clear coat, micro-flake, orange peel & droplet reflection ----
    vec2 puv = vec2(vLocal.x * 0.9 + vLocal.z * 0.12, vLocal.z * 0.9 + vLocal.y * 0.2);
    vec4 pa = texture(uPbr, vec3(puv, 12.0)); // flake brightness + density
    vec4 pn = texture(uPbr, vec3(puv, 13.0)); // micro normal + roughness
    vec2 dropN; float dropM;
    waterDroplets(puv * 1.4, uTime * 0.15, dropN, dropM);
    vec3 Np = perturbNormalPBR(N, vWorld, puv, pn.xyz * 2.0 - 1.0 + vec3(dropN, 0.0) * 0.65 * uWetness, 0.48);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 sun = uSunLight * ndl * sh;
    vec3 env = groundBounce(reflect(-V, Np), skyGradient(reflect(-V, Np)));
    vec3 albedo = uPaintA;
    if (uMatId == 0) {
      float lx = vLocal.x;
      float ax = abs(lx);
      float ly = vLocal.y;
      float lz = vLocal.z;
      float sideW = smoothstep(0.32, 0.58, abs(N.x));
      if (uLiveryId == 0) {
        // 0: Classic Twin Racing Stripe + pinstripe
        float stripe = smoothstep(0.19, 0.175, ax) * smoothstep(0.055, 0.068, ax);
        float pin = smoothstep(0.228, 0.218, ax) * smoothstep(0.200, 0.210, ax);
        albedo = mix(albedo, uPaintB, clamp(stripe, 0.0, 1.0));
        albedo = mix(albedo, uPaintC, clamp(pin, 0.0, 1.0) * 0.95);
      } else if (uLiveryId == 1) {
        // 1: Tribal Tattoo Flames sweeping back from nose across hood & sides
        float wave = sin(lz * 3.8 + ax * 4.5) * 0.14 + sin(lz * 8.2 - ly * 5.0) * 0.06;
        float sideFlame = smoothstep(0.46, 0.42, abs(ly - 0.46 - wave)) * smoothstep(1.9, -1.6, lz) * sideW;
        float tongue = smoothstep(0.16, 0.11, abs(ax - (0.36 + (lz + 1.8) * 0.18 + wave * 0.6))) * smoothstep(0.8, -2.0, lz);
        float inner = smoothstep(0.09, 0.05, abs(ax - (0.36 + (lz + 1.8) * 0.18 + wave * 0.6))) * smoothstep(0.4, -2.0, lz);
        albedo = mix(albedo, uPaintB, clamp(max(sideFlame, tongue), 0.0, 1.0));
        albedo = mix(albedo, uPaintC, clamp(inner + smoothstep(0.26, 0.22, abs(ly - 0.46 - wave * 1.1)) * smoothstep(1.3, -1.2, lz) * sideW, 0.0, 1.0) * 0.9);
      } else if (uLiveryId == 2) {
        // 2: GT3 Diagonal Color-Block Split & Speed Slashes
        float d1 = lz * 0.72 + ax * 0.95 + ly * 0.55;
        float block = smoothstep(0.68, 0.72, d1);
        float slashA = smoothstep(0.11, 0.08, abs(d1 - 0.34));
        float slashB = smoothstep(0.055, 0.035, abs(d1 - 0.08));
        albedo = mix(albedo, uPaintB, block);
        albedo = mix(albedo, uPaintC, clamp(slashA + slashB, 0.0, 1.0));
      } else if (uLiveryId == 3) {
        // 3: Racing Chevrons (stacked forward-pointing V-arrows)
        float vCoord = lz - ax * 1.65;
        float chev = step(0.55, fract(vCoord * 0.85)) * smoothstep(0.95, 0.18, ax);
        float thinV = smoothstep(0.06, 0.03, abs(fract(vCoord * 0.85) - 0.45)) * smoothstep(0.95, 0.18, ax);
        albedo = mix(albedo, uPaintB, chev * 0.95);
        albedo = mix(albedo, uPaintC, thinV);
        float sideSpear = smoothstep(0.12, 0.09, abs(ly - 0.42 + lz * 0.07)) * sideW;
        albedo = mix(albedo, uPaintC, sideSpear * 0.85);
      } else if (uLiveryId == 4) {
        // 4: Radial Burst / Rising Sun Tattoo emanating from front-side emblem
        vec2 c = vec2(lz + 0.55, ly - 0.42);
        float ang = atan(c.y, c.x);
        float rays = step(0.0, sin(ang * 10.0)) * smoothstep(2.4, 0.25, length(c)) * sideW;
        float hoodRay = step(0.0, sin(atan(lz + 1.15, ax) * 9.0)) * (1.0 - sideW) * smoothstep(2.2, 0.2, length(vec2(lz + 1.15, ax)));
        float core = smoothstep(0.32, 0.28, length(c)) * sideW;
        albedo = mix(albedo, uPaintB, clamp(rays + hoodRay, 0.0, 1.0) * 0.92);
        albedo = mix(albedo, uPaintC, core);
      } else if (uLiveryId == 5) {
        // 5: Geometric Splinter Camo Tattoo
        vec2 p1 = vec2(lz * 1.4 + lx * 0.6, lx * 1.8 - ly * 1.3);
        vec2 p2 = vec2(lz * 2.1 - lx * 1.1, ly * 2.2 + lz * 0.8);
        float s1 = step(0.54, vnoise(floor(p1 * 2.2) * 0.95 + fract(p1 * 2.2) * 0.25));
        float s2 = step(0.68, vnoise(floor(p2 * 2.6) * 1.15));
        float edgeC = smoothstep(0.04, 0.0, abs(fract(p1.x * 1.1 + p1.y * 0.8) - 0.5));
        albedo = mix(albedo, uPaintB, s1 * 0.92);
        albedo = mix(albedo, uPaintC, clamp(s2 * 0.95 + edgeC * 0.45, 0.0, 1.0));
      } else if (uLiveryId == 6) {
        // 6: Jagged Lightning / Dragon-Claw Tattoo streaks
        float zig = abs(fract(lz * 2.4 + sin(lz * 5.0) * 0.2) - 0.5) * 0.34;
        float boltA = smoothstep(0.055, 0.025, abs(ax - 0.28 - zig));
        float boltB = smoothstep(0.045, 0.020, abs(ax - 0.52 + zig * 0.8));
        float sideBolt = smoothstep(0.06, 0.025, abs(ly - 0.48 - zig * 0.9)) * sideW;
        float clawGlow = smoothstep(0.14, 0.04, abs(ly - 0.48 - zig * 0.9)) * sideW;
        albedo = mix(albedo, uPaintB, clamp(clawGlow + boltB, 0.0, 1.0) * 0.85);
        albedo = mix(albedo, uPaintC, clamp(boltA + sideBolt, 0.0, 1.0));
      } else {
        // 7: Luxury Crest & Sweeping Gold Tattoo Swoosh
        float swoosh = smoothstep(0.06, 0.03, abs(ly - (0.34 + 0.22 * sin(lz * 1.15 + 0.5)))) * sideW;
        float swoosh2 = smoothstep(0.03, 0.015, abs(ly - (0.43 + 0.22 * sin(lz * 1.15 + 0.5)))) * sideW;
        float spine = smoothstep(0.045, 0.028, ax);
        float collar = smoothstep(0.05, 0.025, abs(lz + 0.95 - ax * 1.1));
        albedo = mix(albedo, uPaintB, clamp(swoosh + spine + collar, 0.0, 1.0));
        albedo = mix(albedo, uPaintC, swoosh2);
      }
      // dark hood vents (two slots)
      float vent = smoothstep(0.26, 0.31, ax) * (1.0 - smoothstep(0.52, 0.57, ax))
                 * smoothstep(-1.86, -1.80, lz) * (1.0 - smoothstep(-1.38, -1.32, lz))
                 * smoothstep(0.60, 0.72, ly);
      albedo = mix(albedo, vec3(0.015, 0.016, 0.02), clamp(vent, 0.0, 1.0));
      // subtle darker boot / engine cover panel
      float rearDeck = smoothstep(1.36, 1.48, lz) * smoothstep(0.76, 0.84, ly) * (1.0 - smoothstep(0.42, 0.50, ax));
      albedo *= 1.0 - 0.10 * rearDeck;
    } else {
      albedo = uPaintC;
    }
    albedo *= 0.88 + 0.16 * pa.r;
    float carAO = smoothstep(-0.04, 0.48, vLocal.y + max(N.y, 0.0) * 0.24);
    float specAO = mix(0.60, 1.0, carAO);
    vec3 F0 = mix(vec3(0.055), albedo, 0.62);
    vec3 F = F0 + (1.0 - F0) * fres;
    vec3 diffuse = albedo * (sun * 0.36 + amb * 0.55 * carAO);
    vec3 metalEnv = albedo * env * 0.16 * specAO;
    vec3 coatEnv = env * F * (0.62 + 0.38 * fres) * (1.04 - pn.a * 0.35) * specAO;
    float clearSpec = pow(ndh, 380.0) * 2.7 + pow(ndh, 56.0) * 0.22;
    col = diffuse + metalEnv + coatEnv + uSunLight * clearSpec * sh * (1.08 - pn.a * 0.45);
    // metallic flake sparkle under direct sun
    float flake = smoothstep(0.42, 0.95, pa.g);
    float sparkle = pow(max(dot(Np, Hv), 0.0), 190.0);
    col += albedo * flake * (0.10 + 2.2 * sparkle) * (0.30 + 0.70 * sh);
    col += uAmbientSky * fres * 0.22 * specAO;
    // droplet reflection bead highlights on clear coat
    if (dropM > 0.01 && uWetness > 0.05) {
      vec3 Ndrop = perturbNormalPBR(N, vWorld, puv, vec3(dropN * 1.4, 1.0), 0.85);
      vec3 dEnv = groundBounce(reflect(-V, Ndrop), skyGradient(reflect(-V, Ndrop)));
      float dSpec = pow(max(dot(Ndrop, Hv), 0.0), 420.0) * 3.2;
      col += (dEnv * 0.38 + uSunLight * dSpec * sh) * dropM * uWetness;
    }
    // crash impact flash & damage overlay
    float impact = uCarImpact;
    if (impact > 0.0) {
      // flash white/red on impact, proportional to impact strength
      float flash = smoothstep(0.3, 0.7, impact);
      col = mix(col, vec3(1.0, 0.4, 0.3) * flash, 0.20 * impact);
      // add slight desaturation/roughness effect from damage
      col = mix(col, albedo * 0.4 + vec3(0.1, 0.1, 0.1) * 0.6, 0.15 * impact);
    }
    col *= 0.76 + 0.24 * carAO;
  } else if (uMatId == 1) {
    // ---- tinted glass canopy with droplet reflection & roughness break-up ----
    vec2 guv = vec2(vLocal.x * 0.8, vLocal.z * 0.75 + vLocal.y * 0.3) * 1.6;
    vec4 ga = texture(uPbr, vec3(guv, 14.0));
    vec4 gn = texture(uPbr, vec3(guv, 15.0));
    vec2 dropN; float dropM;
    waterDroplets(guv * 1.15, uTime * 0.25, dropN, dropM);
    vec3 Np = perturbNormalPBR(N, vWorld, guv, gn.xyz * 2.0 - 1.0 + vec3(dropN, 0.0) * 0.9 * uWetness, 0.38);
    float ndl = max(dot(Np, L), 0.0);
    float ndh = max(dot(Np, Hv), 0.0);
    float ndv = max(dot(Np, V), 0.0);
    float fres = pow(1.0 - ndv, 5.0);
    float sh = mix(1.0, shadowSample(vWorld, N, L), uShadowStrength);
    vec3 env = groundBounce(reflect(-V, Np), skyGradient(reflect(-V, Np)));
    vec3 base = vec3(0.008, 0.012, 0.018);
    float dirt = clamp((0.92 - ga.r) * 3.0, 0.0, 1.0);
    float rough = clamp(gn.a * (1.0 - dropM * 0.65), 0.03, 0.45);
    col = base * (uSunLight * ndl * sh * 0.16 + amb * 0.55) * (1.0 + dirt * 0.8);
    col += env * (0.075 + 0.925 * fres) * (1.05 - rough * 0.42);
    col += env * dropM * uWetness * 0.45;
    col += uSunLight * (pow(ndh, 500.0) * 3.4 + pow(ndh, 48.0) * 0.18) * sh * (1.1 - rough);
  } else if (uMatId == 2) {
    // ---- carbon fibre: real 2x2 twill weave maps (albedo + normal + roughness + cavity AO) ----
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
    float rough = clamp(cn.a, 0.14, 0.75);
    float cAO = (0.70 + 0.30 * ca.a) * (0.74 + 0.26 * smoothstep(0.0, 0.42, vLocal.y));
    vec3 base = ca.rgb * 0.62;
    col = base * (uSunLight * ndl * sh * 0.42 + amb * 0.85 * cAO);
    col += env * (0.04 + 0.96 * fres) * 0.38 * (1.0 - rough * 0.65) * cAO;
    float specExp = mix(42.0, 260.0, 1.0 - rough);
    col += uSunLight * pow(ndh, specExp) * 0.42 * sh * (1.1 - rough);
  } else if (uMatId == 3) {
    // ---- tyre rubber: sidewall/tread maps in cylindrical coords (normal + roughness + tread AO) ----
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
    float rough = clamp(rn.a, 0.50, 0.98);
    float rAO = (0.72 + 0.28 * ra.a) * (0.70 + 0.30 * clamp(N.y * 0.5 + 0.65, 0.0, 1.0));
    vec3 base = ra.rgb * 0.42;
    col = base * (uSunLight * ndl * sh * 0.50 + amb * 1.10 * rAO);
    col += skyGradient(reflect(-V, Np)) * 0.020 * (0.25 + fres) * (1.15 - rough * 0.7) * rAO;
    col += uSunLight * pow(ndh, mix(10.0, 44.0, 1.0 - rough)) * 0.06 * sh * (1.1 - rough);
  } else if (uMatId == 4) {
    // ---- machined metal (rims, exhausts, trims): brushed maps (normal + roughness + cavity AO) ----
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
    float rough = clamp(mn.a, 0.12, 0.62);
    float mAO = 0.76 + 0.24 * ma.a;
    vec3 base = uMetalColor * (0.55 + 0.55 * ma.r);
    vec3 F = base + (1.0 - base) * fres * 0.55;
    col = base * (uSunLight * ndl * sh * 0.055 + amb * 0.10 * mAO);
    col += env * F * (0.72 + 0.28 * fres) * (1.05 - rough * 0.55) * mAO;
    col += uSunLight * (pow(ndh, mix(80.0, 240.0, 1.0 - rough)) * 1.55 + pow(ndh, 32.0) * 0.18) * sh;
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

  // Instanced car shader: one draw call per car-model part for all cars on track.
  // Shares the exact carFS PBR/clear-coat body; per-instance tint carries per-car values:
  //   metal parts (matId 4):  tint.rgb = metal colour
  //   headlights (matId 5):   tint.y   = headlight intensity
  //   tail lights (matId 6):  tint.x   = brake light intensity
  function _patch(src, from, to) {
    if (src.indexOf(from) < 0) throw new Error('Shader patch target not found: ' + from);
    return src.replace(from, to);
  }
  const carInstVS = H + VERT_ATTRS + QATTR + CAR_INST_ATTRS + `
uniform mat4 uViewProj;
out vec3 vWorld; out vec3 vNormal; out vec3 vLocal; out vec2 vUV; out vec4 vTint;
void main(){
  vec3 pos = qDecode(aQPos);
  vec4 w = iM0 * pos.x + iM1 * pos.y + iM2 * pos.z + iM3;
  mat3 M3 = mat3(iM0.xyz, iM1.xyz, iM2.xyz);
  vWorld = w.xyz; vLocal = pos; vUV = aUV; vTint = iTint;
  vNormal = normalize(M3 * aNormal);
  gl_Position = uViewProj * w;
}`;
  let carInstFS = carFS;
  carInstFS = _patch(carInstFS, 'in vec3 vWorld; in vec3 vNormal; in vec3 vLocal; in vec2 vUV;',
    'in vec3 vWorld; in vec3 vNormal; in vec3 vLocal; in vec2 vUV; in vec4 vTint;');
  carInstFS = _patch(carInstFS, 'vec3 base = uMetalColor * (0.55 + 0.55 * ma.r);',
    'vec3 base = uMetalColor * vTint.rgb * (0.55 + 0.55 * ma.r);');
  carInstFS = _patch(carInstFS, 'col = base * uHeadLight * (5.4 + uCarNight * 1.8)',
    'col = base * vTint.y * (5.4 + uCarNight * 1.8)');
  carInstFS = _patch(carInstFS, 'col = base * uBrakeLight * (2.5 + uCarNight * 1.8)',
    'col = base * vTint.x * (2.5 + uCarNight * 1.8)');

  // ---------------------------------------------------------------------------
  // Shadow pass
  // ---------------------------------------------------------------------------
  const shadowVS = H + QATTR + `
layout(location=0) in vec3 aQPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main(){ gl_Position = uLightVP * uModel * vec4(qDecode(aQPos), 1.0); }`;
  const shadowFS = H + `
void main(){}`;
  // Instanced car shadow caster: quantized base geometry + per-instance model matrix (loc 9..12)
  const shadowCarVS = H + QATTR + `
layout(location=0) in vec3 aQPos;
` + CAR_INST_ATTRS + `
uniform mat4 uLightVP;
void main(){
  vec3 pos = qDecode(aQPos);
  vec4 w = iM0 * pos.x + iM1 * pos.y + iM2 * pos.z + iM3;
  gl_Position = uLightVP * w;
}`;

  // ---------------------------------------------------------------------------
  // Instanced geometry (trees, crowd, tyre walls): per-instance attributes at locations 5..7
  // iXA = (pos xyz, yaw rad), iXB = (scale xyz, phase 0..1), iTint = (rgb tint, wind: + sway m, - crowd bob)
  // ---------------------------------------------------------------------------
  const instVS = H + VERT_ATTRS + QATTR + INST_ATTRS + `
uniform mat4 uViewProj;
uniform float uTime;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor; out vec4 vMat; out vec4 vBake; out float vHeight; out float vWind;
void main(){
  vec3 pos = qDecode(aQPos);
  vec3 p = pos * iXB.xyz;
  vHeight = p.y;
  float wind = iTint.w;
  vWind = wind;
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
  float tintSel = step(0.5, aMat.z * 4.0);
  vColor = aColor * mix(vec3(1.0), iTint.rgb, tintSel);
  vMat = aMat * 4.0;
  vBake = aBake;
  gl_Position = uViewProj * vec4(w, 1.0);
}`;

  const instFS = H + NOISE + ATMOS + SHADOW + `
uniform float uNightLights;
in vec3 vWorld; in vec3 vNormal; in vec3 vColor; in vec4 vMat; in vec4 vBake; in float vHeight; in float vWind;
out vec4 fragColor;
void main(){
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = uSunDir;
  vec3 base = vColor;
  float rough = clamp(vMat.x, 0.05, 1.0), metal = clamp(vMat.y, 0.0, 1.0);
  float wrap = clamp(vMat.w, 0.0, 1.0);
  float foldAO = 1.0;
  if (vWind < -0.1) {
    // spectator garment cloth folds & creases
    float fold = sin(vWorld.x * 26.0 + vHeight * 14.0) * 0.6 + cos(vWorld.z * 24.0 - vHeight * 11.0) * 0.4;
    N = normalize(N + vec3(fold * 0.22, -abs(fold) * 0.08, fold * 0.18));
    foldAO = 0.80 + 0.20 * (0.5 + 0.5 * fold);
  }
  float groundAO = mix(0.62, 1.0, smoothstep(0.0, 1.4, vHeight));
  // baked canopy AO (r) + sky visibility (g) from the static light bake
  float bakedAO = mix(0.55, 1.0, clamp(vBake.r, 0.0, 1.0)) * mix(0.70, 1.0, clamp(vBake.g, 0.0, 1.0));
  float ao = (0.76 + 0.24 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * groundAO * foldAO * bakedAO;
  float sh = shadowSample(vWorld, N, L) * ao;
  float ndl = max(dot(N, L), 0.0);
  float back = max(dot(N, L) * 0.5 + 0.5, 0.0);
  // leaf translucency / wrapped diffuse + subsurface & forward scattering for foliage and fabric
  vec3 sun = uSunLight * mix(ndl, back * back, wrap * 0.85) * sh;
  vec3 amb = ambientLight(N) * (0.35 + 0.65 * ao);
  vec3 col = base * (1.0 - metal * 0.7) * (sun * 0.34 + amb * 0.84);
  if (wrap > 0.05) {
    float fwd = forwardScatter(V, L, 0.62);
    col += subsurfaceScatter(N, L, V, 0.30, base * vec3(1.25, 1.30, 0.75)) * uSunLight * wrap * (0.24 + 0.30 * fwd) * (0.35 + 0.65 * sh);
  }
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
  col += base * uSunGlow * pow(1.0 - max(dot(N, V), 0.0), 3.0) * wrap * 0.14 * (0.4 + 0.6 * sh);
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  const shadowInstVS = H + QATTR + `
layout(location=0) in vec3 aQPos;
layout(location=5) in vec4 iXA;
layout(location=6) in vec4 iXB;
uniform mat4 uLightVP;
void main(){
  vec3 p = qDecode(aQPos) * iXB.xyz;
  float c = cos(iXA.w), s = sin(iXA.w);
  vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iXA.xyz;
  gl_Position = uLightVP * vec4(w, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Far-tree billboard impostors
  // Attribute-less camera-facing quad (6 vertices from gl_VertexID) + per-instance stream:
  //   iXA = (x, y, z, 0), iXB = (halfWidth, scaleY, kind, seed), iTint = (canopy tint rgb, 0)
  //   kind: 0 = cypress, 1 = stone pine, 2 = shrub.  Silhouette is evaluated analytically per pixel.
  // ---------------------------------------------------------------------------
  const impostorVS = H + INST_ATTRS + `
uniform mat4 uViewProj;
uniform vec3 uCamPos;
out vec2 vUV; out vec3 vWorld; out vec4 vInfo; out vec3 vTint;
void main(){
  float cx = (gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4) ? 1.0 : -1.0;
  float cy = (gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5) ? 1.0 : 0.0;
  float kind = iXB.z;
  float h = iXB.y * (kind < 0.5 ? 1.16 : (kind < 1.5 ? 1.06 : 1.0));
  float w = iXB.x;
  vec2 d = uCamPos.xz - iXA.xz;
  float dl = length(d);
  d = dl > 1e-3 ? d / dl : vec2(0.0, 1.0);
  vec2 right = vec2(d.y, -d.x);
  vec3 wp = vec3(iXA.x + right.x * cx * w, iXA.y + cy * h, iXA.z + right.y * cx * w);
  vWorld = wp; vUV = vec2(cx, cy); vInfo = vec4(kind, iXB.w, w, h); vTint = iTint.rgb;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

  const impostorFS = H + NOISE + ATMOS + `
in vec2 vUV; in vec3 vWorld; in vec4 vInfo; in vec3 vTint;
out vec4 fragColor;

float impostorMask(float x, float y, float kind, float seed){
  float n1 = vnoise(vec2(x * 4.0 + seed * 17.0, y * 7.0 + seed * 31.0));
  float n2 = vnoise(vec2(x * 11.0 + seed * 7.0, y * 19.0 + seed * 3.0));
  float rag = (n1 - 0.5) * 0.20 + (n2 - 0.5) * 0.10;
  if (kind < 0.5) {
    // cypress: tall tapering teardrop on a short trunk
    float w = 0.74 * sin(3.14159265 * pow(clamp(y, 0.0, 1.0), 0.60)) * (1.0 - 0.22 * y) + 0.06 * (1.0 - y);
    w += rag * (0.30 + 0.70 * y);
    float body = smoothstep(0.07, -0.05, abs(x) - max(w, 0.0)) * smoothstep(0.02, 0.07, y) * smoothstep(1.0, 0.955, y);
    float trunk = smoothstep(0.085, 0.04, abs(x + (n1 - 0.5) * 0.03)) * smoothstep(0.06, 0.02, y);
    return max(body, trunk);
  } else if (kind < 1.5) {
    // stone pine: slim leaning trunk under a flattened umbrella canopy
    float lean = (seed - 0.5) * 0.22 * y;
    float trunk = smoothstep(0.050, 0.024, abs(x - lean)) * smoothstep(0.10, 0.05, y) * step(y, 0.78);
    vec2 d = vec2((x - lean * 1.2) / (0.80 + rag * 0.7), (y - 0.76) / (0.19 + rag * 0.35));
    float canopy = smoothstep(1.02, 0.82, length(d));
    float l1 = smoothstep(1.0, 0.82, length(vec2((x - 0.30) / 0.46, (y - 0.705) / 0.14)));
    float l2 = smoothstep(1.0, 0.82, length(vec2((x + 0.34) / 0.44, (y - 0.70) / 0.13)));
    float l3 = smoothstep(1.0, 0.82, length(vec2((x - lean) / 0.52, (y - 0.655) / 0.11)));
    return max(max(trunk, canopy), max(l1, max(l2, l3)));
  }
  // shrub: low rounded clump
  vec2 d = vec2(x / (0.85 + rag * 0.9), (y - 0.46) / (0.43 + rag * 0.55));
  return smoothstep(1.02, 0.84, length(d));
}

void main(){
  float x = vUV.x, y = vUV.y;
  float kind = vInfo.x, seed = vInfo.y;
  if (impostorMask(x, y, kind, seed) < 0.5) discard;
  float n1 = vnoise(vec2(x * 5.0 + seed * 23.0, y * 9.0 + seed * 13.0));
  float n2 = vnoise(vec2(x * 17.0 - seed * 5.0, y * 23.0 + seed * 41.0));
  // fake canopy lighting: sun azimuth projected on the billboard's horizontal axis
  vec3 rightAxis = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(uCamPos - vWorld)));
  vec2 sunXZ = normalize(uSunDir.xz + vec2(0.0001));
  float side = dot(rightAxis.xz, sunXZ) * x; // > 0 on the sun-facing half
  float lit = clamp(0.50 + 0.36 * side + 0.24 * (y - 0.45), 0.0, 1.0);
  float ao = mix(0.42, 1.0, smoothstep(0.0, 0.82, y + (n1 - 0.5) * 0.20)) * (0.70 + 0.30 * smoothstep(0.15, 0.85, n1 * 0.55 + n2 * 0.45));
  // pine trunks read as bark rather than green canopy
  float barkMask = 0.0;
  if (kind > 0.5 && kind < 1.5) {
    float lean = (seed - 0.5) * 0.22 * y;
    barkMask = (1.0 - smoothstep(0.46, 0.60, y)) * smoothstep(0.36, 0.14, abs(x - lean));
  }
  vec3 canopy = vTint * (0.80 + 0.35 * n2);
  vec3 base = mix(canopy, vec3(0.060, 0.038, 0.022), barkMask);
  vec3 sun = uSunLight * mix(vec3(0.28), vec3(0.52), lit) * mix(vec3(1.0), vec3(1.16, 1.18, 0.82), 1.0 - barkMask);
  vec3 amb = ambientLight(vec3(0.0, 0.55, 0.84));
  vec3 col = base * (sun + amb * (0.48 + 0.62 * ao));
  // backlit rim translucency around the sun side
  col += base * uSunGlow * pow(clamp(side * 0.5 + 0.5, 0.0, 1.0), 3.0) * (0.10 + 0.18 * (1.0 - y)) * (1.0 - barkMask);
  col *= 0.72 + 0.28 * ao;
  col = fogApply(col, vWorld);
  fragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Volumetric headlamp beams (additive camera-facing quads, twilight)
  // ---------------------------------------------------------------------------
  const beamVS = H + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in vec2 aUV;
uniform mat4 uViewProj;
out vec3 vCol; out vec2 vUV; out vec3 vWorld;
void main(){ vCol = aColor.rgb; vUV = aUV; vWorld = aPos; gl_Position = uViewProj * vec4(aPos, 1.0); }`;
  const beamFS = H + `
uniform vec3 uCamPos;
in vec3 vCol; in vec2 vUV; in vec3 vWorld; out vec4 fragColor;
void main(){
  float x = abs(vUV.x * 2.0 - 1.0);
  float across = 1.0 - x; across = across * across;
  float along = smoothstep(0.0, 0.10, vUV.y) * (1.0 - smoothstep(0.30, 1.0, vUV.y));
  // forward Mie scatter intensity in mist when looking toward headlamps
  float dist = length(vWorld - uCamPos);
  float scatter = 1.0 + 0.45 * exp(-dist * 0.025);
  float a = across * along * scatter;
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
    carInst: { vs: carInstVS, fs: carInstFS },
    shadow: { vs: shadowVS, fs: shadowFS },
    shadowInst: { vs: shadowInstVS, fs: shadowFS },
    shadowCar: { vs: shadowCarVS, fs: shadowFS },
    inst: { vs: instVS, fs: instFS },
    impostor: { vs: impostorVS, fs: impostorFS },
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
