/**
 * Blue-noise foliage scattering and GPU wind sway.
 *
 * Scattering: Bridson's O(N) Poisson-disk sampler with a background grid of
 * cell size r/√2. Points are rejected on steep slopes, so trees only take root
 * on plantable ground.
 *
 * Mechanics: a tree trunk is a cantilever Euler-Bernoulli beam under a
 * distributed wind load q (N/m):
 *
 *   EI y''(x) = M(x) = q (L − x)² / 2
 *   y(x) = q x² (6L² − 4Lx + x²) / (24 EI),   y(L) = qL⁴ / (8 EI)
 *
 * The wind load is dynamic pressure q = ½ ρ C_d A v², combining the ambient
 * gust with the low-pressure wake of passing trucks. Per-instance phase and
 * stiffness produce a non-repeating sway field, applied in the vertex shader.
 */

import * as THREE from 'three';

export interface Vec2 {
  x: number;
  z: number;
}

export interface PoissonDiskOptions {
  widthM: number;
  heightM: number;
  minDistM: number;
  seed?: number;
  maxPoints?: number;
  k?: number;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Bridson Poisson-disk sampling in a rectangle. O(N) via the background grid:
 * each candidate checks at most 5×5 neighbouring cells.
 */
export function bridsonPoissonDisk(options: PoissonDiskOptions): Vec2[] {
  const width = Math.max(1, options.widthM);
  const height = Math.max(1, options.heightM);
  const radius = Math.max(0.01, options.minDistM);
  const rng = mulberry32(options.seed ?? 2026);
  const k = Math.max(4, Math.floor(options.k ?? 30));
  const maxPoints = Math.max(1, Math.floor(options.maxPoints ?? 100_000));
  const cell = radius / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const grid = new Int32Array(cols * rows).fill(-1);
  const points: Vec2[] = [];
  const active: number[] = [];

  const add = (x: number, z: number): void => {
    const index = points.length;
    points.push({ x, z });
    active.push(index);
    grid[Math.floor(z / cell) * cols + Math.floor(x / cell)] = index;
  };

  add(rng() * width, rng() * height);
  while (active.length > 0 && points.length < maxPoints) {
    const activeIndex = Math.floor(rng() * active.length);
    const origin = points[active[activeIndex]];
    let accepted = false;
    for (let attempt = 0; attempt < k; attempt++) {
      const angle = rng() * Math.PI * 2;
      const distance = radius * (1 + rng());
      const x = origin.x + Math.cos(angle) * distance;
      const z = origin.z + Math.sin(angle) * distance;
      if (x < 0 || z < 0 || x >= width || z >= height) continue;
      const gx = Math.floor(x / cell);
      const gz = Math.floor(z / cell);
      let ok = true;
      for (let dz = -2; dz <= 2 && ok; dz++) {
        for (let dx = -2; dx <= 2 && ok; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
          const index = grid[nz * cols + nx];
          if (index < 0) continue;
          const p = points[index];
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < radius * radius) ok = false;
        }
      }
      if (ok) {
        add(x, z);
        accepted = true;
        break;
      }
    }
    if (!accepted) active.splice(activeIndex, 1);
  }
  return points;
}

/** Empirical points-per-square-metre of a Poisson-disk set. */
export function poissonDensity(points: readonly Vec2[], widthM: number, heightM: number): number {
  return points.length / Math.max(1, widthM * heightM);
}

// ---------------------------------------------------------------------------
// Biomes and procedural species
// ---------------------------------------------------------------------------

export type FoliageBiome = 'haryana_plains' | 'chandigarh' | 'shivalik' | 'alpine';

export interface FoliageSpecies {
  id: string;
  trunkHeightM: number;
  canopyRadiusM: number;
  /** Flexural rigidity EI, N·m². */
  flexuralRigidityNm2: number;
  dragAreaM2: number;
  color: [number, number, number];
}

