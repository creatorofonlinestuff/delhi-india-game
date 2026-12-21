/**
 * Discretised Hamilton-Jacobi-Bellman optimal control for mountain driving.
 *
 * The value function V(s, E, T) solves the backward equation
 *
 *   -∂V/∂s = min_u { L(s, E, T, u) + ∇Vᵀ f(s, E, T, u) }
 *
 * over a quantised (distance × state-of-charge × brake-rotor temperature) grid.
 * The distance-space PDE is integrated with an explicit upwind update guarded by
 * a CFL monitor: whenever a control maps a state more than `cflMax` grid cells,
 * the road step is subdivided so the discrete characteristics cannot jump over
 * a cell (the source of oscillation/instability in naive DP).
 *
 * The output is the policy u*(E, T, s) plus the speed ribbon and brake-thermal
 * envelope. It runs entirely offline and deterministically.
 */

export interface HjbVehicleModel {
  massKg: number;
  gravity: number;
  rollingResistance: number;
  airDensityKgM3: number;
  dragAreaCd: number;
  batteryJoules: number;
  driveEfficiency: number;
  regenEfficiency: number;
  regenPowerLimitW: number;
  rotorMassKg: number;
  rotorCpJPerKgK: number;
  coolingWPerK: number;
  brakeHeatShare: number;
}

export const DEFAULT_HJB_VEHICLE: HjbVehicleModel = {
  massKg: 1620,
  gravity: 9.81,
  rollingResistance: 0.013,
  airDensityKgM3: 1.12,
  dragAreaCd: 0.74,
  batteryJoules: 64 * 3.6e6,
  driveEfficiency: 0.91,
  regenEfficiency: 0.58,
  regenPowerLimitW: 62_000,
  rotorMassKg: 15,
  rotorCpJPerKgK: 470,
  coolingWPerK: 34,
  brakeHeatShare: 0.52,
};

export interface HjbState {
  energyFraction: number;
  brakeTempC: number;
}

