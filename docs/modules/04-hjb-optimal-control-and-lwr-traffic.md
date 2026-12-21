# 04 · HJB Optimal Control & LWR Traffic

> Sources: `src/lib/math/hjbControl.ts`, `src/lib/math/lwrTraffic.ts` ·
> Tests: `hjbControl.test.ts`, `lwrTraffic.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

Two coupled questions drive the expedition:

1. **How fast should I take this mountain road?** Braking downhill heats the
   rotors; overheating fades the brakes exactly when you need them. Driving
   slowly saves the brakes but wastes time and battery. This is a finite-horizon
   optimal-control problem over distance, with state `(battery energy, brake-rotor
   temperature)` and control `speed`.
2. **What is traffic doing?** An Indian highway is a compressible fluid: a
   toll plaza is a bottleneck, a queue spills backwards as a shockwave, and
   drivers divert to the free alternate when the main road gets expensive. That
   is a mean-field game on top of the Lighthill-Whitham-Richards conservation
   law.

Both solvers run offline and deterministically, produce compact lookup tables,
and are consumed by the HUD as advisory speed, thermal envelope and route cost.

## 2. Architecture & Data Flow Diagram

```
 grade profile (%)                   upstream demand, toll lanes, toll ₹
        │                                          │
        ▼                                          ▼
┌──────────────────────────┐            ┌────────────────────────────┐
│ HJB backward DP          │            │ LWR Godunov stepper        │
│ V(s,E,T) on (K × nE × nT) │            │ q(ρ) = vmax ρ(1 − ρ/ρjam)  │
│ CFL probe → substeps     │            │ demand/supply flux         │
│ Bellman backup           │            │ FASTag M/D/1 queue         │
└────────────┬─────────────┘            └──────────────┬─────────────┘
             │ policy u*(E,T,s)                       │ ρ(x,t)
             ▼                                        ▼
┌──────────────────────────┐            ┌────────────────────────────┐
│ speed ribbon + thermal   │            │ logit diversion fixed point│
│ envelope + forward rollout│           │ θ main vs alternate        │
└────────────┬─────────────┘            └──────────────┬─────────────┘
             └───────────────┬────────────────────────┘
                             ▼
                 Expedition HUD advisory + route cost
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface HjbVehicleModel {
  massKg: number; gravity: number; rollingResistance: number;
  airDensityKgM3: number; dragAreaCd: number;
  batteryJoules: number; driveEfficiency: number; regenEfficiency: number;
  regenPowerLimitW: number;
  rotorMassKg: number; rotorCpJPerKgK: number; coolingWPerK: number; brakeHeatShare: number;
}

export interface HjbState { energyFraction: number; brakeTempC: number }

export interface HjbControlPolicy {
  grid: HjbControlGrid;
  controlTable: Uint8Array;   // speed index per (step, brake level, energy level)
  valueTable: Float32Array;   // V per (step, brake level, energy level)
  speedRibbonKmh: Array<[number, number]>;
  brakeThermalEnvelopeC: Array<[number, number]>;
  speedTraceKmh: number[]; energyTrace: number[]; brakeTempTrace: number[];
  valueAtStart: number; rolloutCost: number;
  finalEnergy: number; finalBrakeTempC: number;
  minEnergy: number; maxBrakeTempC: number;
  cfl: { maxStateJump: number; maxSubsteps: number; totalSubsteps: number; stable: boolean };
}

export interface LwrParams {
  freeFlowKmh: number; jamDensityVehKm: number;
  cellLengthM: number; diffusionM2PerS?: number;
}

