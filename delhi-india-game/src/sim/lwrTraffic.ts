/**
 * Macroscopic traffic hydrodynamics on the Lighthill-Whitham-Richards (LWR)
 * conservation law, solved with the Godunov upwind finite-volume scheme.
 *
 *   ∂ρ/∂t + ∂/∂x [ ρ v_max (1 - ρ/ρ_jam) ] = ν ∂²ρ/∂x²
 *
 * The Greenshields flux q(ρ) is concave with a single maximum at ρ_jam/2, so
 * the Godunov numerical flux is the exact minimum (rarefaction) or maximum
 * (shock) of q over the Riemann fan. Density is kept in the invariant interval
 * [0, ρ_jam] by construction and re-asserted after every step.
 *
 * Units: density veh/km, space km internally (cell length given in metres),
 * flux veh/h, time seconds. Every function is pure and deterministic.
 */

export interface LwrParams {
  /** Free-flow speed on the corridor, km/h. */
  freeFlowKmh: number;
  /** Jam density (bumper to bumper), veh/km. */
  jamDensityVehKm: number;
  /** Physical cell length, metres. */
  cellLengthM: number;
  /** Optional viscous smoothing ν, m²/s (road-surface mixing / driver noise). */
  diffusionM2PerS?: number;
}

export const DEFAULT_LWR_PARAMS: LwrParams = {
  freeFlowKmh: 80,
  jamDensityVehKm: 180,
  cellLengthM: 100,
  diffusionM2PerS: 0.5,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Greenshields fundamental diagram q(ρ) = v_max ρ (1 - ρ/ρ_jam), veh/h. */
export function lwrFlux(densityVehKm: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const rho = clamp(densityVehKm, 0, jam);
  return p.freeFlowKmh * rho * (1 - rho / jam);
}

/** Characteristic wave speed dq/dρ, km/h (negative on the congested branch). */
export function lwrWaveSpeed(densityVehKm: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  return p.freeFlowKmh * (1 - (2 * clamp(densityVehKm, 0, jam)) / jam);
}

/** Critical density at the flux maximum, veh/km. */
export function lwrCriticalDensity(p: LwrParams): number {
  return Math.max(1e-6, p.jamDensityVehKm) / 2;
}

/**
 * Exact Godunov flux for a concave flux function:
 *  - rarefaction (ρ_L ≤ ρ_R): min over the fan interval, which is q(ρ_c) when
 *    the sonic point lies inside, otherwise min(q_L, q_R);
 *  - shock (ρ_L > ρ_R): max(q_L, q_R) (the upwind side of the discontinuity).
 */
export function godunovFlux(rhoL: number, rhoR: number, p: LwrParams): number {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const left = clamp(rhoL, 0, jam);
  const right = clamp(rhoR, 0, jam);
  const qL = lwrFlux(left, p);
  const qR = lwrFlux(right, p);
  if (left <= right) {
    const sonic = lwrCriticalDensity(p);
    if (left <= sonic && sonic <= right) return lwrFlux(sonic, p);
    return Math.min(qL, qR);
  }
  // Shock: the maximum of q over [right, left], capped at the sonic flux when
  // the discontinuity straddles the sonic point.
  const sonic = lwrCriticalDensity(p);
  if (right <= sonic && sonic <= left) return lwrFlux(sonic, p);
  return Math.max(qL, qR);
}

/**
 * Maximum stable time step from the CFL condition dx / max|q'(ρ)| and the
 * explicit diffusion bound dx² / (2ν). `dtCapS` is an upper bound supplied by
 * the caller (e.g. the render frame time).
 */
export function lwrStableDtS(rho: ArrayLike<number>, p: LwrParams, dtCapS = 1): number {
  const dxM = Math.max(1e-3, p.cellLengthM);
  const dxKm = dxM / 1000;
  // Greenshields has |q'(ρ)| ≤ v_max everywhere, and the sonic point can be
  // reached at an interface even when no cell samples it, so v_max is the
  // guaranteed bound for monotonicity of the Godunov update.
  let maxSpeedKmh = p.freeFlowKmh;
  for (let i = 0; i < rho.length; i++) {
    maxSpeedKmh = Math.max(maxSpeedKmh, Math.abs(lwrWaveSpeed(rho[i], p)));
  }
  const advective = maxSpeedKmh > 1e-9 ? dxKm / (maxSpeedKmh / 3600) : Infinity;
  const nu = Math.max(0, p.diffusionM2PerS ?? 0);
  const diffusive = nu > 0 ? (dxM * dxM) / (2 * nu) : Infinity;
  return Math.max(1e-4, Math.min(dtCapS, advective * 0.9, diffusive * 0.9));
}

/**
 * One explicit Godunov step with periodic boundaries. The returned array is a
 * fresh copy whose entries are guaranteed inside [0, ρ_jam].
 */
export function stepLwr(rho: ArrayLike<number>, dtS: number, p: LwrParams): Float64Array {
  const n = rho.length;
  const next = new Float64Array(n);
  if (n === 0) return next;
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  const dt = Math.max(0, dtS);
  const nu = Math.max(0, p.diffusionM2PerS ?? 0);
  const dxM = Math.max(1e-3, p.cellLengthM);

  // Interface fluxes F_{i+1/2} for i = -1..n-1 (periodic wrap).
  const flux = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const left = rho[(i - 1 + n) % n];
    const right = rho[i];
    flux[i] = godunovFlux(left, right, p);
  }

  for (let i = 0; i < n; i++) {
    const qIn = flux[i]; // interface i-1/2
    const qOut = flux[(i + 1) % n]; // interface i+1/2
    // veh/h -> veh/s, over one cell length.
    next[i] = rho[i] - ((qOut - qIn) / 3600) * (dt / dxKm);
  }

  // Positivity-preserving conservative limiter (Zhang-Shu style): scale every
  // interface flux by the largest θ ∈ [0, 1] that keeps all cells ≥ 0. Scaling
  // all fluxes uniformly preserves the telescoping sum, so total mass is exact.
  let theta = 1;
  for (let i = 0; i < n; i++) {
    const drain = next[i] - rho[i];
    if (drain < 0 && rho[i] + drain < 0) {
      theta = Math.min(theta, rho[i] / Math.max(1e-12, -drain));
    }
  }
  if (theta < 1) {
    for (let i = 0; i < n; i++) next[i] = rho[i] + theta * (next[i] - rho[i]);
  }

  if (nu > 0) {
    for (let i = 0; i < n; i++) {
      const lap =
        (rho[(i - 1 + n) % n] - 2 * rho[i] + rho[(i + 1) % n]) / (dxM * dxM);
      next[i] += nu * lap * dt;
    }
  }
  for (let i = 0; i < n; i++) next[i] = clamp(next[i], 0, jam);
  return next;
}

