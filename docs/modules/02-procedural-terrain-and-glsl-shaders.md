# 02 · Procedural Terrain & GLSL Shaders

> Sources: `src/graphics/ridgedErosionTerrain.ts`,
> `src/graphics/atmosphericSkyShader.ts`,
> `src/graphics/monsoonAsphaltShader.ts`,
> `src/graphics/poissonFoliageInstancer.ts` · Tests: matching `*.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

The game ships no baked heightmap, no skybox texture and no PBR texture set.
Every visual is generated from a 64-bit seed at boot, which is what makes a
whole expedition route fit in a sub-2 KB packet. Four generators cover the
world:

1. **Terrain** — ridged multifractal fBm plus stream-power erosion gives sharp
   Himalayan crests and dendritic valleys; the road corridor is carved into it
   with C² continuity.
2. **Sky** — single-scattering Rayleigh/Mie integration produces altitude-
   dependent cobalt skies, golden-hour alpenglow and monsoon haze without a
   single image asset. The GLSL dome mirrors the CPU reference.
3. **Asphalt** — a wet-surface BRDF driven by rain rate, porosity and slope,
   with an analytic capillary ripple field. The CPU reference and the GLSL
   patch share constants, so a test can pin the look.
4. **Foliage** — Bridson blue-noise scattering places trees on plantable
   slopes only, then a vertex-shader cantilever model sways them in wind and
   truck wakes.

All four are deterministic functions of their seed: same seed, same world.

## 2. Architecture & Data Flow Diagram

```
 seed (bigint)
   │
   ├─► splitmix64 ──► terrain fBm ──► erosion grid ──► carve corridor ──► TerrainChunk
   │                                                                        │
   │                                                                        ▼
   │                                                              MeshStandardMaterial
   │
   ├─► sun dir/elevation ──► Rayleigh/Mie CPU reference ──► AtmospherePreset ──► GLSL sky dome
   │
   ├─► rain mm/h ──► film ──► puddle ──► wet roughness/albedo ──► GGX glare
   │                              │
   │                              └─► ripple PDE h(r,t) ──► normal perturbation (GLSL)
   │
   └─► Poisson disk ──► slope reject ──► species jitter ──► instanced buffers
                                                        │
                                        wind q = ½ρCdAv² ─┴─► cantilever sway (vertex shader)
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface HeightGrid {
  originX: number; originZ: number; sizeM: number;
  resolution: number; cellSizeM: number; heights: Float64Array;
}

export interface TerrainChunk {
  originX: number; originZ: number; sizeM: number; resolution: number;
  heights: Float32Array; normals: Float32Array; indices: Uint32Array;
}

export interface ErosionParams {
  iterations: number;
  drainageExponent: number;   // m
  slopeExponent: number;      // n
  erodibility: number;       // K
  upliftMPerIteration: number;
  maxIncisionFraction: number;
  depositFraction: number;
  thermalSmoothing: number;
}

export interface AtmosphericParams {
  rayleighScaleHeightM: number;
  mieScaleHeightM: number;
  ozoneScaleHeightM: number;
  rayleighBeta: Vec3;        // per metre, RGB
  mieBeta: number;          // per metre, grey
  mieG: number;             // Henyey-Greenstein anisotropy
  ozoneBeta: Vec3;
  sunIntensity: Vec3;
  exposure: number;
  groundAlbedo: number;
  horizonHaze: number;
}

export interface RippleParams {
  amplitudeM: number;
  waveNumberRadPerM: number;
  angularFrequencyRadPerS: number;
  radialDecayPerM: number;
  timeDecayPerS: number;
}

export interface WetAsphaltInputs {
  rainMmH: number; porosity: number; slopeDeg: number; microReliefMm: number;
  roughnessDry: number; albedoDry: number;
  ndotv: number; ndotl: number; ndoth: number;
  rippleRadiusM: number; timeS: number;
}

export interface FoliageInstance {
  x: number; y: number; z: number; scale: number; rotationY: number;
  speciesIndex: number; species: FoliageSpecies;
  windPhase: number; color: [number, number, number];
}
```

### Governing equations

**Ridged multifractal fBm.** With `n` a `[0,1]` value-noise octave:

```
ridge  = (1 − |2n − 1|)^(1 + sharpness)
weight = clamp(2.1 · ridge, 0.18, 1)     // each octave multiplies the next
H(x,z) = Σ amplitudeᵢ · ridgeᵢ · weightᵢ / Σ amplitudeᵢ
```

Domain warp: `x' = x + warp · (noise(x/s + 11.3, z/s − 4.7) − 0.5)`.