export interface MeanFieldTollResult {
  rho: Float64Array;
  thetaMain: number;
  queueVehicles: number; queueDelayS: number;
  mainTravelMin: number; altTravelMin: number;
  mainCostInr: number; altCostInr: number;
  residual: number; iterations: number;
  shockwaveFrontCell: number; meanSpeedKmh: number; capacityVph: number;
}
```

### Governing equations

**HJB backward equation** over distance `s`:

```
−∂V/∂s = min_u { L(s, E, T, u) + ∇Vᵀ f(s, E, T, u) }
```

**Battery / brake dynamics** over `ds` at speed `v` and grade `θ = atan(grade%)`:

```
F   = m g C_rr cosθ + m g sinθ + ½ ρ C_d A v²
W   = F · ds
E⁺  = E − W/(η_drive · B)                      if W ≥ 0
E⁺  = E + min(−W η_regen, P_regen Δt)/B        if W < 0
T⁺  = T + [(brakePower − cooling) Δt] / (m_rotor c_p)
cooling = k (T − T_ambient),   brakePower = max(0, −F v) · heatShare
```

**Stage and terminal cost:**

```
L = w_t Δt/60 + w_e max(0, E − E⁺)·100 + w_b max(0, T⁺ − 360)²/14000 + w_v (v/100)²·0.05
Φ = 0.7 max(0, 0.22 − E)²·40 + 0.004 max(0, T − 420)²
```

**CFL guard.** For normalised state jump `J = max(|ΔE|/dE, |ΔT|/dT)`, the road
step is subdivided `⌈J / cflMax⌉` times so a characteristic cannot skip a cell.

**LWR conservation law** with Greenshields flux:

```
∂ρ/∂t + ∂q(ρ)/∂x = 0,     q(ρ) = v_max ρ (1 − ρ/ρ_jam)
q'(ρ) = v_max (1 − 2ρ/ρ_jam)
```

**Godunov flux via demand/supply:**

```
D(ρ) = q(ρ) if ρ ≤ ρ_c else q(ρ_c)
S(ρ) = q(ρ_c) if ρ ≤ ρ_c else q(ρ)
F(ρL, ρR) = min(D(ρL), S(ρR))
```

**CFL time step:** `Δt ≤ 0.9 · Δx / max|q'|` (and the diffusion limit).

**Toll queue (M/D/1-like):** `delay = queue / service · 3600` s. Spillback
throttles downstream capacity once `queue > max(4, service/220)`.

**Logit diversion fixed point:**

```
mainCost = (travelMin/60)·valueOfTime + km·fuel + toll
altCost  = (altMin/60)·valueOfTime + altKm·fuel
θ_main   = odds/(1 + odds),  odds = exp((altCost − mainCost)/temperature)
```

## 4. Core Reference Implementation Code

### 4.1 State transition (battery + brake thermal)

```ts
// src/lib/math/hjbControl.ts
export function stepHjbTransition(
  state: HjbState, speedKmh: number, gradePct: number, dsM: number,
  ambientTempC = 22, vehicle: HjbVehicleModel = DEFAULT_HJB_VEHICLE
): HjbTransition {
  const v = Math.max(2, speedKmh) / 3.6;
  const ds = Math.max(0.5, dsM);
  const dtS = ds / v;
  const theta = Math.atan(gradePct / 100);
  const rolling = vehicle.massKg * vehicle.gravity * vehicle.rollingResistance * Math.cos(theta);
  const gravity = vehicle.massKg * vehicle.gravity * Math.sin(theta);
  const drag = 0.5 * vehicle.airDensityKgM3 * vehicle.dragAreaCd * v * v;
  const tractiveForceN = rolling + gravity + drag;
  const workJ = tractiveForceN * ds;

  let energyFraction = state.energyFraction;
  let energySpent = 0;
  if (workJ >= 0) {
    energySpent = workJ / (vehicle.driveEfficiency * vehicle.batteryJoules);
    energyFraction -= energySpent;
  } else {
    const regenJ = Math.min(-workJ * vehicle.regenEfficiency, vehicle.regenPowerLimitW * dtS);
    energyFraction += regenJ / vehicle.batteryJoules;
    energySpent = -regenJ / vehicle.batteryJoules;
  }

  const excessPowerW = Math.max(0, -tractiveForceN * v);
  const brakePowerW = excessPowerW * vehicle.brakeHeatShare;
  const coolingPowerW = vehicle.coolingWPerK * Math.max(0, state.brakeTempC - ambientTempC);
  const deltaTempC =
    ((brakePowerW - coolingPowerW) * dtS) / (vehicle.rotorMassKg * vehicle.rotorCpJPerKgK);

  return {
    next: { energyFraction: clamp(energyFraction, 0, 1),
            brakeTempC: clamp(state.brakeTempC + deltaTempC, ambientTempC, 800) },
    dtS, tractiveForceN, brakePowerW, coolingPowerW, energySpent,
  };
}
```

### 4.2 Backward DP with CFL subdivision and forward rollout