/** Total vehicle count implied by a density vector (veh), for conservation checks. */
export function lwrVehicleCount(rho: ArrayLike<number>, p: LwrParams): number {
  const dxKm = Math.max(1e-3, p.cellLengthM) / 1000;
  let total = 0;
  for (let i = 0; i < rho.length; i++) total += rho[i] * dxKm;
  return total;
}

/** Rankine-Hugoniot shock speed across a density jump, km/h (negative = backward). */
export function lwrShockSpeedKmh(rhoUp: number, rhoDown: number, p: LwrParams): number {
  const dRho = rhoDown - rhoUp;
  if (Math.abs(dRho) < 1e-9) return lwrWaveSpeed(rhoUp, p);
  return (lwrFlux(rhoDown, p) - lwrFlux(rhoUp, p)) / dRho;
}

/** Deterministic correlated density corridor (plains free flow → ghat queue). */
export function createCorridorDensity(
  cells: number,
  p: LwrParams,
  seed = 2026,
  baseFraction = 0.28
): Float64Array {
  const n = Math.max(1, Math.floor(cells));
  const out = new Float64Array(n);
  const jam = Math.max(1e-6, p.jamDensityVehKm);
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
    slow = slow * 0.82 + (rand() - 0.5) * 0.32;
    const wave = 0.5 + 0.5 * Math.sin((i / n) * Math.PI * 4 + seed * 0.001);
    out[i] = clamp((baseFraction + slow + wave * 0.18) * jam, 0, jam);
  }
  return out;
}

/** Demand profile at a toll plaza (veh/h), peaking around the given hour. */
export function tollPlazaDemandVph(
  timeS: number,
  peakVph = 4200,
  periodS = 900,
  phase = 0
): number {
  const omega = (2 * Math.PI) / Math.max(1, periodS);
  return Math.max(0, peakVph * (0.55 + 0.45 * Math.cos(omega * timeS + phase)));
}

/**
 * Service rate of `lanes` FASTag booths, veh/h. Each lane clears
 * roughly 720 veh/h; the queue grows whenever demand exceeds service.
 */
export function tollPlazaServiceVph(lanes: number): number {
  return Math.max(0, lanes) * 720;
}

/** Exponential queue length (veh) of an M/D/1-like toll gate. */
export function tollQueueLength(
  demandVph: number,
  serviceVph: number,
  dtS: number,
  previousQueue = 0
): number {
  const net = demandVph - serviceVph;
  const queue = previousQueue + (net / 3600) * Math.max(0, dtS);
  return Math.max(0, queue);
}

/**
 * Aerodynamic slipstream fuel bonus 0..0.18 for following a heavy vehicle.
 * Drag falls roughly exponentially with gap normalised by truck length, and
 * the effect fades as speed rises above the drafting sweet spot.
 */
export function convoySlipstreamBonus(gapM: number, speedKmh: number): number {
  const gap = Math.max(0, gapM);
  const speed = Math.max(0, speedKmh);
  const gapGain = Math.exp(-gap / 14);
  const speedGain = Math.exp(-((speed - 72) ** 2) / (2 * 34 * 34));
  return clamp(0.18 * gapGain * speedGain, 0, 0.18);
}

/**
 * Compact corridor density vector: each cell quantised to 8 bits of
 * ρ/ρ_jam, base64 encoded (~4/3 bytes per cell). 160 cells → ~216 bytes,
 * comfortably under the 500-byte packet budget.
 */
export function encodeDensityVector(rho: ArrayLike<number>, p: LwrParams): string {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const bytes = new Uint8Array(rho.length);
  for (let i = 0; i < rho.length; i++) {
    bytes[i] = Math.round(clamp(rho[i] / jam, 0, 1) * 255);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function decodeDensityVector(encoded: string, p: LwrParams): Float64Array {
  const jam = Math.max(1e-6, p.jamDensityVehKm);
  const binary = atob(encoded);
  const out = new Float64Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = (binary.charCodeAt(i) / 255) * jam;
  }
  return out;
}
