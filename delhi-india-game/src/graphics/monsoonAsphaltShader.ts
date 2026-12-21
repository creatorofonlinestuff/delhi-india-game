/**
 * Monsoon wet-asphalt shading.
 *
 * Water fills the asphalt's porosity: the film darkens the diffuse albedo
 * (Beer-Lambert through the film) and drops the effective roughness, which
 * turns the GGX lobe into the long glare streak of a wet road. Raindrop impacts
 * excite damped radial capillary rings
 *
 *   h(r, t) = A · e^(−γr − δt) · sin(kr − ωt)
 *
 * whose analytic gradient perturbs the shading normal. The CPU reference and
 * the GLSL patch share the same constants so tests pin the visual behaviour.
 */

import * as THREE from 'three';

export interface RippleParams {
  amplitudeM: number;
  waveNumberRadPerM: number;
  angularFrequencyRadPerS: number;
  radialDecayPerM: number;
  timeDecayPerS: number;
}

export const DEFAULT_RIPPLE: RippleParams = {
  amplitudeM: 0.0016,
  waveNumberRadPerM: 11.5,
  angularFrequencyRadPerS: 17.5,
  radialDecayPerM: 2.4,
  timeDecayPerS: 1.35,
};

export interface WetAsphaltInputs {
  rainMmH: number;
  porosity: number;
  slopeDeg: number;
  microReliefMm: number;
  roughnessDry: number;
  albedoDry: number;
  ndotv: number;
  ndotl: number;
  ndoth: number;
  rippleRadiusM: number;
  timeS: number;
}

