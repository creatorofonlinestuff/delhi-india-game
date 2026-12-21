/**
 * Roadside biome instancing.
 *
 *  - Bridson's fast Poisson-disk sampling places trees, milestones and dhaba
 *    lanterns with a guaranteed minimum separation in expected O(N) time.
 *  - Each instance sways as a damped Euler-Bernoulli cantilever beam:
 *
 *        δ(y) = F y² (3L - y) / (6 E I) + A sin(ω₀ t + φ)
 *
 *    The static tip deflection is converted to a small tilt angle around the
 *    axis perpendicular to the wind, so a whole tree can be animated by one
 *    4×4 instance matrix in a single GPU draw call.
 *
 * Pure data in, pure data out: the matrix writer fills a Float32Array that can
 * be uploaded straight into an InstancedBufferAttribute.
 */

export interface FoliageRegion {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface FoliagePoint {
  x: number;
  z: number;
}

/** Deterministic 32-bit PRNG (mulberry32). */
export function createSeededRng(seed: number): () => number {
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
 * Bridson (2007) Poisson-disk sampling over an axis-aligned rectangle.
 * The background grid uses cell size r/√2 so every candidate only needs to
 * test the surrounding 5×5 cells. Deterministic for a given seed.
 */
export function poissonDiskSample(
  region: FoliageRegion,
  radiusM: number,
  seed: number,
  attempts = 30
): FoliagePoint[] {
  const r = Math.max(0.05, radiusM);
  const width = region.maxX - region.minX;
  const depth = region.maxZ - region.minZ;
  if (width <= 0 || depth <= 0) return [];
  const rng = createSeededRng(seed);
  const cell = r / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(depth / cell));
  const grid = new Int32Array(cols * rows).fill(-1);
  const points: FoliagePoint[] = [];
  const active: number[] = [];

  const gridIndex = (x: number, z: number): [number, number] => [
    Math.min(cols - 1, Math.max(0, Math.floor((x - region.minX) / cell))),
    Math.min(rows - 1, Math.max(0, Math.floor((z - region.minZ) / cell))),
  ];

  const addPoint = (x: number, z: number): number => {
    const index = points.length;
    points.push({ x, z });
    const [gx, gz] = gridIndex(x, z);
    grid[gz * cols + gx] = index;
    active.push(index);
    return index;
  };

  addPoint(region.minX + rng() * width, region.minZ + rng() * depth);

  const farEnough = (x: number, z: number): boolean => {
    const [gx, gz] = gridIndex(x, z);
    for (let dz = -2; dz <= 2; dz++) {
      const iz = gz + dz;
      if (iz < 0 || iz >= rows) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const ix = gx + dx;
        if (ix < 0 || ix >= cols) continue;
        const other = grid[iz * cols + ix];
        if (other < 0) continue;
        const p = points[other];
        if ((p.x - x) ** 2 + (p.z - z) ** 2 < r * r) return false;
      }
    }
    return true;
  };

  while (active.length > 0) {
    const activeIndex = Math.floor(rng() * active.length);
    const origin = points[active[activeIndex]];
    let found = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const angle = rng() * Math.PI * 2;
      const distance = r * (1 + rng());
      const x = origin.x + Math.cos(angle) * distance;
      const z = origin.z + Math.sin(angle) * distance;
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) continue;
      if (!farEnough(x, z)) continue;
      addPoint(x, z);
      found = true;
      break;
    }
    if (!found) {
      active[activeIndex] = active[active.length - 1];
      active.pop();
    }
  }
  return points;
}

export interface FoliageSpecies {
  id: string;
  name: string;
  heightM: number;
  /** Bending stiffness E·I in N·m². */
  stiffnessNm2: number;
  /** Frontal drag area, m². */
  dragAreaM2: number;
  /** Flutter amplitude at the tip, metres. */
  flutterM: number;
}