export const FOLIAGE_SPECIES: Record<FoliageBiome, FoliageSpecies[]> = {
  haryana_plains: [
    { id: 'kikar', trunkHeightM: 7, canopyRadiusM: 3.2, flexuralRigidityNm2: 9_000, dragAreaM2: 5.2, color: [0.33, 0.4, 0.2] },
    { id: 'neem', trunkHeightM: 9, canopyRadiusM: 3.8, flexuralRigidityNm2: 14_000, dragAreaM2: 6.4, color: [0.24, 0.38, 0.22] },
    { id: 'peepal', trunkHeightM: 10, canopyRadiusM: 4.4, flexuralRigidityNm2: 18_500, dragAreaM2: 7.6, color: [0.28, 0.42, 0.24] },
  ],
  chandigarh: [
    { id: 'banyan', trunkHeightM: 11, canopyRadiusM: 5.6, flexuralRigidityNm2: 26_000, dragAreaM2: 9.8, color: [0.2, 0.35, 0.18] },
    { id: 'ashoka', trunkHeightM: 8, canopyRadiusM: 2.8, flexuralRigidityNm2: 11_000, dragAreaM2: 4.6, color: [0.18, 0.4, 0.2] },
    { id: 'eucalyptus', trunkHeightM: 12, canopyRadiusM: 3.1, flexuralRigidityNm2: 16_000, dragAreaM2: 5.8, color: [0.3, 0.42, 0.3] },
  ],
  shivalik: [
    { id: 'chir-pine', trunkHeightM: 14, canopyRadiusM: 2.9, flexuralRigidityNm2: 21_000, dragAreaM2: 5.1, color: [0.16, 0.32, 0.18] },
    { id: 'sal', trunkHeightM: 13, canopyRadiusM: 4.1, flexuralRigidityNm2: 24_000, dragAreaM2: 7.2, color: [0.22, 0.36, 0.16] },
    { id: 'amaltas', trunkHeightM: 8, canopyRadiusM: 3.2, flexuralRigidityNm2: 10_500, dragAreaM2: 4.4, color: [0.42, 0.42, 0.18] },
  ],
  alpine: [
    { id: 'deodar', trunkHeightM: 18, canopyRadiusM: 3.6, flexuralRigidityNm2: 32_000, dragAreaM2: 7.8, color: [0.14, 0.3, 0.2] },
    { id: 'blue-pine', trunkHeightM: 15, canopyRadiusM: 3.0, flexuralRigidityNm2: 26_000, dragAreaM2: 6.1, color: [0.18, 0.34, 0.26] },
    { id: 'rhododendron', trunkHeightM: 4.5, canopyRadiusM: 2.1, flexuralRigidityNm2: 3_200, dragAreaM2: 2.2, color: [0.3, 0.24, 0.16] },
  ],
};

export interface FoliageInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
  speciesIndex: number;
  species: FoliageSpecies;
  windPhase: number;
  color: [number, number, number];
}

export interface ScatterOptions extends PoissonDiskOptions {
  biome: FoliageBiome;
  heightAt: (x: number, z: number) => number;
  /** Maximum plantable slope in degrees. */
  maxSlopeDeg?: number;
  minScale?: number;
  maxScale?: number;
}