export interface WetAsphaltResult {
  filmMm: number;
  puddleFraction: number;
  roughnessEffective: number;
  albedo: number;
  fresnel: number;
  specularGgx: number;
  diffuse: number;
  rippleHeightM: number;
  rippleSlope: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function fresnelSchlick(cosTheta: number, f0 = 0.04): number {
  const c = clamp(cosTheta, 0, 1);
  return f0 + (1 - f0) * Math.pow(1 - c, 5);
}

/** Trowbridge-Reitz (GGX) normal distribution. */
export function ggxDistribution(ndoth: number, roughness: number): number {
  const a = Math.max(0.02, roughness) ** 2;
  const a2 = a * a;
  const c = clamp(ndoth, 0, 1);
  const denom = c * c * (a2 - 1) + 1;
  return a2 / Math.max(1e-9, Math.PI * denom * denom);
}

/** Smith-Schlick masking-shadowing. */
export function ggxGeometry(ndotv: number, ndotl: number, roughness: number): number {
  const k = ((Math.max(0.02, roughness) + 1) ** 2) / 8;
  const gv = ndotv / (ndotv * (1 - k) + k);
  const gl = ndotl / (ndotl * (1 - k) + k);
  return clamp(gv * gl, 0, 1);
}

/** Damped radial capillary height h(r,t) = A e^(−γr−δt) sin(kr−ωt). */
export function rippleHeight(rM: number, tS: number, params: RippleParams = DEFAULT_RIPPLE): number {
  const r = Math.max(0, rM);
  const t = Math.max(0, tS);
  return (
    params.amplitudeM *
    Math.exp(-params.radialDecayPerM * r - params.timeDecayPerS * t) *
    Math.sin(params.waveNumberRadPerM * r - params.angularFrequencyRadPerS * t)
  );
}

/** Analytic ∂h/∂r and ∂h/∂t of the ripple. */
export function rippleGradient(
  rM: number,
  tS: number,
  params: RippleParams = DEFAULT_RIPPLE
): { dhdr: number; dhdt: number } {
  const r = Math.max(0, rM);
  const t = Math.max(0, tS);
  const envelope = params.amplitudeM * Math.exp(-params.radialDecayPerM * r - params.timeDecayPerS * t);
  const phase = params.waveNumberRadPerM * r - params.angularFrequencyRadPerS * t;
  const sin = Math.sin(phase);
  const cos = Math.cos(phase);
  return {
    dhdr: envelope * (params.waveNumberRadPerM * cos - params.radialDecayPerM * sin),
    dhdt: envelope * (-params.angularFrequencyRadPerS * cos - params.timeDecayPerS * sin),
  };
}

/** Perturbs a base normal by the radial slope of the ring. */
export function rippleNormal(
  baseNormal: { x: number; y: number; z: number },
  radialDir: { x: number; z: number },
  dhdr: number
): { x: number; y: number; z: number } {
  const x = baseNormal.x - radialDir.x * dhdr;
  const y = baseNormal.y;
  const z = baseNormal.z - radialDir.z * dhdr;
  const len = Math.hypot(x, y, z);
  return len > 1e-9 ? { x: x / len, y: y / len, z: z / len } : { x: 0, y: 1, z: 0 };
}

/** Water film thickness retained on a sloped porous surface, millimetres. */
export function waterFilmThicknessMm(rainMmH: number, porosity: number, slopeDeg: number): number {
  const rain = Math.max(0, rainMmH);
  const pore = clamp(porosity, 0, 1);
  const drainage = Math.cos((clamp(slopeDeg, 0, 89) * Math.PI) / 180);
  return Math.min(8, rain * 0.08 * (0.35 + pore) * drainage);
}

/** Fraction of the surface covered by standing water. */
export function puddleFraction(filmMm: number, microReliefMm: number, slopeDeg: number): number {
  const relief = Math.max(0.05, microReliefMm);
  const gravity = Math.max(0.05, Math.cos((clamp(slopeDeg, 0, 89) * Math.PI) / 180));
  const pooled = (Math.max(0, filmMm) - relief * 0.25) / relief;
  return clamp(pooled * gravity * 1.6, 0, 1);
}

/** Beer-Lambert darkening of the dry albedo under a water film. */
export function wetAlbedo(albedoDry: number, filmMm: number, puddle: number): number {
  const film = Math.max(0, filmMm);
  return clamp(albedoDry * (0.5 + 0.5 * Math.exp(-film * 0.85)) * (1 - puddle * 0.35), 0.01, 1);
}

/** Effective roughness: water smooths the micro-texture, puddles mirror. */
export function wetRoughness(roughnessDry: number, filmMm: number, puddle: number): number {
  return clamp(roughnessDry * (1 - 0.55 * clamp(filmMm / 2, 0, 1)) * (1 - 0.75 * puddle), 0.02, 1);
}

/** Complete CPU reference of the wet-asphalt BRDF. */
export function evaluateWetAsphalt(input: WetAsphaltInputs, ripple: RippleParams = DEFAULT_RIPPLE): WetAsphaltResult {
  const filmMm = waterFilmThicknessMm(input.rainMmH, input.porosity, input.slopeDeg);
  const puddle = puddleFraction(filmMm, input.microReliefMm, input.slopeDeg);
  const roughness = wetRoughness(input.roughnessDry, filmMm, puddle);
  const albedo = wetAlbedo(input.albedoDry, filmMm, puddle);
  const fresnel = fresnelSchlick(input.ndotv, 0.035 + puddle * 0.04);
  const distribution = ggxDistribution(input.ndoth, roughness);
  const geometry = ggxGeometry(Math.max(1e-3, input.ndotv), Math.max(1e-3, input.ndotl), roughness);
  const specularGgx = (distribution * geometry * fresnel) / Math.max(1e-3, 4 * input.ndotv * input.ndotl);
  const diffuse = (albedo / Math.PI) * (1 - fresnel) * Math.max(0, input.ndotl);
  const height = rippleHeight(input.rippleRadiusM, input.timeS, ripple);
  const gradient = rippleGradient(input.rippleRadiusM, input.timeS, ripple);
  return {
    filmMm,
    puddleFraction: puddle,
    roughnessEffective: roughness,
    albedo,
    fresnel,
    specularGgx,
    diffuse,
    rippleHeightM: height,
    rippleSlope: gradient.dhdr,
  };
}

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

/** Shared GLSL helpers injected into the patched standard material. */
export const WET_ASPHALT_GLSL = /* glsl */ `
uniform float uWetTime;
uniform float uRainIntensity;
uniform float uPuddleDepth;
uniform float uRippleAmplitude;
uniform float uRippleFrequency;
uniform float uRippleDecay;
uniform float uRippleDamping;
uniform float uRoadRoughness;
uniform float uSpecularIntensity;
uniform vec3 uSunDirection;
uniform vec3 uSkyColor;
uniform float uFogDensity;
varying vec3 vWetWorldPos;
varying vec3 vWetNormal;

float wetHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float wetNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), u.x),
             mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float rippleHeight(float r, float t) {
  return uRippleAmplitude * exp(-uRippleDecay * r - uRippleDamping * t) * sin(uRippleFrequency * r - 17.5 * t);
}
float ggx(float ndoth, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float d = ndoth * ndoth * (a2 - 1.0) + 1.0;
  return a2 / max(0.0001, 3.14159265 * d * d);
}
float fresnel(float cosTheta) {
  return 0.04 + 0.96 * pow(1.0 - clamp(cosTheta, 0.0, 1.0), 5.0);
}
float puddleMask(vec2 p) {
  float basin = wetNoise(p * 0.11) * 0.65 + wetNoise(p * 0.37) * 0.35;
  return smoothstep(0.55 - uPuddleDepth * 0.3, 0.8, basin) * clamp(uPuddleDepth * 2.0, 0.0, 1.0);
}
vec3 perturbWetNormal(vec3 n, vec3 worldPos, vec3 viewDir) {
  float radius = length(worldPos.xz * vec2(1.0, 1.0));
  vec2 radial = normalize(worldPos.xz + vec2(0.0001));
  float t = uWetTime;
  float h = 0.0;
  h += rippleHeight(radius, t);
  h += 0.5 * rippleHeight(radius * 1.7 + 3.1, t * 1.3 + 1.7);
  float dr = 0.001;
  float dhdr = (rippleHeight(radius + dr, t) - rippleHeight(radius - dr, t)) / (2.0 * dr);
  vec3 tangent = vec3(radial.x, 0.0, radial.y);
  return normalize(n - tangent * dhdr * 0.9);
}
vec3 wetAsphaltSpecular(vec3 n, vec3 viewDir, vec3 lightDir, float puddle) {
  vec3 halfDir = normalize(viewDir + lightDir);
  float ndoth = max(0.0, dot(n, halfDir));
  float ndotv = max(0.001, dot(n, viewDir));
  float ndotl = max(0.0, dot(n, lightDir));
  float roughness = mix(uRoadRoughness, 0.025, puddle);
  return vec3(ggx(ndoth, roughness) * fresnel(ndotv) * ndotl / max(0.001, 4.0 * ndotv)) * uSpecularIntensity;
}
`;

export const MONSOON_ASPHALT_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
varying vec3 vWetWorldPos;
varying vec3 vWetNormal;

uniform float uWetTime;
uniform float uRainIntensity;
uniform float uPuddleDepth;
uniform float uRippleAmplitude;
uniform float uRippleFrequency;
uniform float uRippleDecay;
uniform float uRippleDamping;
uniform float uRoadRoughness;
uniform float uSpecularIntensity;
uniform vec3 uSunDirection;
uniform vec3 uSkyColor;
uniform float uFogDensity;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float sum = 0.0; float amp = 0.5;
  for (int i = 0; i < 5; i++) { sum += noise(p) * amp; p *= 2.03; amp *= 0.5; }
  return sum;
}
float rippleHeight(float r, float t) {
  return uRippleAmplitude * exp(-uRippleDecay * r - uRippleDamping * t) * sin(uRippleFrequency * r - 17.5 * t);
}
float ggx(float ndoth, float roughness) {
  float a = roughness * roughness; float a2 = a * a;
  float d = ndoth * ndoth * (a2 - 1.0) + 1.0;
  return a2 / max(0.0001, 3.14159265 * d * d);
}
float fresnel(float cosTheta) { return 0.04 + 0.96 * pow(1.0 - clamp(cosTheta, 0.0, 1.0), 5.0); }
float puddleMask(vec2 p) {
  float basin = fbm(p * 0.13) * 0.7 + fbm(p * 0.47) * 0.3;
  return smoothstep(0.52 - uPuddleDepth * 0.3, 0.78, basin) * clamp(uPuddleDepth * 2.0, 0.0, 1.0);
}