export const HIMALAYAN_SPECIES: readonly FoliageSpecies[] = [
  { id: 'deodar', name: 'Himalayan Deodar', heightM: 16, stiffnessNm2: 2.6e6, dragAreaM2: 9, flutterM: 0.06 },
  { id: 'chir_pine', name: 'Chir Pine', heightM: 11, stiffnessNm2: 1.1e6, dragAreaM2: 5.5, flutterM: 0.05 },
  { id: 'banyan', name: 'Banyan', heightM: 9, stiffnessNm2: 2.2e6, dragAreaM2: 7, flutterM: 0.03 },
  { id: 'neem', name: 'Neem', heightM: 7, stiffnessNm2: 6.5e5, dragAreaM2: 3.2, flutterM: 0.04 },
  { id: 'gulmohar', name: 'Gulmohar', heightM: 8, stiffnessNm2: 8e5, dragAreaM2: 3.8, flutterM: 0.05 },
];

/** Species mix by altitude: plains broadleaf below 800 m, conifers above. */
export function speciesForAltitude(altitudeM: number): FoliageSpecies[] {
  if (altitudeM >= 800) return [HIMALAYAN_SPECIES[0], HIMALAYAN_SPECIES[1]];
  return [HIMALAYAN_SPECIES[2], HIMALAYAN_SPECIES[3], HIMALAYAN_SPECIES[4]];
}

export interface FoliageInstance {
  x: number;
  z: number;
  headingRad: number;
  scale: number;
  phaseRad: number;
  speciesIndex: number;
  heightM: number;
}

export interface FoliageField {
  instances: FoliageInstance[];
  species: FoliageSpecies[];
  seed: number;
  spacingM: number;
  altitudeM: number;
}

export interface FoliageFieldOptions {
  region: FoliageRegion;
  spacingM: number;
  seed: number;
  altitudeM?: number;
  /** Reject points where this returns false (e.g. the road corridor). */
  isAllowed?: (x: number, z: number) => boolean;
}

/** Samples a biome and attaches deterministic per-instance variation. */
export function buildFoliageField(options: FoliageFieldOptions): FoliageField {
  const spacing = Math.max(0.5, options.spacingM);
  const points = poissonDiskSample(options.region, spacing, options.seed);
  const rng = createSeededRng(options.seed ^ 0x9e3779b9);
  const altitudeM = options.altitudeM ?? 300;
  const species = speciesForAltitude(altitudeM);
  const instances: FoliageInstance[] = [];
  for (const point of points) {
    if (options.isAllowed && !options.isAllowed(point.x, point.z)) continue;
    const speciesIndex = Math.floor(rng() * species.length) % species.length;
    instances.push({
      x: point.x,
      z: point.z,
      headingRad: rng() * Math.PI * 2,
      scale: 0.78 + rng() * 0.55,
      phaseRad: rng() * Math.PI * 2,
      speciesIndex,
      heightM: species[speciesIndex].heightM,
    });
  }
  return { instances, species, seed: options.seed, spacingM: spacing, altitudeM };
}

// ---------------------------------------------------------------------------
// Euler-Bernoulli cantilever + wind
// ---------------------------------------------------------------------------

/** Tip deflection of a cantilever with uniform load resultant F. */
export function cantileverTipDeflectionM(forceN: number, lengthM: number, stiffnessNm2: number): number {
  const L = Math.max(0.01, lengthM);
  const EI = Math.max(1e-9, stiffnessNm2);
  return (Math.max(0, forceN) * L * L * L) / (3 * EI);
}

/** Deflection at height y along the beam: δ(y) = F y²(3L − y)/(6EI). */
export function cantileverDeflectionAtM(
  forceN: number,
  lengthM: number,
  stiffnessNm2: number,
  heightM: number
): number {
  const L = Math.max(0.01, lengthM);
  const y = Math.max(0, Math.min(L, heightM));
  const EI = Math.max(1e-9, stiffnessNm2);
  return (Math.max(0, forceN) * y * y * (3 * L - y)) / (6 * EI);
}

