/**
 * Physically motivated Rayleigh & Mie atmospheric scattering.
 *
 * Single-scattering radiance for a view ray from altitude h:
 *
 *   L(x̂) = ∫ T_view(t) · [β_R ρ_R(t) P_R(μ) + β_M ρ_M(t) P_M(μ)] · T_sun(t) dt
 *
 * with exponential density profiles ρ = exp(−height / H), Rayleigh phase
 * P_R = 3(1+μ²)/16π, Henyey-Greenstein Mie phase, and a tent-shaped ozone layer.
 * The transmittances are Beer-Lambert: T = exp(−∫βρ). Higher altitude means less
 * air mass above the viewer, which is why Ladakh skies are cobalt while the
 * plains are milky; the same integral produces golden-hour alpenglow when the
 * sun is low and the Mie term is warm.
 *
 * The GLSL dome below mirrors the CPU reference so tests can pin the look.
 */

import * as THREE from 'three';
import { addV3, dotV3, lengthV3, normalizeV3, scaleV3, v3, type Vec3 } from './bishopRoadMesh';

export const EARTH_RADIUS_M = 6_371_000;
export const ATMOSPHERE_TOP_M = 80_000;

export interface AtmosphericParams {
  rayleighScaleHeightM: number;
  mieScaleHeightM: number;
  ozoneScaleHeightM: number;
  /** Rayleigh scattering coefficients per metre, RGB. */
  rayleighBeta: Vec3;
  /** Mie scattering coefficient per metre (scalar, grey). */
  mieBeta: number;
  mieG: number;
  ozoneBeta: Vec3;
  sunIntensity: Vec3;
  exposure: number;
  groundAlbedo: number;
  horizonHaze: number;
}

export const DEFAULT_ATMOSPHERE: AtmosphericParams = {
  rayleighScaleHeightM: 8_500,
  mieScaleHeightM: 1_200,
  ozoneScaleHeightM: 8_000,
  rayleighBeta: v3(5.8e-6, 13.5e-6, 33.1e-6),
  mieBeta: 21e-6,
  mieG: 0.76,
  ozoneBeta: v3(0.65e-6, 1.88e-6, 0.085e-6),
  sunIntensity: v3(1, 0.96, 0.9),
  exposure: 1,
  groundAlbedo: 0.12,
  horizonHaze: 0.35,
};

export type AtmospherePresetId =
  | 'ladakhCobalt'
  | 'himalayanAlpenglow'
  | 'winterFog'
  | 'monsoonStorm'
  | 'monsoonNight';

export interface AtmospherePreset extends AtmosphericParams {
  id: AtmospherePresetId;
  label: string;
  fogDensity: number;
  cloudCover: number;
  starIntensity: number;
  sunElevationDeg: number;
  sunColor: Vec3;
}