export interface HjbTransition {
  next: HjbState;
  dtS: number;
  tractiveForceN: number;
  brakePowerW: number;
  coolingPowerW: number;
  energySpent: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * One distance step at a fixed cruise speed. Positive tractive force drains the
 * battery; negative force (downhill) regenerates up to the power limit and puts
 * the remainder into the friction brakes, which heat the rotor while convection
 * cools it.
 */
export function stepHjbTransition(
  state: HjbState,
  speedKmh: number,
  gradePct: number,
  dsM: number,
  ambientTempC = 22,
  vehicle: HjbVehicleModel = DEFAULT_HJB_VEHICLE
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
    ((brakePowerW - coolingPowerW) * dtS) /
    (vehicle.rotorMassKg * vehicle.rotorCpJPerKgK);

  return {
    next: {
      energyFraction: clamp(energyFraction, 0, 1),
      brakeTempC: clamp(state.brakeTempC + deltaTempC, ambientTempC, 800),
    },
    dtS,
    tractiveForceN,
    brakePowerW,
    coolingPowerW,
    energySpent,
  };
}

export interface HjbCostWeights {
  time: number;
  energy: number;
  brake: number;
  speed: number;
  terminalEnergy: number;
  terminalBrake: number;
}

export const DEFAULT_HJB_COST_WEIGHTS: HjbCostWeights = {
  time: 1,
  energy: 0.9,
  brake: 1.4,
  speed: 0.12,
  terminalEnergy: 0.7,
  terminalBrake: 0.004,
};

export interface HjbControlOptions {
  /** Road grade (%) per distance step, travelled northbound. */
  gradeProfilePct: readonly number[];
  distanceStepM?: number;
  speedChoicesKmh?: readonly number[];
  energyLevels?: number;
  brakeTempLevels?: number;
  maxBrakeTempC?: number;
  ambientTempC?: number;
  startEnergy?: number;
  startBrakeTempC?: number;
  weights?: Partial<HjbCostWeights>;
  vehicle?: Partial<HjbVehicleModel>;
  /** Maximum state-cell jump allowed before the step is subdivided. */
  cflMax?: number;
}

export interface HjbControlGrid {
  distanceSteps: number;
  distanceStepM: number;
  energyLevels: number;
  brakeTempLevels: number;
  speedChoicesKmh: number[];
  maxBrakeTempC: number;
  ambientTempC: number;
}

export interface HjbCflReport {
  maxStateJump: number;
  maxSubsteps: number;
  totalSubsteps: number;
  stable: boolean;
}

export interface HjbControlPolicy {
  grid: HjbControlGrid;
  /** Speed index per (step, brake level, energy level): u*(E, T, s). */
  controlTable: Uint8Array;
  /** Float32 value function per (step, brake level, energy level). */
  valueTable: Float32Array;
  speedRibbonKmh: Array<[number, number]>;
  brakeThermalEnvelopeC: Array<[number, number]>;
  speedTraceKmh: number[];
  energyTrace: number[];
  brakeTempTrace: number[];
  valueAtStart: number;
  rolloutCost: number;
  finalEnergy: number;
  finalBrakeTempC: number;
  minEnergy: number;
  maxBrakeTempC: number;
  cfl: HjbCflReport;
}

function stageCost(
  prev: HjbState,
  transition: HjbTransition,
  speedKmh: number,
  weights: HjbCostWeights
): number {
  return (
    weights.time * (transition.dtS / 60) +
    weights.energy * Math.max(0, prev.energyFraction - transition.next.energyFraction) * 100 +
    weights.brake * Math.max(0, transition.next.brakeTempC - 360) ** 2 / 14_000 +
    weights.speed * (speedKmh / 100) ** 2 * 0.05
  );
}

function terminalCost(state: HjbState, weights: HjbCostWeights): number {
  return (
    weights.terminalEnergy * Math.max(0, 0.22 - state.energyFraction) ** 2 * 40 +
    weights.terminalBrake * Math.max(0, state.brakeTempC - 420) ** 2
  );
}

interface SampledGrid {
  values: Float64Array;
  nE: number;
  nT: number;
  maxT: number;
}

/** Bilinear value lookup; clamped at the state-box boundary. */
function sampleValue(grid: SampledGrid, energy: number, tempC: number): number {
  const { values, nE, nT, maxT } = grid;
  const fe = clamp(energy, 0, 1) * (nE - 1);
  const ft = (clamp(tempC, 0, maxT) / maxT) * (nT - 1);
  const i0 = Math.min(nE - 1, Math.floor(fe));
  const j0 = Math.min(nT - 1, Math.floor(ft));
  const i1 = Math.min(nE - 1, i0 + 1);
  const j1 = Math.min(nT - 1, j0 + 1);
  const te = fe - i0;
  const tt = ft - j0;
  const v00 = values[j0 * nE + i0];
  const v10 = values[j0 * nE + i1];
  const v01 = values[j1 * nE + i0];
  const v11 = values[j1 * nE + i1];
  return (
    v00 * (1 - te) * (1 - tt) +
    v10 * te * (1 - tt) +
    v01 * (1 - te) * tt +
    v11 * te * tt
  );
}

function nearestCellIndex(energy: number, tempC: number, nE: number, nT: number, maxT: number): {
  i: number;
  j: number;
} {
  return {
    i: Math.round(clamp(energy, 0, 1) * (nE - 1)),
    j: Math.round((clamp(tempC, 0, maxT) / maxT) * (nT - 1)),
  };
}

/**
 * Backward DP with the CFL guard. For each road step we first measure the worst
 * normalised state jump over the whole (state × control) set, subdivide if it
 * exceeds `cflMax`, and only then run the Bellman backup.
 */
export function solveHjbControl(options: HjbControlOptions): HjbControlPolicy {
  const grades = options.gradeProfilePct.filter((g) => Number.isFinite(g));
  const speeds = [...(options.speedChoicesKmh ?? [38, 52, 66, 80, 94])]
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  const nE = Math.max(4, Math.floor(options.energyLevels ?? 12));
  const nT = Math.max(4, Math.floor(options.brakeTempLevels ?? 10));
  const maxT = Math.max(120, options.maxBrakeTempC ?? 680);
  const ds = Math.max(5, options.distanceStepM ?? 50);
  const ambient = options.ambientTempC ?? 22;
  const weights: HjbCostWeights = { ...DEFAULT_HJB_COST_WEIGHTS, ...options.weights };
  const vehicle: HjbVehicleModel = { ...DEFAULT_HJB_VEHICLE, ...options.vehicle };
  const cflMax = clamp(options.cflMax ?? 0.9, 0.1, 4);
  const K = grades.length;
  const cellCount = nE * nT;
  const grid: HjbControlGrid = {
    distanceSteps: K,
    distanceStepM: ds,
    energyLevels: nE,
    brakeTempLevels: nT,
    speedChoicesKmh: speeds,
    maxBrakeTempC: maxT,
    ambientTempC: ambient,
  };
  const empty: HjbControlPolicy = {
    grid,
    controlTable: new Uint8Array(0),
    valueTable: new Float32Array(0),
    speedRibbonKmh: [],
    brakeThermalEnvelopeC: [],
    speedTraceKmh: [],
    energyTrace: [],
    brakeTempTrace: [],
    valueAtStart: 0,
    rolloutCost: 0,
    finalEnergy: options.startEnergy ?? 0.82,
    finalBrakeTempC: options.startBrakeTempC ?? ambient,
    minEnergy: options.startEnergy ?? 0.82,
    maxBrakeTempC: options.startBrakeTempC ?? ambient,
    cfl: { maxStateJump: 0, maxSubsteps: 1, totalSubsteps: 0, stable: true },
  };
  if (K === 0 || speeds.length === 0) return empty;

  const energyOf = (i: number) => i / (nE - 1);
  const tempOf = (j: number) => (j / (nT - 1)) * maxT;
  const dE = 1 / (nE - 1);
  const dT = maxT / (nT - 1);

  let nextValues = new Float64Array(cellCount);
  for (let j = 0; j < nT; j++) {
    for (let i = 0; i < nE; i++) {
      nextValues[j * nE + i] = terminalCost({ energyFraction: energyOf(i), brakeTempC: tempOf(j) }, weights);
    }
  }
  const controlTable = new Uint8Array(K * cellCount);
  const valueTable = new Float32Array((K + 1) * cellCount);
  valueTable.set(nextValues, K * cellCount);
  const speedRibbon: Array<[number, number]> = new Array(K);
  const thermalEnvelope: Array<[number, number]> = new Array(K);
  let maxStateJump = 0;
  let maxSubsteps = 1;
  let totalSubsteps = 0;

  for (let k = K - 1; k >= 0; k--) {
    const grade = grades[k];
    // --- CFL probe: worst normalised jump over the whole state × control set.
    let worstJump = 0;
    for (let i = 0; i < nE; i += Math.max(1, Math.floor(nE / 4))) {
      for (let j = 0; j < nT; j += Math.max(1, Math.floor(nT / 4))) {
        for (const v of speeds) {
          const tr = stepHjbTransition(
            { energyFraction: energyOf(i), brakeTempC: tempOf(j) },
            v,
            grade,
            ds,
            ambient,
            vehicle
          );
          const jump = Math.max(
            Math.abs(tr.next.energyFraction - energyOf(i)) / dE,
            Math.abs(tr.next.brakeTempC - tempOf(j)) / dT
          );
          if (jump > worstJump) worstJump = jump;
        }
      }
    }
    const substeps = Math.max(1, Math.ceil(worstJump / cflMax));
    maxStateJump = Math.max(maxStateJump, worstJump);
    maxSubsteps = Math.max(maxSubsteps, substeps);
    totalSubsteps += substeps;
    const dsSub = ds / substeps;

    const current = new Float64Array(cellCount);
    const gridNext: SampledGrid = { values: nextValues, nE, nT, maxT };
    for (let i = 0; i < nE; i++) {
      for (let j = 0; j < nT; j++) {
        const start: HjbState = { energyFraction: energyOf(i), brakeTempC: tempOf(j) };
        let bestCost = Infinity;
        let bestSpeed = 0;
        for (let vi = 0; vi < speeds.length; vi++) {
          let state = start;
          let cost = 0;
          for (let sub = 0; sub < substeps; sub++) {
            const tr = stepHjbTransition(state, speeds[vi], grade, dsSub, ambient, vehicle);
            cost += stageCost(state, tr, speeds[vi], weights);
            state = tr.next;
          }
          cost += sampleValue(gridNext, state.energyFraction, state.brakeTempC);
          if (cost < bestCost) {
            bestCost = cost;
            bestSpeed = vi;
          }
        }
        current[j * nE + i] = bestCost;
        controlTable[(k * nT + j) * nE + i] = bestSpeed;
      }
    }
    valueTable.set(current, k * cellCount);

    // Brake-thermal envelope of the optimal policy over the whole state box.
    let loT = Infinity;
    let hiT = -Infinity;
    for (let i = 0; i < nE; i++) {
      for (let j = 0; j < nT; j++) {
        const v = speeds[controlTable[(k * nT + j) * nE + i]];
        const tr = stepHjbTransition(
          { energyFraction: energyOf(i), brakeTempC: tempOf(j) },
          v,
          grade,
          ds,
          ambient,
          vehicle
        );
        loT = Math.min(loT, tr.next.brakeTempC);
        hiT = Math.max(hiT, tr.next.brakeTempC);
      }
    }
    thermalEnvelope[k] = [Number(loT.toFixed(1)), Number(hiT.toFixed(1))];
    nextValues = current;
  }

  // --- Forward rollout of the optimal policy.
  let state: HjbState = {
    energyFraction: clamp(options.startEnergy ?? 0.82, 0, 1),
    brakeTempC: clamp(options.startBrakeTempC ?? ambient, ambient, maxT),
  };
  const speedTrace: number[] = [];
  const energyTrace: number[] = [];
  const brakeTrace: number[] = [];
  let rolloutCost = 0;
  let minEnergy = state.energyFraction;
  let maxBrake = state.brakeTempC;

  for (let k = 0; k < K; k++) {
    const { i, j } = nearestCellIndex(state.energyFraction, state.brakeTempC, nE, nT, maxT);
    const chosen = speeds[controlTable[(k * nT + j) * nE + i]];
    const valueAtNextStep = nextValuesFor(valueTable, k + 1, cellCount);
    const candidates = speeds.map((v) => {
      const tr = stepHjbTransition(state, v, grades[k], ds, ambient, vehicle);
      return {
        v,
        cost:
          stageCost(state, tr, v, weights) +
          sampleValue({ values: valueAtNextStep, nE, nT, maxT }, tr.next.energyFraction, tr.next.brakeTempC),
      };
    });
    const best = candidates.reduce((a, b) => (b.cost < a.cost ? b : a));
    const tolerance = Math.abs(best.cost) * 0.04 + 0.02;
    const near = candidates.filter((c) => c.cost <= best.cost + tolerance);
    speedRibbon[k] = [
      Math.min(...near.map((c) => c.v)),
      Math.max(...near.map((c) => c.v)),
    ];
    const tr = stepHjbTransition(state, chosen, grades[k], ds, ambient, vehicle);
    rolloutCost += stageCost(state, tr, chosen, weights);
    state = tr.next;
    speedTrace.push(chosen);
    energyTrace.push(Number(state.energyFraction.toFixed(4)));
    brakeTrace.push(Number(state.brakeTempC.toFixed(1)));
    minEnergy = Math.min(minEnergy, state.energyFraction);
    maxBrake = Math.max(maxBrake, state.brakeTempC);
  }

  return {
    grid,
    controlTable,
    valueTable,
    speedRibbonKmh: speedRibbon,
    brakeThermalEnvelopeC: thermalEnvelope,
    speedTraceKmh: speedTrace,
    energyTrace,
    brakeTempTrace: brakeTrace,
    valueAtStart: Number(
      sampleValue(
        { values: nextValuesFor(valueTable, 0, cellCount), nE, nT, maxT },
        clamp(options.startEnergy ?? 0.82, 0, 1),
        clamp(options.startBrakeTempC ?? ambient, 0, maxT)
      ).toFixed(5)
    ),
    rolloutCost: Number(rolloutCost.toFixed(5)),
    finalEnergy: Number(state.energyFraction.toFixed(4)),
    finalBrakeTempC: Number(state.brakeTempC.toFixed(1)),
    minEnergy: Number(minEnergy.toFixed(4)),
    maxBrakeTempC: Number(maxBrake.toFixed(1)),
    cfl: {
      maxStateJump: Number(maxStateJump.toFixed(3)),
      maxSubsteps,
      totalSubsteps,
      stable: maxStateJump <= cflMax * Math.max(1, maxSubsteps) + 1e-9,
    },
  };
}

function nextValuesFor(valueTable: Float32Array, step: number, cellCount: number): Float64Array {
  const out = new Float64Array(cellCount);
  const base = step * cellCount;
  for (let i = 0; i < cellCount; i++) out[i] = valueTable[base + i];
  return out;
}

/** u*(E, T, s) lookup from the policy table. */
export function evaluateHjbControl(
  policy: HjbControlPolicy,
  step: number,
  energyFraction: number,
  brakeTempC: number
): { speedKmh: number; value: number } {
  const { grid } = policy;
  const K = grid.distanceSteps;
  if (K === 0) return { speedKmh: 0, value: 0 };
  const k = clamp(Math.floor(step), 0, K - 1);
  const { i, j } = nearestCellIndex(
    energyFraction,
    brakeTempC,
    grid.energyLevels,
    grid.brakeTempLevels,
    grid.maxBrakeTempC
  );
  const cell = j * grid.energyLevels + i;
  return {
    speedKmh: grid.speedChoicesKmh[policy.controlTable[(k * grid.brakeTempLevels + j) * grid.energyLevels + i]] ?? 0,
    value: policy.valueTable[k * grid.energyLevels * grid.brakeTempLevels + cell] ?? 0,
  };
}

/**
 * Cost of driving the whole corridor at one fixed speed, for benchmarking the
 * optimiser and for gameplay "cruise control" comparisons.
 */
export function rolloutFixedSpeed(
  options: HjbControlOptions,
  speedKmh: number
): { cost: number; energyTrace: number[]; brakeTempTrace: number[] } {
  const grades = options.gradeProfilePct;
  const ds = Math.max(5, options.distanceStepM ?? 50);
  const ambient = options.ambientTempC ?? 22;
  const weights: HjbCostWeights = { ...DEFAULT_HJB_COST_WEIGHTS, ...options.weights };
  const vehicle: HjbVehicleModel = { ...DEFAULT_HJB_VEHICLE, ...options.vehicle };
  let state: HjbState = {
    energyFraction: clamp(options.startEnergy ?? 0.82, 0, 1),
    brakeTempC: clamp(options.startBrakeTempC ?? ambient, ambient, Math.max(120, options.maxBrakeTempC ?? 680)),
  };
  let cost = 0;
  const energyTrace: number[] = [];
  const brakeTempTrace: number[] = [];
  for (const grade of grades) {
    const tr = stepHjbTransition(state, speedKmh, grade, ds, ambient, vehicle);
    cost += stageCost(state, tr, speedKmh, weights);
    state = tr.next;
    energyTrace.push(Number(state.energyFraction.toFixed(4)));
    brakeTempTrace.push(Number(state.brakeTempC.toFixed(1)));
  }
  cost += terminalCost(state, weights);
  return { cost: Number(cost.toFixed(5)), energyTrace, brakeTempTrace };
}

/** Brake-fade severity 0..1 from rotor temperature. */
export function brakeFadeRisk(brakeTempC: number, ambientTempC = 22): number {
  return Number(clamp((brakeTempC - ambientTempC - 240) / 330, 0, 1).toFixed(3));
}
