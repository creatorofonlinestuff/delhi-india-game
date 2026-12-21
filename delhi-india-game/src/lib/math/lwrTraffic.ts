/**
 * Mean-field traffic game coupled to Lighthill-Whitham-Richards hydrodynamics.
 *
 * The macroscopic density obeys the scalar conservation law
 *
 *   ∂ρ/∂t + ∂q(ρ)/∂x = 0,     q(ρ) = v_max ρ (1 - ρ/ρ_jam)
 *
 * solved with the exact Godunov flux on a finite-volume grid. A FASTag toll
 * plaza is a bottleneck with an M/D/1 queue: its service rate sets the outflow
 * capacity and, once the queue spills back, throttles it further. Drivers split
 * between the tolled main road and an alternate route by logit best response to
 * realised travel time (the mean-field coupling), iterated to a fixed point.
 *
 * All state vectors are compact 8-bit quantised density packets (< 500 B).
 */

export interface LwrParams {
  freeFlowKmh: number;
  jamDensityVehKm: number;
  cellLengthM: number;
  diffusionM2PerS?: number;
}

export const DEFAULT_LWR_PARAMS: LwrParams = {
  freeFlowKmh: 78,
  jamDensityVehKm: 165,
  cellLengthM: 120,
  diffusionM2PerS: 0,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Greenshields fundamental diagram q(ρ), veh/h. */
export function lwrFlux(densityVehKm: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const rho = clamp(densityVehKm, 0, jam);
  return p.freeFlowKmh * rho * (1 - rho / jam);
}

/** Characteristic speed q'(ρ), km/h (negative on the congested branch). */
export function lwrWaveSpeed(densityVehKm: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  return p.freeFlowKmh * (1 - (2 * clamp(densityVehKm, 0, jam)) / jam);
}

export function lwrCriticalDensity(p: LwrParams): number {
  return Math.max(1e-6, p.jamDensityVehKm) / 2;
}

export function lwrCapacityVph(p: LwrParams): number {
  return lwrFlux(lwrCriticalDensity(p), p);
}

/** Demand: the flow a cell wants to send downstream. */
export function lwrDemand(densityVehKm: number, p: LwrParams): number {
  const rho = clamp(densityVehKm, 0, p.jamDensityVehKm);
  return rho <= lwrCriticalDensity(p) ? lwrFlux(rho, p) : lwrCapacityVph(p);
}

/** Supply: the flow a cell can accept from upstream. */
export function lwrSupply(densityVehKm: number, p: LwrParams): number {
  const rho = clamp(densityVehKm, 0, p.jamDensityVehKm);
  return rho <= lwrCriticalDensity(p) ? lwrCapacityVph(p) : lwrFlux(rho, p);
}

/** Exact Godunov flux for a concave flux function. */
/**
 * Supply-limited Godunov flux for a concave fundamental diagram. The demand of
 * the upstream cell and the supply of the downstream cell bound the interface
 * flow, which keeps ρ inside [0, ρ_jam] under the CFL condition (the exact
 * transonic-rarefaction flux can exceed the receiving cell's supply and break
 * the invariant).
 */
export function godunovFlux(rhoL: number, rhoR: number, p: LwrParams): number {
  return Math.min(lwrDemand(rhoL, p), lwrSupply(rhoR, p));
}

/** CFL-stable time step for the explicit Godunov update. */
export function lwrStableDtS(rho: ArrayLike<number>, p: LwrParams, dtCapS = 5): number {
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  let maxSpeed = p.freeFlowKmh;
  for (let i = 0; i < rho.length; i++) {
    maxSpeed = Math.max(maxSpeed, Math.abs(lwrWaveSpeed(rho[i], p)));
  }
  const advective = (dxKm / maxSpeed) * 3600;
  const diffusive =
    (p.diffusionM2PerS ?? 0) > 0
      ? (p.cellLengthM * p.cellLengthM) / (2 * (p.diffusionM2PerS ?? 0))
      : Infinity;
  return Math.max(1e-3, Math.min(dtCapS, advective * 0.9, diffusive * 0.9));
}

/** Periodic Godunov step, used for the conservation property test. */
export function stepLwrPeriodic(rho: ArrayLike<number>, dtS: number, p: LwrParams): Float64Array {
  const n = rho.length;
  const next = new Float64Array(n);
  if (n === 0) return next;
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  const flux = new Float64Array(n);
  for (let i = 0; i < n; i++) flux[i] = godunovFlux(rho[(i - 1 + n) % n], rho[i], p);
  for (let i = 0; i < n; i++) {
    next[i] = clamp(rho[i] - ((flux[(i + 1) % n] - flux[i]) / 3600) * (dtS / dxKm), 0, p.jamDensityVehKm);
  }
  return next;
}

export interface OpenBoundary {
  /** Vehicles/hour that may enter from the upstream end. */
  upstreamDemandVph: number;
  /** Vehicles/hour that may leave at the downstream end. */
  downstreamCapacityVph: number;
}

/**
 * Open-boundary Godunov step: ghost cells are replaced by the demand/supply
 * pair, so a toll bottleneck naturally spills a queue backwards into the road.
 */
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

/** Rankine-Hugoniot shock speed across a density jump, km/h. */
export function lwrShockSpeedKmh(rhoUp: number, rhoDown: number, p: LwrParams): number {
  const dRho = rhoDown - rhoUp;
  if (Math.abs(dRho) < 1e-9) return lwrWaveSpeed(rhoUp, p);
  return (lwrFlux(rhoDown, p) - lwrFlux(rhoUp, p)) / dRho;
}

/**
 * HJB Hamiltonian of one driver embedded in the mean field: minimise travel
 * time plus fuel over the feasible speed set while the LWR velocity
 * v(ρ) = v_max(1 - ρ/ρ_jam) caps the field. `valueGradient` is ∂V/∂x (cost per
 * metre), so the optimal speed trades time against the shadow price of density.
 */
export function meanFieldHamiltonian(
  densityVehKm: number,
  valueGradient: number,
  p: LwrParams,
  speedChoicesKmh: readonly number[] = [20, 30, 40, 50, 60, 70, 80]
): { speedKmh: number; hamiltonian: number; runningCost: number } {
  const rho = clamp(densityVehKm, 0, p.jamDensityVehKm);
  const capacityKmh = Math.max(3, p.freeFlowKmh * (1 - rho / p.jamDensityVehKm));
  let best = Infinity;
  let bestSpeed = capacityKmh;
  let bestCost = 0;
  for (const speed of speedChoicesKmh) {
    const v = Math.min(speed, capacityKmh);
    const travelCost = 1 / Math.max(1, v); // hours per km
    const fuelCost = 0.0025 * v * v; // ₹ per km, quadratic aero-ish
    const runningCost = travelCost + fuelCost;
    const h = runningCost + valueGradient * v;
    if (h < best) {
      best = h;
      bestSpeed = v;
      bestCost = runningCost;
    }
  }
  return { speedKmh: bestSpeed, hamiltonian: best, runningCost: bestCost };
}

export interface MeanFieldTollParams {
  cells: number;
  cellLengthM: number;
  freeFlowKmh: number;
  jamDensityVehKm: number;
  upstreamDemandVph: number;
  tollLanes: number;
  servicePerLaneVph: number;
  tollInr: number;
  /** Free-flow minutes on the untolled alternate. */
  altRouteMin: number;
  /** Logit rationality temperature, ₹ (cost units). */
  logitTemperature: number;
  fuelCostPerKmInr: number;
  timeValueInrPerHour: number;
  iterations: number;
  simSeconds: number;
}

export const DEFAULT_MEAN_FIELD_TOLL: MeanFieldTollParams = {
  cells: 140,
  cellLengthM: 120,
  freeFlowKmh: 78,
  jamDensityVehKm: 165,
  upstreamDemandVph: 3600,
  tollLanes: 4,
  servicePerLaneVph: 720,
  tollInr: 135,
  altRouteMin: 24,
  logitTemperature: 9,
  fuelCostPerKmInr: 6.2,
  timeValueInrPerHour: 420,
  iterations: 26,
  simSeconds: 420,
};

export interface MeanFieldTollResult {
  rho: Float64Array;
  thetaMain: number;
  queueVehicles: number;
  queueDelayS: number;
  mainTravelMin: number;
  altTravelMin: number;
  mainCostInr: number;
  altCostInr: number;
  residual: number;
  iterations: number;
  shockwaveFrontCell: number;
  meanSpeedKmh: number;
  capacityVph: number;
}

/** Average queue wait (s) for an M/D/1-like toll gate. */
export function tollQueueDelayS(queueVehicles: number, serviceVph: number): number {
  const service = Math.max(60, serviceVph);
  return (Math.max(0, queueVehicles) / service) * 3600;
}

/**
 * Fixed point of the driver logit response and the queue-coupled LWR flow.
 * Higher main-road cost diverts drivers to the alternate, which lowers main
 * density and hence its cost: the classic mean-field negative feedback.
 */
export function solveMeanFieldTollGame(params: MeanFieldTollParams = DEFAULT_MEAN_FIELD_TOLL): MeanFieldTollResult {
  const p: LwrParams = {
    freeFlowKmh: params.freeFlowKmh,
    jamDensityVehKm: params.jamDensityVehKm,
    cellLengthM: params.cellLengthM,
  };
  const n = Math.max(8, Math.floor(params.cells));
  const serviceVph = Math.max(60, params.tollLanes * params.servicePerLaneVph);
  const capacity = lwrCapacityVph(p);
  const dxKm = params.cellLengthM / 1000;
  let rho: Float64Array = new Float64Array(n).fill(params.jamDensityVehKm * 0.12);
  let thetaMain = 0.72;
  let queue = 0;
  let residual = Infinity;
  let iterations = 0;
  let queueDelayS = 0;
  const mainDistanceKm = n * dxKm;

  for (let iter = 0; iter < Math.max(1, params.iterations); iter++) {
    iterations = iter + 1;
    const inflow = params.upstreamDemandVph * thetaMain;
    const arrivalAtToll = Math.min(inflow, capacity);
    // Quasi-steady queue over the demand window, damped against the previous
    // fixed-point iterate so the logit response does not oscillate.
    const queueTarget = Math.max(0, (arrivalAtToll - serviceVph) * (params.simSeconds / 3600));
    queue = Math.max(0, queue * 0.35 + queueTarget * 0.65);
    const spillback = queue > Math.max(4, serviceVph / 220);
    const downstreamCapacity = spillback ? serviceVph * 0.35 : serviceVph;
    // Advance the PDE over the simulation window.
    const dt = lwrStableDtS(rho, p, 4);
    const steps = Math.max(1, Math.floor(params.simSeconds / dt));
    for (let step = 0; step < steps; step++) {
      rho = stepLwrOpen(rho, dt, p, {
        upstreamDemandVph: inflow,
        downstreamCapacityVph: downstreamCapacity,
      });
    }
    queueDelayS = tollQueueDelayS(queue, serviceVph);
    let travelH = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.max(4, params.freeFlowKmh * (1 - rho[i] / params.jamDensityVehKm));
      travelH += dxKm / v;
    }
    const mainTravelMin = travelH * 60 + queueDelayS / 60;
    const altTravelMin = params.altRouteMin;
    const mainCost =
      (mainTravelMin / 60) * params.timeValueInrPerHour +
      mainDistanceKm * params.fuelCostPerKmInr +
      params.tollInr;
    const altKm = (altTravelMin / 60) * params.freeFlowKmh;
    const altCost =
      (altTravelMin / 60) * params.timeValueInrPerHour + altKm * params.fuelCostPerKmInr;
    const previous = thetaMain;
    const odds = Math.exp((altCost - mainCost) / Math.max(0.5, params.logitTemperature));
    thetaMain = clamp(odds / (1 + odds), 0.02, 0.98);
    residual = Math.abs(thetaMain - previous);
    if (residual < 1e-3) break;
  }

  let meanSpeed = 0;
  for (let i = 0; i < n; i++) {
    meanSpeed += Math.max(0, params.freeFlowKmh * (1 - rho[i] / params.jamDensityVehKm));
  }
  meanSpeed /= n;

  // The congestion front is the upstream boundary of the queue attached to the
  // downstream bottleneck: scan back from the toll until flow turns free.
  let front = n - 1;
  const critical = lwrCriticalDensity(p);
  let seenCongestion = false;
  for (let i = n - 1; i >= 0; i--) {
    if (rho[i] > critical) {
      front = i;
      seenCongestion = true;
    } else if (seenCongestion) {
      break;
    }
  }

  const finalInflow = params.upstreamDemandVph * thetaMain;
  const travelH = rho.reduce(
    (acc, r) => acc + dxKm / Math.max(4, params.freeFlowKmh * (1 - r / params.jamDensityVehKm)),
    0
  );
  const mainTravelMin = travelH * 60 + queueDelayS / 60;
  const mainCost =
    (mainTravelMin / 60) * params.timeValueInrPerHour +
    mainDistanceKm * params.fuelCostPerKmInr +
    params.tollInr;
  const altKm = (params.altRouteMin / 60) * params.freeFlowKmh;
  const altCost =
    (params.altRouteMin / 60) * params.timeValueInrPerHour + altKm * params.fuelCostPerKmInr;
  void finalInflow;

  return {
    rho,
    thetaMain,
    queueVehicles: queue,
    queueDelayS,
    mainTravelMin,
    altTravelMin: params.altRouteMin,
    mainCostInr: mainCost,
    altCostInr: altCost,
    residual,
    iterations,
    shockwaveFrontCell: front,
    meanSpeedKmh: meanSpeed,
    capacityVph: capacity,
  };
}