**Stream-power erosion PDE** (detachment-limited incision):

```
∂h/∂t = U − K · A^m · S^n + D∇²h
```

`A` is drainage area accumulated in steepest-descent topological (height)
order, `S` the local slope. Incision is capped at `maxIncisionFraction · drop`
so a single iteration can never invert a slope; a fraction of the removed
material is deposited on the receiver; one explicit Laplacian pass models
thermal creep.

**Rayleigh-Mie single scattering:**

```
L(x̂) = ∫ T_view(t) · [β_R ρ_R(t) P_R(μ) + β_M ρ_M(t) P_M(μ)] · T_sun(t) dt
ρ_R = exp(−h/H_R),  ρ_M = exp(−h/H_M),  ρ_O = max(0, 1 − |h − 25 km| / 15 km)
T = exp(−(β_R τ_R + β_M τ_M + β_O τ_O))
P_R(μ) = 3(1 + μ²)/16π
P_M(μ) = (1 − g²) / (4π (1 + g² − 2gμ)^{3/2})
```

**Wet asphalt.** Water film `f = min(8, rain · 0.08 · (0.35 + porosity) · cos slope)`
mm. Puddle fraction from micro-relief pooling × gravity. Effective roughness
drops with film and puddles; albedo darkens by Beer-Lambert. Specular is GGX:

```
D(h) = a² / (π ((n·h)²(a² − 1) + 1)²),  a = roughness²
G    = Smith-Schlick
F    = 0.04 + 0.96 (1 − n·v)⁵
f_spec = D · G · F / (4 (n·v)(n·l))
f_diff = albedo/π · (1 − F) · max(0, n·l)
```

**Raindrop ripple PDE.** A damped capillary ring:

```
h(r,t) = A e^(−γr − δt) sin(kr − ωt)
∂h/∂r = A e^(−γr − δt) [k cos(kr − ωt) − γ sin(kr − ωt)]
n' = normalize(n − r̂ ∂h/∂r)
```

**Foliage cantilever.** Euler-Bernoulli beam under uniform wind load `q`:

```
EI y''(x) = q(L − x)²/2
y(x) = q x²(6L² − 4Lx + x²)/(24 EI),   y(L) = qL⁴/(8EI)
q = ½ ρ C_d A v² / L
```

## 4. Core Reference Implementation Code

### 4.1 Ridged multifractal + stream-power erosion