```ts
export function solveHjbControl(options: HjbControlOptions): HjbControlPolicy {
  const grades = options.gradeProfilePct.filter(Number.isFinite);
  const speeds = [...(options.speedChoicesKmh ?? [38, 52, 66, 80, 94])]
    .filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const nE = Math.max(4, Math.floor(options.energyLevels ?? 12));
  const nT = Math.max(4, Math.floor(options.brakeTempLevels ?? 10));
  const maxT = Math.max(120, options.maxBrakeTempC ?? 680);
  const ds = Math.max(5, options.distanceStepM ?? 50);
  const cellCount = nE * nT;
  // …terminal cost initialises nextValues…

  for (let k = grades.length - 1; k >= 0; k--) {
    const grade = grades[k];
    // CFL probe over a coarse state × full control grid.
    let worstJump = 0;
    for (let i = 0; i < nE; i += Math.max(1, Math.floor(nE / 4))) {
      for (let j = 0; j < nT; j += Math.max(1, Math.floor(nT / 4))) {
        for (const v of speeds) {
          const tr = stepHjbTransition({ energyFraction: energyOf(i), brakeTempC: tempOf(j) },
                                       v, grade, ds, ambient, vehicle);
          worstJump = Math.max(worstJump,
            Math.abs(tr.next.energyFraction - energyOf(i)) / dE,
            Math.abs(tr.next.brakeTempC - tempOf(j)) / dT);
        }
      }
    }
    const substeps = Math.max(1, Math.ceil(worstJump / cflMax));
    const dsSub = ds / substeps;

    const current = new Float64Array(cellCount);
    for (let i = 0; i < nE; i++) {
      for (let j = 0; j < nT; j++) {
        let bestCost = Infinity, bestSpeed = 0;
        for (let vi = 0; vi < speeds.length; vi++) {
          let state: HjbState = { energyFraction: energyOf(i), brakeTempC: tempOf(j) };
          let cost = 0;
          for (let sub = 0; sub < substeps; sub++) {
            const tr = stepHjbTransition(state, speeds[vi], grade, dsSub, ambient, vehicle);
            cost += stageCost(state, tr, speeds[vi], weights);
            state = tr.next;
          }
          cost += sampleValue(gridNext, state.energyFraction, state.brakeTempC);
          if (cost < bestCost) { bestCost = cost; bestSpeed = vi; }
        }
        current[j * nE + i] = bestCost;
        controlTable[(k * nT + j) * nE + i] = bestSpeed;
      }
    }
    nextValues = current;
  }
  // Forward rollout: follow u* from the start state, record speed/energy/brake traces.
}
```

### 4.3 LWR: Godunov flux, CFL, open boundaries

```ts
// src/lib/math/lwrTraffic.ts
export function lwrFlux(densityVehKm: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const rho = clamp(densityVehKm, 0, jam);
  return p.freeFlowKmh * rho * (1 - rho / jam);
}

export function lwrWaveSpeed(densityVehKm: number, p: LwrParams): number {
  return p.freeFlowKmh * (1 - (2 * clamp(densityVehKm, 0, p.jamDensityVehKm)) / p.jamDensityVehKm);
}

export function lwrDemand(densityVehKm: number, p: LwrParams): number {
  const rho = clamp(densityVehKm, 0, p.jamDensityVehKm);
  return rho <= p.jamDensityVehKm / 2 ? lwrFlux(rho, p) : lwrCapacityVph(p);
}

export function lwrSupply(densityVehKm: number, p: LwrParams): number {
  const rho = clamp(densityVehKm, 0, p.jamDensityVehKm);
  return rho <= p.jamDensityVehKm / 2 ? lwrCapacityVph(p) : lwrFlux(rho, p);
}

export function godunovFlux(rhoL: number, rhoR: number, p: LwrParams): number {
  return Math.min(lwrDemand(rhoL, p), lwrSupply(rhoR, p));
}

export function lwrStableDtS(rho: ArrayLike<number>, p: LwrParams, dtCapS = 5): number {
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  let maxSpeed = p.freeFlowKmh;
  for (let i = 0; i < rho.length; i++) maxSpeed = Math.max(maxSpeed, Math.abs(lwrWaveSpeed(rho[i], p)));
  const advective = (dxKm / maxSpeed) * 3600;
  const diffusive = (p.diffusionM2PerS ?? 0) > 0
    ? (p.cellLengthM * p.cellLengthM) / (2 * (p.diffusionM2PerS ?? 0)) : Infinity;
  return Math.max(1e-3, Math.min(dtCapS, advective * 0.9, diffusive * 0.9));
}

export function stepLwrOpen(rho: ArrayLike<number>, dtS: number, p: LwrParams, boundary: OpenBoundary): Float64Array {
  const n = rho.length;
  const next = new Float64Array(n);
  if (n === 0) return next;
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  const flux = new Float64Array(n + 1);
  flux[0] = Math.min(Math.max(0, boundary.upstreamDemandVph), lwrSupply(rho[0], p));
  for (let i = 1; i < n; i++) flux[i] = godunovFlux(rho[i - 1], rho[i], p);
  flux[n] = Math.min(lwrDemand(rho[n - 1], p), Math.max(0, boundary.downstreamCapacityVph));
  for (let i = 0; i < n; i++) {
    next[i] = clamp(rho[i] - ((flux[i + 1] - flux[i]) / 3600) * (dtS / dxKm), 0, p.jamDensityVehKm);
  }
  return next;
}
```