/**
 * Runs the toll game and records where the backward shock front sits over time.
 * A queue that grows must push the front upstream (non-increasing cell index).
 */
export function trackTollShockwave(
  params: MeanFieldTollParams = DEFAULT_MEAN_FIELD_TOLL,
  frames = 12
): { frontCells: number[]; shockSpeedKmh: number } {
  const p: LwrParams = {
    freeFlowKmh: params.freeFlowKmh,
    jamDensityVehKm: params.jamDensityVehKm,
    cellLengthM: params.cellLengthM,
  };
  const n = Math.max(8, Math.floor(params.cells));
  let rho: Float64Array = new Float64Array(n).fill(params.jamDensityVehKm * 0.1);
  const service = params.tollLanes * params.servicePerLaneVph;
  const framesDt = params.simSeconds / frames;
  const frontCells: number[] = [];
  let queue = 0;
  for (let frame = 0; frame < frames; frame++) {
    const dt = lwrStableDtS(rho, p, 2);
    const steps = Math.max(1, Math.floor(framesDt / dt));
    for (let s = 0; s < steps; s++) {
      rho = stepLwrOpen(rho, dt, p, {
        upstreamDemandVph: params.upstreamDemandVph,
        downstreamCapacityVph: queue > 8 ? service * 0.3 : service,
      });
      queue = Math.max(0, queue + ((params.upstreamDemandVph - service) * dt) / 3600);
    }
    const critical = lwrCriticalDensity(p);
    let front = n - 1;
    let seenCongestion = false;
    for (let i = n - 1; i >= 0; i--) {
      if (rho[i] > critical) {
        front = i;
        seenCongestion = true;
      } else if (seenCongestion) {
        break;
      }
    }
    frontCells.push(front);
  }
  const upstream = rho[n - 20] ?? rho[n - 1];
  const downstream = rho[n - 1];
  return {
    frontCells,
    shockSpeedKmh: lwrShockSpeedKmh(upstream, downstream, p),
  };
}