/** Poisson-scatters a biome, rejecting steep slopes and jittering species/scale. */
export function scatterBiomeFoliage(options: ScatterOptions): FoliageInstance[] {
  const points = bridsonPoissonDisk(options);
  const species = FOLIAGE_SPECIES[options.biome];
  const rng = mulberry32((options.seed ?? 2026) ^ 0x9e3779b9);
  const maxSlope = Math.tan(((options.maxSlopeDeg ?? 32) * Math.PI) / 180);
  const out: FoliageInstance[] = [];
  for (const point of points) {
    const x = point.x - options.widthM / 2;
    const z = point.z - options.heightM / 2;
    const y = options.heightAt(x, z);
    const h = 1.5;
    const slope = Math.hypot(
      (options.heightAt(x + h, z) - options.heightAt(x - h, z)) / (2 * h),
      (options.heightAt(x, z + h) - options.heightAt(x, z - h)) / (2 * h)
    );
    if (slope > maxSlope) continue;
    const speciesIndex = Math.floor(rng() * species.length);
    const chosen = species[speciesIndex];
    const scale = (options.minScale ?? 0.7) + rng() * ((options.maxScale ?? 1.3) - (options.minScale ?? 0.7));
    out.push({
      x,
      y,
      z,
      scale,
      rotationY: rng() * Math.PI * 2,
      speciesIndex,
      species: chosen,
      windPhase: rng() * Math.PI * 2,
      color: chosen.color,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Euler-Bernoulli cantilever
// ---------------------------------------------------------------------------

/** Deflection of a cantilever under uniform load q at distance x from the root. */
export function cantileverDeflection(xM: number, lengthM: number, EI: number, loadNPerM: number): number {
  const L = Math.max(0.1, lengthM);
  const x = Math.max(0, Math.min(L, xM));
  const q = loadNPerM;
  return (q * x * x * (6 * L * L - 4 * L * x + x * x)) / (24 * Math.max(1e-6, EI));
}

/** Tip deflection y(L) = qL⁴ / (8EI). */
export function cantileverTipDeflection(lengthM: number, EI: number, loadNPerM: number): number {
  const L = Math.max(0.1, lengthM);
  return (loadNPerM * L ** 4) / (8 * Math.max(1e-6, EI));
}

/** Bending moment M(x) = q(L−x)²/2 and curvature M/EI. */
export function cantileverCurvature(xM: number, lengthM: number, EI: number, loadNPerM: number): number {
  const L = Math.max(0.1, lengthM);
  const x = Math.max(0, Math.min(L, xM));
  return (loadNPerM * (L - x) ** 2) / (2 * Math.max(1e-6, EI));
}

/** Dynamic pressure (Pa) on a frontal area. */
export function windPressurePa(speedMs: number, airDensityKgM3 = 1.18, dragCoefficient = 1.1): number {
  const v = Math.max(0, speedMs);
  return 0.5 * airDensityKgM3 * dragCoefficient * v * v;
}

/** Distributed wind load q = pressure × frontal width, N per metre of trunk. */
export function windLoadNPerM(speedMs: number, dragAreaM2: number, trunkHeightM: number): number {
  const height = Math.max(0.5, trunkHeightM);
  return (windPressurePa(speedMs) * Math.max(0.1, dragAreaM2)) / height;
}

/** Correlated gust speed: slow envelope × fast oscillation. */
export function gustSpeedMs(
  timeS: number,
  baseMs: number,
  amplitudeMs: number,
  frequencyHz = 0.21,
  phase = 0
): number {
  const envelope = 0.65 + 0.35 * Math.sin(timeS * 0.09 + phase * 0.37);
  return Math.max(0, baseMs + amplitudeMs * envelope * Math.sin(2 * Math.PI * frequencyHz * timeS + phase));
}

/** Truck wake speed field behind a moving heavy vehicle. */
export function truckWakeSpeedMs(distanceBehindM: number, truckSpeedMs: number): number {
  const d = Math.max(0, distanceBehindM);
  return Math.max(0, truckSpeedMs) * 0.55 * Math.exp(-d / 22) * (1 - Math.exp(-d / 2.5));
}

/** Sway angle at the canopy from a trunk deflection. */
export function swayAngleRad(deflectionM: number, trunkHeightM: number): number {
  return Math.atan2(deflectionM, Math.max(0.5, trunkHeightM));
}

export interface WindField {
  baseSpeedMs: number;
  amplitudeMs: number;
  directionRad: number;
  truckSpeedMs?: number;
  truckDistanceM?: number;
}

/** Per-instance bending under wind + truck wake. */
export function instanceSway(
  instance: FoliageInstance,
  wind: WindField,
  timeS: number
): { loadNPerM: number; tipDeflectionM: number; angleRad: number } {
  const localGust = gustSpeedMs(timeS, wind.baseSpeedMs, wind.amplitudeMs, 0.21, instance.windPhase);
  const wake =
    wind.truckSpeedMs !== undefined && wind.truckDistanceM !== undefined
      ? truckWakeSpeedMs(wind.truckDistanceM, wind.truckSpeedMs)
      : 0;
  const speed = localGust + wake;
  const load = windLoadNPerM(speed, instance.species.dragAreaM2, instance.species.trunkHeightM) * instance.scale;
  const tip = cantileverTipDeflection(
    instance.species.trunkHeightM * instance.scale,
    instance.species.flexuralRigidityNm2 * instance.scale ** 3,
    load
  );
  return { loadNPerM: load, tipDeflectionM: tip, angleRad: swayAngleRad(tip, instance.species.trunkHeightM * instance.scale) };
}

// ---------------------------------------------------------------------------
// GPU instancing
// ---------------------------------------------------------------------------

export interface FoliageInstanceBuffers {
  matrices: Float32Array;
  colors: Float32Array;
  phases: Float32Array;
}

/** Column-major instance matrices (translation · rotationY · uniform scale). */
export function buildInstanceBuffers(instances: readonly FoliageInstance[]): FoliageInstanceBuffers {
  const matrices = new Float32Array(instances.length * 16);
  const colors = new Float32Array(instances.length * 3);
  const phases = new Float32Array(instances.length);
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const c = Math.cos(inst.rotationY) * inst.scale;
    const s = Math.sin(inst.rotationY) * inst.scale;
    const o = i * 16;
    // Rotation about +Y, column-major.
    matrices[o] = c;
    matrices[o + 1] = 0;
    matrices[o + 2] = -s;
    matrices[o + 3] = 0;
    matrices[o + 4] = 0;
    matrices[o + 5] = inst.scale;
    matrices[o + 6] = 0;
    matrices[o + 7] = 0;
    matrices[o + 8] = s;
    matrices[o + 9] = 0;
    matrices[o + 10] = c;
    matrices[o + 11] = 0;
    matrices[o + 12] = inst.x;
    matrices[o + 13] = inst.y;
    matrices[o + 14] = inst.z;
    matrices[o + 15] = 1;
    colors[i * 3] = inst.color[0];
    colors[i * 3 + 1] = inst.color[1];
    colors[i * 3 + 2] = inst.color[2];
    phases[i] = inst.windPhase;
  }
  return { matrices, colors, phases };
}

export interface WindUniforms {
  uWindTime: { value: number };
  uWindStrength: { value: number };
  uWindDirection: { value: THREE.Vector2 };
  uTruckWake: { value: number };
}

export function createWindUniforms(): WindUniforms {
  return {
    uWindTime: { value: 0 },
    uWindStrength: { value: 0.35 },
    uWindDirection: { value: new THREE.Vector2(0.7, 0.7) },
    uTruckWake: { value: 0 },
  };
}

export const FOLIAGE_WIND_GLSL = /* glsl */ `
uniform float uWindTime;
uniform float uWindStrength;
uniform vec2 uWindDirection;
uniform float uTruckWake;
attribute float aWindPhase;
float foliageGust(float t, float phase) {
  float envelope = 0.65 + 0.35 * sin(t * 0.09 + phase * 0.37);
  return envelope * sin(t * 1.32 + phase) + 0.35 * sin(t * 2.71 + phase * 1.7);
}
vec3 swayFoliage(vec3 transformed, float heightFactor) {
  float gust = foliageGust(uWindTime, aWindPhase);
  float bend = (uWindStrength + uTruckWake) * heightFactor * heightFactor;
  return transformed + vec3(uWindDirection.x, 0.0, uWindDirection.y) * gust * bend;
}
`;

/** Adds the per-instance wind phase attribute to an instanced geometry. */
export function attachFoliageWindAttributes(geometry: THREE.BufferGeometry, phases: Float32Array): void {
  geometry.setAttribute('aWindPhase', new THREE.InstancedBufferAttribute(phases, 1));
}

/**
 * Patches an instanced material with beam-bending wind sway. Height above the
 * instance origin drives the quadratic cantilever shape.
 */
export function attachWindSwayShader(material: THREE.Material, uniforms: WindUniforms): void {
  const target = material as THREE.Material & { userData: Record<string, unknown> };
  if (target.userData.foliageWindPatched) return;
  target.userData.foliageWindPatched = true;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previous) previous(shader, renderer);
    shader.uniforms.uWindTime = uniforms.uWindTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uWindDirection = uniforms.uWindDirection;
    shader.uniforms.uTruckWake = uniforms.uTruckWake;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FOLIAGE_WIND_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
transformed = swayFoliage(transformed, clamp(position.y / 12.0, 0.0, 1.0));`
      );
  };
  material.customProgramCacheKey = () => 'foliage-wind-sway-v1';
  material.needsUpdate = true;
}

/** Tiny procedural tree geometry: a trunk cylinder plus three canopy cones. */
export function createTreeGeometry(species: FoliageSpecies, radialSegments = 6): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(
    species.trunkHeightM * 0.035,
    species.trunkHeightM * 0.06,
    species.trunkHeightM * 0.55,
    radialSegments
  );
  trunk.translate(0, species.trunkHeightM * 0.275, 0);
  const parts: THREE.BufferGeometry[] = [trunk.toNonIndexed()];
  for (let layer = 0; layer < 3; layer++) {
    const t = layer / 2;
    const cone = new THREE.ConeGeometry(
      species.canopyRadiusM * (1 - t * 0.45),
      species.trunkHeightM * 0.42,
      radialSegments
    );
    cone.translate(0, species.trunkHeightM * (0.45 + t * 0.3), 0);
    parts.push(cone.toNonIndexed());
  }
  let positionCount = 0;
  for (const part of parts) positionCount += part.getAttribute('position').count;
  const positions = new Float32Array(positionCount * 3);
  const normals = new Float32Array(positionCount * 3);
  let offset = 0;
  for (const part of parts) {
    positions.set(part.getAttribute('position').array as Float32Array, offset * 3);
    normals.set(part.getAttribute('normal').array as Float32Array, offset * 3);
    offset += part.getAttribute('position').count;
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

export interface FoliageMeshBundle {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
  uniforms: WindUniforms;
}

/**
 * Builds one InstancedMesh for a scatter set (one draw call), with vertex-colour
 * variation and the wind-sway shader attached.
 */
export function createFoliageInstancedMesh(
  instances: readonly FoliageInstance[],
  options: { castShadow?: boolean } = {}
): FoliageMeshBundle {
  const baseSpecies = instances[0]?.species ?? FOLIAGE_SPECIES.shivalik[0];
  const geometry = createTreeGeometry(baseSpecies);
  const buffers = buildInstanceBuffers(instances);
  attachFoliageWindAttributes(geometry, buffers.phases);
  const uniforms = createWindUniforms();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0,
    vertexColors: true,
  });
  attachWindSwayShader(material, uniforms);
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, instances.length));
  mesh.instanceMatrix.array.set(buffers.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(buffers.colors, 3);
  mesh.count = instances.length;
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, material, uniforms };
}