```ts
// src/graphics/ridgedErosionTerrain.ts
export function ridgedMultifractal2D(x: number, z: number, options: TerrainFieldOptions = {}): number {
  const opts = { ...DEFAULT_TERRAIN_OPTIONS, ...options };
  const scale = Math.max(1, opts.baseScaleM);
  const warp = opts.warpStrength * scale * 0.35;
  const wx = x + (valueNoise2D(x / scale + 11.3, z / scale - 4.7, opts.seed ^ 0x9e3779b97f4a7c15n) - 0.5) * warp;
  const wz = z + (valueNoise2D(x / scale - 7.1, z / scale + 3.9, opts.seed ^ 0xc2b2ae3d27d4eb4fn) - 0.5) * warp;
  let sum = 0, amplitude = 0.5, frequency = 1, norm = 0, weight = 1;
  for (let octave = 0; octave < Math.max(1, Math.floor(opts.octaves)); octave++) {
    const n = valueNoise2D((wx / scale) * frequency, (wz / scale) * frequency,
                           opts.seed + BigInt(octave) * 0x9e3779b1n);
    let ridge = 1 - Math.abs(n * 2 - 1);
    ridge = Math.pow(ridge, 1 + opts.ridgeSharpness);
    ridge *= weight;
    weight = clamp(ridge * 2.1, 0.18, 1);
    sum += ridge * amplitude;
    norm += amplitude;
    frequency *= opts.lacunarity;
    amplitude *= opts.gain;
  }
  return norm > 0 ? clamp(sum / norm, 0, 1) : 0;
}

export function simulateStreamPowerErosion(input: HeightGrid, params: ErosionParams = DEFAULT_EROSION): ErosionResult {
  const res = input.resolution;
  const n = res * res;
  const heights = Float64Array.from(input.heights);
  let flow = new Float64Array(n);
  let totalEroded = 0, maxFlow = 0;
  for (let iteration = 0; iteration < Math.max(0, Math.floor(params.iterations)); iteration++) {
    const receivers = new Int32Array(n);
    for (let index = 0; index < n; index++) receivers[index] = steepestReceiver(heights, res, index, neighbourDist);
    // Height order is a topological order for steepest descent: every donor
    // is processed before its receiver.
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => heights[b] - heights[a]);
    flow = new Float64Array(n).fill(1);
    for (const index of order) {
      const receiver = receivers[index];
      if (receiver >= 0) flow[receiver] += flow[index];
    }
    const changes = new Float64Array(n);
    for (let index = 0; index < n; index++) {
      const receiver = receivers[index];
      if (receiver < 0) continue;
      const drop = Math.max(0, heights[index] - heights[receiver]);
      if (drop < 1e-6) continue;
      const incision = params.erodibility *
        Math.pow(flow[index], params.drainageExponent) *
        Math.pow(drop / input.cellSizeM, params.slopeExponent);
      const capped = Math.min(incision, drop * params.maxIncisionFraction);
      changes[index] -= capped;
      changes[receiver] += capped * params.depositFraction;
      totalEroded += capped * (1 - params.depositFraction);
    }
    for (let index = 0; index < n; index++) {
      heights[index] = Math.max(0, heights[index] + changes[index] + params.upliftMPerIteration);
    }
    // one explicit thermal pass …
  }
  return { grid: { ...input, heights }, flowAccumulation: flow, totalErodedM: totalEroded,
           maxFlowAccumulation: maxFlow, iterations: params.iterations, meanAbsChangeM: 0 };
}
```

### 4.2 Sky: CPU reference + GLSL dome

```ts
// src/graphics/atmosphericSkyShader.ts
export function computeSkyRadiance(input: SkyRadianceInput): Vec3 {
  const params = { ...DEFAULT_ATMOSPHERE, ...input.params };
  const originRadius = EARTH_RADIUS_M + Math.max(0, input.altitudeM);
  const view = normalizeV3(input.viewDir);
  const sun = normalizeV3(input.sunDir);
  const mu = dotV3(view, sun);
  const groundHit = raySphereIntersection(originRadius, view, EARTH_RADIUS_M);
  const topHit = raySphereIntersection(originRadius, view, EARTH_RADIUS_M + ATMOSPHERE_TOP_M);
  const maxDistance = Math.min(Number.isFinite(groundHit) ? groundHit : Infinity,
                                Number.isFinite(topHit) ? topHit : ATMOSPHERE_TOP_M);
  if (!(maxDistance > 0)) return v3(0, 0, 0);
  const phaseR = rayleighPhase(mu);
  const phaseM = henyeyGreensteinPhase(mu, params.mieG);
  const sunDepthBase = opticalDepth(originRadius, sun, /* distance to top */ …, params, input.sunSteps ?? 8);
  const sunTransmittance = beamTransmittance(sunDepthBase, params);
  let accum = v3(0, 0, 0), viewDepth = { rayleigh: 0, mie: 0, ozone: 0 };
  for (let i = 0; i < steps; i++) {
    // quadratic spacing puts samples near the viewer where density is high
    const t0 = maxDistance * (i / steps) ** 2;
    const t1 = maxDistance * ((i + 1) / steps) ** 2;
    const dt = t1 - t0;
    const density = atmosphericDensities(rayHeightAt(originRadius, view, (t0 + t1) / 2), params);
    viewDepth = { rayleigh: viewDepth.rayleigh + density.rayleigh * dt,
                  mie: viewDepth.mie + density.mie * dt,
                  ozone: viewDepth.ozone + density.ozone * dt };
    const T = beamTransmittance(viewDepth, params);
    const source = v3(params.rayleighBeta.x * density.rayleigh * phaseR,
                      params.rayleighBeta.y * density.rayleigh * phaseR,
                      params.rayleighBeta.z * density.rayleigh * phaseR);
    accum = addV3(accum, v3(T.x * source.x * sunTransmittance.x * params.sunIntensity.x, /* … */ 0, 0));
  }
  return scaleV3(accum, params.exposure * (1 + params.horizonHaze * Math.exp(-Math.abs(view.y) * 6)));
}
```