### 4.3 Mean-field toll game

```ts
export function solveMeanFieldTollGame(params = DEFAULT_MEAN_FIELD_TOLL): MeanFieldTollResult {
  const p: LwrParams = { freeFlowKmh: params.freeFlowKmh, jamDensityVehKm: params.jamDensityVehKm,
                         cellLengthM: params.cellLengthM };
  const serviceVph = Math.max(60, params.tollLanes * params.servicePerLaneVph);
  let rho = new Float64Array(params.cells).fill(params.jamDensityVehKm * 0.12);
  let thetaMain = 0.72, queue = 0, residual = Infinity;
  for (let iter = 0; iter < params.iterations; iter++) {
    const inflow = params.upstreamDemandVph * thetaMain;
    const arrivalAtToll = Math.min(inflow, lwrCapacityVph(p));
    const queueTarget = Math.max(0, (arrivalAtToll - serviceVph) * (params.simSeconds / 3600));
    queue = Math.max(0, queue * 0.35 + queueTarget * 0.65);           // damped fixed point
    const spillback = queue > Math.max(4, serviceVph / 220);
    const downstreamCapacity = spillback ? serviceVph * 0.35 : serviceVph;
    const dt = lwrStableDtS(rho, p, 4);
    for (let step = 0, steps = Math.max(1, Math.floor(params.simSeconds / dt)); step < steps; step++) {
      rho = stepLwrOpen(rho, dt, p, { upstreamDemandVph: inflow, downstreamCapacityVph: downstreamCapacity });
    }
    // travel time from local wave speed, plus toll queue; then logit best response
    const odds = Math.exp((altCost - mainCost) / Math.max(0.5, params.logitTemperature));
    const previous = thetaMain;
    thetaMain = clamp(odds / (1 + odds), 0.02, 0.98);
    residual = Math.abs(thetaMain - previous);
    if (residual < 1e-3) break;
  }
  // …mean speed, shockwave front scan, final costs…
}
```

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Stiff grade / high speed | DP characteristics skip a state cell → oscillation | CFL probe subdivides the road step before the Bellman backup |
| Empty grade profile | `K = 0` indexing | explicit `empty` policy with zero-length tables |
| Battery over/underflow | negative SoC or > 100 % | `energyFraction` clamped `[0,1]` in every transition |
| Brake runaway | rotor > 800 °C | temperature clamped `[ambient, 800]`; fade risk saturates at 1 |
| Non-finite frame input | NaN propagation | speed/grade filters drop non-finite entries |
| CFL violation in LWR | density negative or > jam | supply-limited Godunov flux + `clamp(ρ, 0, ρjam)` after each step |
| Queue at the toll | capacity never recovers | spillback throttles downstream capacity to 35 % until the queue drains |
| Logit divergence | `thetaMain` oscillates | queue and diversion are damped fixed-point iterates |
| No congestion | front scan returns downstream end | front defaults to `n − 1` |
| Dense packet | > 500 B state vector | 8-bit quantised density + base64 (256 cells → 344 chars) |