export const ATMOSPHERE_PRESETS: Record<AtmospherePresetId, AtmospherePreset> = {
  ladakhCobalt: {
    ...DEFAULT_ATMOSPHERE,
    id: 'ladakhCobalt',
    label: 'Ladakh Cobalt',
    rayleighBeta: v3(6.2e-6, 14.8e-6, 36.4e-6),
    mieBeta: 7e-6,
    ozoneBeta: v3(0.9e-6, 2.4e-6, 0.11e-6),
    exposure: 1.15,
    horizonHaze: 0.18,
    fogDensity: 0.00004,
    cloudCover: 0.08,
    starIntensity: 0,
    sunElevationDeg: 52,
    sunColor: v3(1, 0.98, 0.94),
  },
  himalayanAlpenglow: {
    ...DEFAULT_ATMOSPHERE,
    id: 'himalayanAlpenglow',
    label: 'Himalayan Alpenglow',
    mieBeta: 42e-6,
    mieG: 0.86,
    exposure: 1.35,
    horizonHaze: 0.55,
    groundAlbedo: 0.2,
    fogDensity: 0.00012,
    cloudCover: 0.24,
    starIntensity: 0,
    sunElevationDeg: 3.5,
    sunIntensity: v3(1.05, 0.72, 0.46),
    sunColor: v3(1, 0.62, 0.34),
  },
  winterFog: {
    ...DEFAULT_ATMOSPHERE,
    id: 'winterFog',
    label: 'Winter Fog',
    mieBeta: 58e-6,
    mieG: 0.62,
    exposure: 0.95,
    horizonHaze: 0.9,
    groundAlbedo: 0.45,
    fogDensity: 0.0014,
    cloudCover: 0.55,
    starIntensity: 0,
    sunElevationDeg: 18,
    sunIntensity: v3(0.72, 0.76, 0.82),
    sunColor: v3(0.86, 0.9, 0.96),
  },
  monsoonStorm: {
    ...DEFAULT_ATMOSPHERE,
    id: 'monsoonStorm',
    label: 'Monsoon Storm',
    mieBeta: 66e-6,
    mieG: 0.72,
    exposure: 0.72,
    horizonHaze: 0.75,
    groundAlbedo: 0.08,
    fogDensity: 0.0008,
    cloudCover: 0.92,
    starIntensity: 0,
    sunElevationDeg: 34,
    sunIntensity: v3(0.42, 0.46, 0.52),
    sunColor: v3(0.7, 0.76, 0.84),
  },
  monsoonNight: {
    ...DEFAULT_ATMOSPHERE,
    id: 'monsoonNight',
    label: 'Monsoon Night',
    mieBeta: 30e-6,
    mieG: 0.7,
    exposure: 2.1,
    horizonHaze: 0.5,
    groundAlbedo: 0.05,
    fogDensity: 0.0006,
    cloudCover: 0.7,
    starIntensity: 0.35,
    sunElevationDeg: -14,
    sunIntensity: v3(0.05, 0.06, 0.09),
    sunColor: v3(0.4, 0.5, 0.7),
  },
};

export function rayleighPhase(mu: number): number {
  return (3 / (16 * Math.PI)) * (1 + mu * mu);
}

export function henyeyGreensteinPhase(mu: number, g: number): number {
  const gg = Math.max(-0.95, Math.min(0.95, g));
  const denom = Math.max(1e-6, 1 + gg * gg - 2 * gg * mu);
  return (1 - gg * gg) / (4 * Math.PI * Math.pow(denom, 1.5));
}

/** Height above sea level of a point on a ray from the planet surface. */
export function rayHeightAt(originRadiusM: number, dir: Vec3, t: number): number {
  const x = dir.x * t;
  const y = originRadiusM + dir.y * t;
  const z = dir.z * t;
  return Math.sqrt(x * x + y * y + z * z) - EARTH_RADIUS_M;
}

/** Nearest positive ray-sphere intersection distance, or Infinity. */
export function raySphereIntersection(originRadiusM: number, dir: Vec3, sphereRadiusM: number): number {
  const b = originRadiusM * dir.y;
  const c = originRadiusM * originRadiusM - sphereRadiusM * sphereRadiusM;
  const disc = b * b - c;
  if (disc < 0) return Number.POSITIVE_INFINITY;
  const sqrtDisc = Math.sqrt(disc);
  const near = -b - sqrtDisc;
  const far = -b + sqrtDisc;
  if (near > 0) return near;
  if (far > 0) return far;
  return Number.POSITIVE_INFINITY;
}

export function atmosphericDensities(heightM: number, params: AtmosphericParams): {
  rayleigh: number;
  mie: number;
  ozone: number;
} {
  const h = Math.max(0, heightM);
  return {
    rayleigh: Math.exp(-h / Math.max(1, params.rayleighScaleHeightM)),
    mie: Math.exp(-h / Math.max(1, params.mieScaleHeightM)),
    ozone: Math.max(0, 1 - Math.abs(h - 25_000) / 15_000),
  };
}

/** Optical depth along a ray (numeric quadrature with exponential steps). */
export function opticalDepth(
  originRadiusM: number,
  dir: Vec3,
  distanceM: number,
  params: AtmosphericParams,
  steps = 10
): { rayleigh: number; mie: number; ozone: number } {
  let rayleigh = 0;
  let mie = 0;
  let ozone = 0;
  for (let i = 0; i < steps; i++) {
    const t = distanceM * ((i + 0.5) / steps);
    const d = atmosphericDensities(rayHeightAt(originRadiusM, dir, t), params);
    const dt = distanceM / steps;
    rayleigh += d.rayleigh * dt;
    mie += d.mie * dt;
    ozone += d.ozone * dt;
  }
  return { rayleigh, mie, ozone };
}