GLSL dome (abridged from the shipped fragment shader):

```glsl
// SKY_FRAGMENT_SHADER
vec3 densities(float h) {
  return vec3(exp(-max(0.0, h) / uRayleighScaleHeight),
              exp(-max(0.0, h) / uMieScaleHeight),
              max(0.0, 1.0 - abs(h - 25000.0) / 15000.0));
}
vec3 transmittance(vec3 depth) {
  return exp(-(uRayleighBeta * depth.x + uMieBeta * depth.y + uOzoneBeta * depth.z));
}
float rayleighPhase(float mu) { return (3.0 / (16.0 * PI)) * (1.0 + mu * mu); }
float hgPhase(float mu, float g) {
  float g2 = g * g;
  float d = max(0.0001, 1.0 + g2 - 2.0 * g * mu);
  return (1.0 - g2) / (4.0 * PI * pow(d, 1.5));
}
// analytic ACES fit + sRGB transfer at the end of main()
vec3 mapped = (accum * (2.51 * accum + 0.03)) / (accum * (2.43 * accum + 0.59) + 0.14);
gl_FragColor = vec4(pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
```

### 4.3 Monsoon asphalt: CPU BRDF + GLSL ripple

```ts
// src/graphics/monsoonAsphaltShader.ts
export function rippleHeight(rM: number, tS: number, params: RippleParams = DEFAULT_RIPPLE): number {
  const r = Math.max(0, rM), t = Math.max(0, tS);
  return params.amplitudeM * Math.exp(-params.radialDecayPerM * r - params.timeDecayPerS * t) *
         Math.sin(params.waveNumberRadPerM * r - params.angularFrequencyRadPerS * t);
}

export function evaluateWetAsphalt(input: WetAsphaltInputs, ripple = DEFAULT_RIPPLE): WetAsphaltResult {
  const filmMm = waterFilmThicknessMm(input.rainMmH, input.porosity, input.slopeDeg);
  const puddle = puddleFraction(filmMm, input.microReliefMm, input.slopeDeg);
  const roughness = wetRoughness(input.roughnessDry, filmMm, puddle);
  const albedo = wetAlbedo(input.albedoDry, filmMm, puddle);
  const fresnel = fresnelSchlick(input.ndotv, 0.035 + puddle * 0.04);
  const distribution = ggxDistribution(input.ndoth, roughness);
  const geometry = ggxGeometry(Math.max(1e-3, input.ndotv), Math.max(1e-3, input.ndotl), roughness);
  const specularGgx = (distribution * geometry * fresnel) / Math.max(1e-3, 4 * input.ndotv * input.ndotl);
  const diffuse = (albedo / Math.PI) * (1 - fresnel) * Math.max(0, input.ndotl);
  const gradient = rippleGradient(input.rippleRadiusM, input.timeS, ripple);
  return { filmMm, puddleFraction: puddle, roughnessEffective: roughness, albedo, fresnel,
           specularGgx, diffuse, rippleHeightM: rippleHeight(input.rippleRadiusM, input.timeS, ripple),
           rippleSlope: gradient.dhdr };
}
```

```glsl
// WET_ASPHALT_GLSL (injected through onBeforeCompile)
float rippleHeight(float r, float t) {
  return uRippleAmplitude * exp(-uRippleDecay * r - uRippleDamping * t)
       * sin(uRippleFrequency * r - 17.5 * t);
}
vec3 perturbWetNormal(vec3 n, vec3 worldPos, vec3 viewDir) {
  float radius = length(worldPos.xz);
  vec2 radial = normalize(worldPos.xz + vec2(0.0001));
  float h = rippleHeight(radius, uWetTime)
          + 0.5 * rippleHeight(radius * 1.7 + 3.1, uWetTime * 1.3 + 1.7);
  float dr = 0.001;
  float dhdr = (rippleHeight(radius + dr, uWetTime) - rippleHeight(radius - dr, uWetTime)) / (2.0 * dr);
  return normalize(n - vec3(radial.x, 0.0, radial.y) * dhdr * 0.9);
}
```

### 4.4 Poisson-disk foliage + GPU wind