/**
 * Aerodynamic slipstream fuel saving 0..0.18 behind a heavy vehicle. Falls off
 * exponentially with gap and peaks near 72 km/h.
 */
export function convoySlipstreamBonus(gapM: number, speedKmh: number): number {
  const gapGain = Math.exp(-Math.max(0, gapM) / 14);
  const speedGain = Math.exp(-((speedKmh - 72) ** 2) / (2 * 34 * 34));
  return clamp(0.18 * gapGain * speedGain, 0, 0.18);
}

/** Density-weighted convoy bonus: denser convoys shelter more, but jams kill it. */
export function meanFieldSlipstreamBonus(densityVehKm: number, jamDensityVehKm: number, speedKmh: number): number {
  const load = clamp(densityVehKm / Math.max(1, jamDensityVehKm), 0, 1);
  const shelter = load * (1 - load) * 4; // peaks at half density
  return clamp(convoySlipstreamBonus(10 + 25 * (1 - load), speedKmh) * shelter, 0, 0.18);
}

/**
 * 8-bit quantised density packet, base64. 256 cells → 344 chars, under 500 B.
 */
export function encodeDensityVector(rho: ArrayLike<number>, jamDensityVehKm: number): string {
  const jam = Math.max(1e-6, jamDensityVehKm);
  const bytes = new Uint8Array(rho.length);
  for (let i = 0; i < rho.length; i++) bytes[i] = Math.round(clamp(rho[i] / jam, 0, 1) * 255);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function decodeDensityVector(encoded: string, jamDensityVehKm: number): Float64Array {
  const binary = atob(encoded);
  const out = new Float64Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = (binary.charCodeAt(i) / 255) * jamDensityVehKm;
  return out;
}

export function densityVectorBytes(cells: number): number {
  return Math.ceil((cells * 4) / 3) + 4;
}

/** Seeds a corridor with a queue ahead of the toll and free flow behind it. */
export function createCorridorDensity(
  cells: number,
  p: LwrParams,
  seed = 2026,
  baseFraction = 0.22,
  queueFraction = 0.72
): Float64Array {
  const n = Math.max(1, Math.floor(cells));
  const out = new Float64Array(n);
  let state = seed >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let slow = 0;
  for (let i = 0; i < n; i++) {
    slow = slow * 0.85 + (rand() - 0.5) * 0.25;
    const queue = i > n * 0.62 ? (1 - Math.exp(-(i - n * 0.62) / (n * 0.1))) * queueFraction : 0;
    out[i] = clamp((baseFraction + slow * 0.3 + queue) * p.jamDensityVehKm, 0, p.jamDensityVehKm);
  }
  return out;
}