export interface WindState {
  /** Wind speed, m/s. */
  speedMs: number;
  /** Direction the wind blows toward, radians in the XZ plane. */
  directionRad: number;
  /** Gust multiplier ≥ 1. */
  gust?: number;
}

/** Aerodynamic drag force on a frontal area: ½ρCdAv². */
export function windForceN(wind: WindState, dragAreaM2: number, dragCoefficient = 1.1): number {
  const rho = 1.225;
  const speed = Math.max(0, wind.speedMs) * Math.max(1, wind.gust ?? 1);
  return 0.5 * rho * Math.max(0.01, dragCoefficient) * Math.max(0, dragAreaM2) * speed * speed;
}

/** Tilt angle at the tree tip: static beam bend plus a flutter oscillation. */
export function swayAngleRad(
  instance: FoliageInstance,
  species: FoliageSpecies,
  timeS: number,
  wind: WindState
): number {
  const force = windForceN(wind, species.dragAreaM2);
  const tip = cantileverTipDeflectionM(force, instance.heightM, species.stiffnessNm2);
  const stiffnessAngle = Math.atan(tip / Math.max(1, instance.heightM));
  const frequency = Math.sqrt(species.stiffnessNm2 / Math.max(1, (species.heightM ** 3) * 40));
  const flutter =
    (species.flutterM / Math.max(1, instance.heightM)) *
    Math.sin(frequency * timeS + instance.phaseRad) *
    Math.min(2.5, 0.4 + wind.speedMs / 8);
  return Math.max(-0.4, Math.min(0.4, stiffnessAngle + flutter));
}

/**
 * Writes one column-major 4×4 matrix per instance into `out`
 * (translation × tilt-toward-wind × heading × uniform scale).
 * Returns the number of matrices written.
 */
export function writeWindMatrices(
  field: FoliageField,
  timeS: number,
  wind: WindState,
  out: Float32Array
): number {
  const count = field.instances.length;
  if (out.length < count * 16) return 0;
  const windX = Math.cos(wind.directionRad);
  const windZ = Math.sin(wind.directionRad);
  // Rotation axis perpendicular to the wind: up × wind direction.
  const axisX = windZ;
  const axisY = 0;
  const axisZ = -windX;

  for (let i = 0; i < count; i++) {
    const instance = field.instances[i];
    const species = field.species[instance.speciesIndex % field.species.length];
    const angle = swayAngleRad(instance, species, timeS, wind);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const rotate = (vx: number, vy: number, vz: number): [number, number, number] => {
      // Rodrigues around the unit axis (axisX, 0, axisZ).
      const dot = axisX * vx + axisZ * vz;
      const crossX = axisY * vz - axisZ * vy;
      const crossY = axisZ * vx - axisX * vz;
      const crossZ = axisX * vy - axisY * vx;
      return [
        vx * cosA + crossX * sinA + axisX * dot * (1 - cosA),
        vy * cosA + crossY * sinA + axisY * dot * (1 - cosA),
        vz * cosA + crossZ * sinA + axisZ * dot * (1 - cosA),
      ];
    };
    const heading = instance.headingRad;
    const right = rotate(Math.cos(heading), 0, -Math.sin(heading));
    const up = rotate(0, 1, 0);
    const forward = rotate(Math.sin(heading), 0, Math.cos(heading));
    const s = instance.scale;
    const offset = i * 16;
    out[offset] = right[0] * s;
    out[offset + 1] = right[1] * s;
    out[offset + 2] = right[2] * s;
    out[offset + 3] = 0;
    out[offset + 4] = up[0] * s;
    out[offset + 5] = up[1] * s;
    out[offset + 6] = up[2] * s;
    out[offset + 7] = 0;
    out[offset + 8] = forward[0] * s;
    out[offset + 9] = forward[1] * s;
    out[offset + 10] = forward[2] * s;
    out[offset + 11] = 0;
    out[offset + 12] = instance.x;
    out[offset + 13] = 0;
    out[offset + 14] = instance.z;
    out[offset + 15] = 1;
  }
  return count;
}