```ts
// Vitest contract (mirrors hjbControl.test.ts + lwrTraffic.test.ts)
import { describe, expect, it } from 'vitest';
import { brakeFadeRisk, rolloutFixedSpeed, solveHjbControl, stepHjbTransition }
  from '../src/lib/math/hjbControl';
import { encodeDensityVector, decodeDensityVector, godunovFlux, lwrCapacityVph,
         lwrStableDtS, solveMeanFieldTollGame, stepLwrPeriodic, DEFAULT_LWR_PARAMS }
  from '../src/lib/math/lwrTraffic';

describe('HJB control', () => {
  it('drains the battery uphill and heats the brakes downhill', () => {
    const up = stepHjbTransition({ energyFraction: 0.8, brakeTempC: 30 }, 60, 6, 50);
    expect(up.next.energyFraction).toBeLessThan(0.8);
    const down = stepHjbTransition({ energyFraction: 0.8, brakeTempC: 30 }, 60, -6, 50);
    expect(down.brakePowerW).toBeGreaterThan(0);
    expect(down.next.brakeTempC).toBeGreaterThan(30);
  });

  it('stays inside the state box and respects the CFL guard', () => {
    const policy = solveHjbControl({ gradeProfilePct: [4, 3, -7, -8, 2, 0, -5],
                                     speedChoicesKmh: [38, 52, 66, 80, 94] });
    expect(policy.speedTraceKmh.length).toBe(7);
    expect(policy.minEnergy).toBeGreaterThanOrEqual(0);
    expect(policy.maxBrakeTempC).toBeLessThanOrEqual(680);
    expect(policy.cfl.stable).toBe(true);
    expect(policy.speedRibbonKmh.every(([lo, hi]) => lo <= hi)).toBe(true);
  });

  it('beats or matches a fixed-speed rollout', () => {
    const options = { gradeProfilePct: [5, 4, -6, -7, 3, 2, -4, -5] };
    const optimal = solveHjbControl(options).rolloutCost;
    const fixed = rolloutFixedSpeed(options, 66).cost;
    expect(optimal).toBeLessThanOrEqual(fixed + 0.05);
  });

  it('reports fade risk only above the thermal margin', () => {
    expect(brakeFadeRisk(120)).toBe(0);
    expect(brakeFadeRisk(680)).toBe(1);
    expect(brakeFadeRisk(420)).toBeGreaterThan(0);
    expect(brakeFadeRisk(420)).toBeLessThan(1);
  });
});

describe('LWR traffic', () => {
  it('conserves mass on a periodic ring', () => {
    const rho = Float64Array.from({ length: 64 }, (_, i) => 20 + 40 * Math.sin(i / 6));
    const before = rho.reduce((a, b) => a + b, 0);
    const dt = lwrStableDtS(rho, DEFAULT_LWR_PARAMS, 1);
    const next = stepLwrPeriodic(rho, dt, DEFAULT_LWR_PARAMS);
    const after = next.reduce((a, b) => a + b, 0);
    expect(Math.abs(after - before) / before).toBeLessThan(1e-9);
    expect(next.every((r) => r >= 0 && r <= DEFAULT_LWR_PARAMS.jamDensityVehKm)).toBe(true);
  });

  it('has a capacity-limited Godunov flux', () => {
    const cap = lwrCapacityVph(DEFAULT_LWR_PARAMS);
    expect(godunovFlux(DEFAULT_LWR_PARAMS.jamDensityVehKm, 0, DEFAULT_LWR_PARAMS)).toBe(0);
    expect(godunovFlux(DEFAULT_LWR_PARAMS.jamDensityVehKm / 2, DEFAULT_LWR_PARAMS.jamDensityVehKm / 2,
                       DEFAULT_LWR_PARAMS)).toBeCloseTo(cap, 6);
  });

  it('converges the toll diversion fixed point', () => {
    const result = solveMeanFieldTollGame();
    expect(result.thetaMain).toBeGreaterThan(0.02);
    expect(result.thetaMain).toBeLessThan(0.98);
    expect(result.residual).toBeLessThanOrEqual(1e-3);
    expect(result.rho.length).toBe(140);
    expect(result.capacityVph).toBeGreaterThan(0);
  });

  it('round-trips the 8-bit density packet under 500 B', () => {
    const rho = Float64Array.from({ length: 256 }, (_, i) => (i % 165));
    const encoded = encodeDensityVector(rho, 165);
    expect(encoded.length).toBeLessThan(500);
    const decoded = decodeDensityVector(encoded, 165);
    for (let i = 0; i < rho.length; i++) expect(decoded[i]).toBeCloseTo(rho[i], 0);
  });
});
```