export function beamTransmittance(
  depth: { rayleigh: number; mie: number; ozone: number },
  params: AtmosphericParams
): Vec3 {
  return v3(
    Math.exp(-(params.rayleighBeta.x * depth.rayleigh + params.mieBeta * depth.mie + params.ozoneBeta.x * depth.ozone)),
    Math.exp(-(params.rayleighBeta.y * depth.rayleigh + params.mieBeta * depth.mie + params.ozoneBeta.y * depth.ozone)),
    Math.exp(-(params.rayleighBeta.z * depth.rayleigh + params.mieBeta * depth.mie + params.ozoneBeta.z * depth.ozone))
  );
}

export interface SkyRadianceInput {
  viewDir: Vec3;
  sunDir: Vec3;
  altitudeM: number;
  params?: Partial<AtmosphericParams>;
  steps?: number;
  sunSteps?: number;
}

/**
 * CPU single-scattering reference. Returns linear RGB radiance (before tone
 * mapping). Ground-hitting rays add the albedo-weighted sun transmittance.
 */
export function computeSkyRadiance(input: SkyRadianceInput): Vec3 {
  const params: AtmosphericParams = { ...DEFAULT_ATMOSPHERE, ...input.params };
  const steps = Math.max(4, input.steps ?? 20);
  const sunSteps = Math.max(3, input.sunSteps ?? 8);
  const originRadius = EARTH_RADIUS_M + Math.max(0, input.altitudeM);
  const view = normalizeV3(input.viewDir);
  const sun = normalizeV3(input.sunDir);
  const mu = dotV3(view, sun);
  const groundHit = raySphereIntersection(originRadius, view, EARTH_RADIUS_M);
  const topHit = raySphereIntersection(originRadius, view, EARTH_RADIUS_M + ATMOSPHERE_TOP_M);
  const maxDistance = Math.min(
    Number.isFinite(groundHit) ? groundHit : Number.POSITIVE_INFINITY,
    Number.isFinite(topHit) ? topHit : ATMOSPHERE_TOP_M
  );
  if (!(maxDistance > 0)) return v3(0, 0, 0);

  const phaseR = rayleighPhase(mu);
  const phaseM = henyeyGreensteinPhase(mu, params.mieG);
  const sunDepthBase = opticalDepth(originRadius, sun, Math.sqrt(Math.max(0, (EARTH_RADIUS_M + ATMOSPHERE_TOP_M) ** 2 - originRadius * originRadius)), params, sunSteps);
  const sunTransmittance = beamTransmittance(sunDepthBase, params);

  let accum = v3(0, 0, 0);
  let viewDepth = { rayleigh: 0, mie: 0, ozone: 0 };
  for (let i = 0; i < steps; i++) {
    // Exponential spacing puts samples near the viewer where density is high.
    const u0 = i / steps;
    const u1 = (i + 1) / steps;
    const t0 = maxDistance * u0 * u0;
    const t1 = maxDistance * u1 * u1;
    const tMid = (t0 + t1) * 0.5;
    const dt = t1 - t0;
    const height = rayHeightAt(originRadius, view, tMid);
    const density = atmosphericDensities(height, params);
    viewDepth = {
      rayleigh: viewDepth.rayleigh + density.rayleigh * dt,
      mie: viewDepth.mie + density.mie * dt,
      ozone: viewDepth.ozone + density.ozone * dt,
    };
    const transmittance = beamTransmittance(viewDepth, params);
    const sunAtSample = beamTransmittance(
      {
        rayleigh: sunDepthBase.rayleigh * density.rayleigh,
        mie: sunDepthBase.mie * density.mie,
        ozone: sunDepthBase.ozone * density.ozone,
      },
      params
    );
    const scatterR = scaleV3(
      v3(
        params.rayleighBeta.x * density.rayleigh * phaseR,
        params.rayleighBeta.y * density.rayleigh * phaseR,
        params.rayleighBeta.z * density.rayleigh * phaseR
      ),
      dt
    );
    const scatterM = scaleV3(v3(1, 1, 1), params.mieBeta * density.mie * phaseM * dt);
    const source = addV3(scatterR, scatterM);
    accum = addV3(accum, v3(
      transmittance.x * source.x * sunTransmittance.x * params.sunIntensity.x,
      transmittance.y * source.y * sunTransmittance.y * params.sunIntensity.y,
      transmittance.z * source.z * sunTransmittance.z * params.sunIntensity.z
    ));
  }

  if (Number.isFinite(groundHit) && groundHit <= maxDistance + 1e-6) {
    const groundDepth = opticalDepth(originRadius, view, groundHit, params, Math.max(4, Math.floor(steps / 2)));
    const groundTransmittance = beamTransmittance(groundDepth, params);
    const sunAtGround = beamTransmittance(sunDepthBase, params);
    const light = params.groundAlbedo / Math.PI;
    accum = addV3(accum, v3(
      groundTransmittance.x * sunAtGround.x * params.sunIntensity.x * light,
      groundTransmittance.y * sunAtGround.y * params.sunIntensity.y * light,
      groundTransmittance.z * sunAtGround.z * params.sunIntensity.z * light
    ));
  }

  const horizonBoost = 1 + params.horizonHaze * Math.exp(-Math.abs(view.y) * 6);
  return scaleV3(accum, params.exposure * horizonBoost);
}