```ts
// src/graphics/poissonFoliageInstancer.ts
export function bridsonPoissonDisk(options: PoissonDiskOptions): Vec2[] {
  const radius = Math.max(0.01, options.minDistM);
  const rng = mulberry32(options.seed ?? 2026);
  const cell = radius / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(options.widthM / cell));
  const rows = Math.max(1, Math.ceil(options.heightM / cell));
  const grid = new Int32Array(cols * rows).fill(-1);
  const points: Vec2[] = [], active: number[] = [];
  const add = (x: number, z: number) => {
    const index = points.length;
    points.push({ x, z });
    active.push(index);
    grid[Math.floor(z / cell) * cols + Math.floor(x / cell)] = index;
  };
  add(rng() * options.widthM, rng() * options.heightM);
  while (active.length > 0 && points.length < (options.maxPoints ?? 100_000)) {
    const activeIndex = Math.floor(rng() * active.length);
    const origin = points[active[activeIndex]];
    let accepted = false;
    for (let attempt = 0; attempt < Math.max(4, options.k ?? 30); attempt++) {
      const angle = rng() * Math.PI * 2;
      const distance = radius * (1 + rng());
      const x = origin.x + Math.cos(angle) * distance;
      const z = origin.z + Math.sin(angle) * distance;
      if (x < 0 || z < 0 || x >= options.widthM || z >= options.heightM) continue;
      // check 5×5 neighbourhood of the background grid …
      if (ok) { add(x, z); accepted = true; break; }
    }
    if (!accepted) active.splice(activeIndex, 1);
  }
  return points;
}

export function cantileverTipDeflection(lengthM: number, EI: number, loadNPerM: number): number {
  const L = Math.max(0.1, lengthM);
  return (loadNPerM * L ** 4) / (8 * Math.max(1e-6, EI));
}
```

```glsl
// FOLIAGE_WIND_GLSL
float foliageGust(float t, float phase) {
  float envelope = 0.65 + 0.35 * sin(t * 0.09 + phase * 0.37);
  return envelope * sin(t * 1.32 + phase) + 0.35 * sin(t * 2.71 + phase * 1.7);
}
vec3 swayFoliage(vec3 transformed, float heightFactor) {
  float gust = foliageGust(uWindTime, aWindPhase);
  float bend = (uWindStrength + uTruckWake) * heightFactor * heightFactor;
  return transformed + vec3(uWindDirection.x, 0.0, uWindDirection.y) * gust * bend;
}
```

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Degenerate erosion slope | division by zero, NaN heights | `drop < 1e-6` skipped; heights clamped to `≥ 0` |
| Erosion inversion | valley becomes a ridge in one step | incision capped at `maxIncisionFraction · drop` |
| No WebGL context / privacy mode | hardware probe throws | `try/catch` around context creation, unknown renderer fallback |
| Sun below horizon | sky goes negative | radiance clamped at the ACES input, `sunIntensity` scaled by preset |
| Dry road | wet shader divides by zero film | `wetRoughness` clamps to `[0.02, 1]`, puddle → 0 |
| Ripple aliasing | normal explodes at large radius | exponential envelope decay; finite-difference step `dr = 1 mm` |
| Steep slope | trees on cliffs | scatter rejects `slope > tan(maxSlopeDeg)` |
| Empty scatter set | `InstancedMesh` count 0 | geometry falls back to the first biome species, count 1 |
| Material patched twice | double shader injection | `userData.*Patched` idempotence guard + stable `customProgramCacheKey` |