void main() {
  vec3 viewDir = normalize(cameraPosition - vWetWorldPos);
  float puddle = puddleMask(vWetWorldPos.xz);
  float radius = length(vWetWorldPos.xz);
  vec2 radial = normalize(vWetWorldPos.xz + vec2(0.0001));
  float dr = 0.001;
  float dhdr = (rippleHeight(radius + dr, uWetTime) - rippleHeight(radius - dr, uWetTime)) / (2.0 * dr);
  vec3 n = normalize(vWetNormal - vec3(radial.x, 0.0, radial.y) * dhdr);

  float aggregate = fbm(vWetWorldPos.xz * 4.5);
  float aggregate2 = fbm(vWetWorldPos.xz * 19.0);
  vec3 albedo = mix(vec3(0.075, 0.072, 0.07), vec3(0.16, 0.155, 0.15), aggregate);
  albedo *= 0.75 + 0.25 * aggregate2;
  albedo *= mix(1.0, 0.48, clamp(uRainIntensity + puddle, 0.0, 1.0));

  vec3 lightDir = normalize(uSunDirection);
  vec3 halfDir = normalize(viewDir + lightDir);
  float ndoth = max(0.0, dot(n, halfDir));
  float ndotv = max(0.001, dot(n, viewDir));
  float ndotl = max(0.0, dot(n, lightDir));
  float roughness = mix(uRoadRoughness, 0.02, puddle);
  vec3 specular = vec3(ggx(ndoth, roughness) * fresnel(ndotv) * ndotl / max(0.001, 4.0 * ndotv)) * uSpecularIntensity;
  vec3 diffuse = albedo * (uSkyColor * 0.55 + vec3(ndotl) * 0.45);
  vec3 color = diffuse + specular;

  // Rain streaks and faint lane paint.
  float streak = smoothstep(0.86, 1.0, noise(vec2(vWetWorldPos.x * 6.0, vWetWorldPos.z * 0.35 + uWetTime * 9.0)));
  color += streak * uRainIntensity * 0.08;
  float lane = smoothstep(0.02, 0.0, abs(fract(vWetWorldPos.x / 7.0) - 0.5) - 0.47);
  color += lane * vec3(0.55, 0.52, 0.42) * 0.12;

  float fog = 1.0 - exp(-uFogDensity * length(cameraPosition - vWetWorldPos));
  color = mix(color, uSkyColor, clamp(fog, 0.0, 1.0));
  vec3 mapped = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  gl_FragColor = vec4(pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export interface MonsoonAsphaltUniforms {
  uWetTime: { value: number };
  uRainIntensity: { value: number };
  uPuddleDepth: { value: number };
  uRippleAmplitude: { value: number };
  uRippleFrequency: { value: number };
  uRippleDecay: { value: number };
  uRippleDamping: { value: number };
  uRoadRoughness: { value: number };
  uSpecularIntensity: { value: number };
  uSunDirection: { value: THREE.Vector3 };
  uSkyColor: { value: THREE.Color };
  uFogDensity: { value: number };
}

export function createMonsoonAsphaltUniforms(): MonsoonAsphaltUniforms {
  return {
    uWetTime: { value: 0 },
    uRainIntensity: { value: 0.65 },
    uPuddleDepth: { value: 0.5 },
    uRippleAmplitude: { value: DEFAULT_RIPPLE.amplitudeM },
    uRippleFrequency: { value: DEFAULT_RIPPLE.waveNumberRadPerM },
    uRippleDecay: { value: DEFAULT_RIPPLE.radialDecayPerM },
    uRippleDamping: { value: DEFAULT_RIPPLE.timeDecayPerS },
    uRoadRoughness: { value: 0.42 },
    uSpecularIntensity: { value: 1.25 },
    uSunDirection: { value: new THREE.Vector3(0.2, 0.55, 0.8) },
    uSkyColor: { value: new THREE.Color(0x5b6b7c) },
    uFogDensity: { value: 0.0009 },
  };
}

/**
 * Patches a Three.js standard material with the wet-asphalt normal ripple,
 * porosity darkening and GGX glare. Idempotent per material instance.
 */
export function attachMonsoonAsphaltShader(
  material: THREE.Material,
  uniforms: MonsoonAsphaltUniforms
): void {
  const target = material as THREE.Material & { userData: Record<string, unknown> };
  if (target.userData.monsoonAsphaltPatched) return;
  target.userData.monsoonAsphaltPatched = true;

  const previousCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previousCompile) previousCompile(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWetWorldPos;
varying vec3 vWetNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 wetWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
wetWorld = instanceMatrix * wetWorld;
#endif
wetWorld = modelMatrix * wetWorld;
vWetWorldPos = wetWorld.xyz;
vWetNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WET_ASPHALT_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float wetPuddle = puddleMask(vWetWorldPos.xz);
diffuseColor.rgb *= mix(1.0, 0.46, clamp(uRainIntensity * 0.7 + wetPuddle * 0.6, 0.0, 1.0));`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = perturbWetNormal(normal, vWetWorldPos, normalize(cameraPosition - vWetWorldPos));`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
vec3 wetViewDir = normalize(cameraPosition - vWetWorldPos);
vec3 wetGlare = wetAsphaltSpecular(normal, wetViewDir, normalize(uSunDirection), wetPuddle);
gl_FragColor.rgb += wetGlare;`
      );
  };
  material.customProgramCacheKey = () => 'monsoon-wet-asphalt-v1';
  material.needsUpdate = true;
}

export interface MonsoonState {
  timeS: number;
  rainMmH: number;
  puddleDepth: number;
  sunDirection: { x: number; y: number; z: number };
  skyColor: number;
  fogDensity: number;
}

export function updateMonsoonAsphaltUniforms(
  uniforms: MonsoonAsphaltUniforms,
  state: MonsoonState
): void {
  uniforms.uWetTime.value = state.timeS;
  uniforms.uRainIntensity.value = clamp(state.rainMmH / 40, 0, 1);
  uniforms.uPuddleDepth.value = clamp(state.puddleDepth, 0, 1);
  uniforms.uSunDirection.value.set(state.sunDirection.x, state.sunDirection.y, state.sunDirection.z);
  uniforms.uSkyColor.value.setHex(state.skyColor);
  uniforms.uFogDensity.value = state.fogDensity;
}

/** Rain intensity → ripple amplitude in metres (heavier rain, taller rings). */
export function rippleAmplitudeForRain(rainMmH: number): number {
  return DEFAULT_RIPPLE.amplitudeM * (0.4 + clamp(rainMmH / 30, 0, 1) * 1.6);
}