/** ACES filmic tone mapping (Narkowicz fit), then sRGB transfer. */
export function acesToneMap(linear: Vec3): Vec3 {
  const map = (x: number) => {
    const v = Math.max(0, x);
    return Math.max(0, Math.min(1, (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14)));
  };
  return v3(map(linear.x), map(linear.y), map(linear.z));
}

export function linearToSrgb(c: number): number {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function skyRadianceToSrgb(linear: Vec3): Vec3 {
  const mapped = acesToneMap(linear);
  return v3(linearToSrgb(mapped.x), linearToSrgb(mapped.y), linearToSrgb(mapped.z));
}

/** Relative air mass / haze at altitude: exponential thinning with scale height. */
export function hazeMultiplier(altitudeM: number, scaleHeightM = 8_500): number {
  return Math.exp(-Math.max(0, altitudeM) / Math.max(1, scaleHeightM));
}

/** Sun direction from elevation/azimuth (degrees), +Y up, -Z north. */
export function sunDirection(elevationDeg: number, azimuthDeg = 180): Vec3 {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return normalizeV3(v3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)));
}

// ---------------------------------------------------------------------------
// GLSL dome
// ---------------------------------------------------------------------------

export const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDirection;
void main() {
  vWorldDirection = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
varying vec3 vWorldDirection;

uniform vec3 uSunDir;
uniform vec3 uRayleighBeta;
uniform float uMieBeta;
uniform vec3 uOzoneBeta;
uniform vec3 uSunIntensity;
uniform float uMieG;
uniform float uExposure;
uniform float uHorizonHaze;
uniform float uFogDensity;
uniform float uCloudCover;
uniform float uCloudTime;
uniform float uStarIntensity;
uniform float uAltitudeM;
uniform float uRayleighScaleHeight;
uniform float uMieScaleHeight;

const float PI = 3.141592653589793;
const float R_EARTH = 6371000.0;
const float R_TOP = 6451000.0;

float rayleighPhase(float mu) { return (3.0 / (16.0 * PI)) * (1.0 + mu * mu); }
float hgPhase(float mu, float g) {
  float g2 = g * g;
  float d = max(0.0001, 1.0 + g2 - 2.0 * g * mu);
  return (1.0 - g2) / (4.0 * PI * pow(d, 1.5));
}
float raySphere(vec3 origin, vec3 dir, float radius) {
  float b = dot(origin, dir);
  float c = dot(origin, origin) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return -1.0;
  float sq = sqrt(disc);
  float t0 = -b - sq;
  float t1 = -b + sq;
  return t0 > 0.0 ? t0 : (t1 > 0.0 ? t1 : -1.0);
}
vec3 densities(float h) {
  return vec3(exp(-max(0.0, h) / uRayleighScaleHeight),
              exp(-max(0.0, h) / uMieScaleHeight),
              max(0.0, 1.0 - abs(h - 25000.0) / 15000.0));
}
vec3 transmittance(vec3 depth) {
  return exp(-(uRayleighBeta * depth.x + uMieBeta * depth.y + uOzoneBeta * depth.z));
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) { sum += noise2(p) * amp; p *= 2.03; amp *= 0.5; }
  return sum;
}