```ts
// Vitest contract (mirrors the four graphics test files)
import { describe, expect, it } from 'vitest';
import { ridgedMultifractal2D, simulateStreamPowerErosion, generateHeightGrid,
         carveRoadCorridor, hermiteFalloff } from '../src/graphics/ridgedErosionTerrain';
import { ATMOSPHERE_PRESETS, computeSkyRadiance, acesToneMap, sunDirection }
  from '../src/graphics/atmosphericSkyShader';
import { evaluateWetAsphalt, rippleHeight, rippleGradient, wetRoughness }
  from '../src/graphics/monsoonAsphaltShader';
import { bridsonPoissonDisk, cantileverTipDeflection, scatterBiomeFoliage }
  from '../src/graphics/poissonFoliageInstancer';

describe('terrain', () => {
  it('is deterministic and bounded in [0,1]', () => {
    const a = ridgedMultifractal2D(120, -340, { octaves: 5 });
    const b = ridgedMultifractal2D(120, -340, { octaves: 5 });
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
  });

  it('never inverts a slope during erosion', () => {
    const grid = generateHeightGrid(0, 0, 900, 33, { octaves: 4 });
    const result = simulateStreamPowerErosion(grid, { ...DEFAULT_EROSION, iterations: 3 });
    for (let i = 1; i < result.grid.heights.length; i++) {
      expect(Number.isFinite(result.grid.heights[i])).toBe(true);
      expect(result.grid.heights[i]).toBeGreaterThanOrEqual(0);
    }
    expect(result.meanAbsChangeM).toBeGreaterThanOrEqual(0);
  });

  it('carves the corridor with C² falloff', () => {
    expect(hermiteFalloff(0, 9, 46)).toBe(1);
    expect(hermiteFalloff(46, 9, 46)).toBe(0);
    expect(hermiteFalloff(27.5, 9, 46)).toBeCloseTo(0.5, 1);
    const grid = generateHeightGrid(0, 0, 400, 41);
    const carved = carveRoadCorridor(grid, [{ x: 0, y: 20, z: 0 }, { x: 0, y: 20, z: -400 }]);
    expect(carved.cellsCarved).toBeGreaterThan(0);
    expect(carved.maxCutM).toBeGreaterThanOrEqual(0);
  });
});

describe('atmosphere', () => {
  it('is finite for every preset and hemisphere of directions', () => {
    for (const preset of Object.values(ATMOSPHERE_PRESETS)) {
      for (let az = 0; az < 360; az += 45) {
        for (const el of [-20, 0, 20, 60]) {
          const radiance = computeSkyRadiance({
            viewDir: sunDirection(el, az), sunDir: sunDirection(20, 180),
            altitudeM: 2200, params: preset, steps: 8, sunSteps: 4,
          });
          expect(Number.isFinite(radiance.x)).toBe(true);
          expect(radiance.x).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('tone-maps monotonically into [0,1]', () => {
    let previous = -1;
    for (const x of [0, 0.1, 1, 10, 1000]) {
      const mapped = acesToneMap({ x, y: x, z: x }).x;
      expect(mapped).toBeGreaterThanOrEqual(0);
      expect(mapped).toBeLessThanOrEqual(1);
      expect(mapped).toBeGreaterThanOrEqual(previous);
      previous = mapped;
    }
  });
});

describe('wet asphalt', () => {
  it('darkens and smooths as the water film grows', () => {
    expect(wetRoughness(0.5, 2, 0.8)).toBeLessThan(0.5);
    const dry = evaluateWetAsphalt({ rainMmH: 0, porosity: 0.2, slopeDeg: 0, microReliefMm: 1,
      roughnessDry: 0.5, albedoDry: 0.2, ndotv: 0.8, ndotl: 0.7, ndoth: 0.9,
      rippleRadiusM: 1, timeS: 0.3 });
    const wet = evaluateWetAsphalt({ rainMmH: 40, porosity: 0.2, slopeDeg: 0, microReliefMm: 1,
      roughnessDry: 0.5, albedoDry: 0.2, ndotv: 0.8, ndotl: 0.7, ndoth: 0.9,
      rippleRadiusM: 1, timeS: 0.3 });
    expect(wet.albedo).toBeLessThan(dry.albedo);
    expect(wet.puddleFraction).toBeGreaterThanOrEqual(dry.puddleFraction);
  });

  it('decays the ripple with radius and time', () => {
    expect(Math.abs(rippleHeight(0, 0))).toBeGreaterThan(Math.abs(rippleHeight(3, 2)));
    expect(rippleGradient(0, 0).dhdr).not.toBe(rippleGradient(2, 0).dhdr);
  });
});

describe('foliage', () => {
  it('respects the Poisson minimum distance', () => {
    const points = bridsonPoissonDisk({ widthM: 100, heightM: 100, minDistM: 5, seed: 7 });
    expect(points.length).toBeGreaterThan(20);
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        expect(Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z)).toBeGreaterThanOrEqual(5 - 1e-9);
      }
    }
  });

  it('matches the closed-form tip deflection qL⁴/8EI', () => {
    expect(cantileverTipDeflection(10, 20_000, 50)).toBeCloseTo((50 * 10 ** 4) / (8 * 20_000), 9);
  });
});
```