void main() {
  vec3 view = normalize(vWorldDirection);
  vec3 origin = vec3(0.0, R_EARTH + uAltitudeM, 0.0);
  float mu = dot(view, uSunDir);
  float ground = raySphere(origin, view, R_EARTH);
  float top = raySphere(origin, view, R_TOP);
  float maxDist = min(ground > 0.0 ? ground : 1e9, top > 0.0 ? top : 80000.0);
  float sunTop = raySphere(origin, uSunDir, R_TOP);
  vec3 sunDepth = vec3(0.0);
  float sunDist = sunTop > 0.0 ? sunTop : 80000.0;
  for (int i = 0; i < 6; i++) {
    float t = sunDist * (float(i) + 0.5) / 6.0;
    sunDepth += densities(length(origin + uSunDir * t) - R_EARTH) * (sunDist / 6.0);
  }
  vec3 sunT = transmittance(sunDepth);
  vec3 accum = vec3(0.0);
  vec3 depth = vec3(0.0);
  float phaseR = rayleighPhase(mu);
  float phaseM = hgPhase(mu, uMieG);
  for (int i = 0; i < 16; i++) {
    float u0 = float(i) / 16.0;
    float u1 = float(i + 1) / 16.0;
    float t0 = maxDist * u0 * u0;
    float t1 = maxDist * u1 * u1;
    float dt = t1 - t0;
    float h = length(origin + view * (0.5 * (t0 + t1))) - R_EARTH;
    vec3 d = densities(h);
    depth += d * dt;
    vec3 viewT = transmittance(depth);
    vec3 source = uRayleighBeta * d.x * phaseR + uMieBeta * d.y * phaseM;
    accum += viewT * source * sunT * uSunIntensity * dt;
  }
  if (ground > 0.0 && ground <= maxDist) {
    vec3 groundT = transmittance(depth);
    accum += groundT * sunT * 0.09;
  }
  float sunDisk = smoothstep(0.99965, 0.9999, mu);
  accum += sunDisk * uSunIntensity * sunT * 24.0;
  float horizon = exp(-abs(view.y) * 7.0);
  accum *= 1.0 + uHorizonHaze * horizon;
  accum = mix(accum, vec3(accum.g * 0.75 + 0.02, accum.g * 0.78 + 0.02, accum.g * 0.82 + 0.025), uFogDensity * 900.0 * horizon);
  if (uCloudCover > 0.01 && view.y > 0.0) {
    vec2 cloudUv = view.xz / max(0.08, view.y) * 0.55 + vec2(uCloudTime * 0.004, uCloudTime * 0.0017);
    float clouds = smoothstep(0.55 - uCloudCover * 0.45, 0.95, fbm(cloudUv));
    vec3 cloudLight = uSunIntensity * sunT * (0.25 + 0.75 * clamp(dot(view, uSunDir), 0.0, 1.0));
    accum = mix(accum, cloudLight * 0.35, clouds * uCloudCover * 0.85);
  }
  if (uStarIntensity > 0.01 && view.y > 0.0) {
    vec2 starCell = floor(view.xz / max(0.05, view.y) * 120.0);
    float star = step(0.996, hash12(starCell)) * uStarIntensity;
    accum += vec3(star) * (0.6 + 0.4 * uSunIntensity.g);
  }
  accum *= uExposure;
  vec3 mapped = (accum * (2.51 * accum + 0.03)) / (accum * (2.43 * accum + 0.59) + 0.14);
  mapped = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(mapped, 1.0);
}
`;

export interface AtmosphericSkyUniforms {
  uSunDir: { value: THREE.Vector3 };
  uRayleighBeta: { value: THREE.Vector3 };
  uMieBeta: { value: number };
  uOzoneBeta: { value: THREE.Vector3 };
  uSunIntensity: { value: THREE.Vector3 };
  uMieG: { value: number };
  uExposure: { value: number };
  uHorizonHaze: { value: number };
  uFogDensity: { value: number };
  uCloudCover: { value: number };
  uCloudTime: { value: number };
  uStarIntensity: { value: number };
  uAltitudeM: { value: number };
  uRayleighScaleHeight: { value: number };
  uMieScaleHeight: { value: number };
}

export function createAtmosphericSkyUniforms(preset: AtmospherePreset): AtmosphericSkyUniforms {
  const sun = sunDirection(preset.sunElevationDeg, 200);
  return {
    uSunDir: { value: new THREE.Vector3(sun.x, sun.y, sun.z) },
    uRayleighBeta: { value: new THREE.Vector3(preset.rayleighBeta.x, preset.rayleighBeta.y, preset.rayleighBeta.z) },
    uMieBeta: { value: preset.mieBeta },
    uOzoneBeta: { value: new THREE.Vector3(preset.ozoneBeta.x, preset.ozoneBeta.y, preset.ozoneBeta.z) },
    uSunIntensity: { value: new THREE.Vector3(preset.sunIntensity.x, preset.sunIntensity.y, preset.sunIntensity.z) },
    uMieG: { value: preset.mieG },
    uExposure: { value: preset.exposure },
    uHorizonHaze: { value: preset.horizonHaze },
    uFogDensity: { value: preset.fogDensity },
    uCloudCover: { value: preset.cloudCover },
    uCloudTime: { value: 0 },
    uStarIntensity: { value: preset.starIntensity },
    uAltitudeM: { value: 2200 },
    uRayleighScaleHeight: { value: preset.rayleighScaleHeightM },
    uMieScaleHeight: { value: preset.mieScaleHeightM },
  };
}

/** Shader-material sky dome. Rendered on the inside of a large sphere. */
export function createAtmosphericSkyDome(
  preset: AtmospherePreset = ATMOSPHERE_PRESETS.himalayanAlpenglow,
  radiusM = 6000
): THREE.Mesh {
  const uniforms = createAtmosphericSkyUniforms(preset);
  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radiusM, 32, 18), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return mesh;
}

export function updateAtmosphereUniforms(
  material: THREE.ShaderMaterial,
  state: { sunDirection?: Vec3; altitudeM?: number; cloudTimeS?: number; fogDensity?: number }
): void {
  const uniforms = material.uniforms as unknown as AtmosphericSkyUniforms;
  if (state.sunDirection) uniforms.uSunDir.value.set(state.sunDirection.x, state.sunDirection.y, state.sunDirection.z);
  if (typeof state.altitudeM === 'number') uniforms.uAltitudeM.value = state.altitudeM;
  if (typeof state.cloudTimeS === 'number') uniforms.uCloudTime.value = state.cloudTimeS;
  if (typeof state.fogDensity === 'number') uniforms.uFogDensity.value = state.fogDensity;
}

/** Preset lookup that never throws on an unknown id. */
export function resolveAtmospherePreset(id: string): AtmospherePreset {
  return ATMOSPHERE_PRESETS[id as AtmospherePresetId] ?? ATMOSPHERE_PRESETS.himalayanAlpenglow;
}

/** Human-readable sun elevation / haze summary for the HUD. */
export function describeAtmosphere(preset: AtmospherePreset, altitudeM: number): string {
  const airMass = hazeMultiplier(altitudeM, preset.rayleighScaleHeightM);
  return `${preset.label} · sun ${preset.sunElevationDeg.toFixed(1)}° · haze ×${airMass.toFixed(2)} · clouds ${(preset.cloudCover * 100).toFixed(0)}%`;
}

export { lengthV3, normalizeV3, dotV3, v3 };
