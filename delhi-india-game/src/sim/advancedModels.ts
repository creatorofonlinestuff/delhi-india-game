/**
 * Advanced deterministic mathematical models for the Indian Road Trip Game.
 * Batch 1 of the 20-model handoff: vehicle dynamics, traffic flow, terrain
 * geometry, atmosphere and acoustics. Every function is pure and unit-tested.
 */

// ---------------------------------------------------------------------------
// Model 8a. Euler spiral (clothoid) curvature transitions. Used to splice the
// NH-5 flagship corridor into the Pan-North graph with continuous curvature.
// ---------------------------------------------------------------------------

export function clothoidCurvature(kappa0: number, sigma: number, s: number): number {
  return kappa0 + sigma * s;
}

/** Heading is the exact integral of linear curvature: theta = k0 s + sigma s^2 / 2. */
export function clothoidHeading(kappa0: number, sigma: number, s: number, heading0 = 0): number {
  return heading0 + kappa0 * s + 0.5 * sigma * s * s;
}

/** Position by midpoint-rule integration of the clothoid heading. */
export function clothoidPosition(
  kappa0: number,
  sigma: number,
  s: number,
  heading0 = 0,
  steps = 64
): { x: number; z: number } {
  const n = Math.max(1, Math.floor(steps));
  const ds = s / n;
  let x = 0;
  let z = 0;
  for (let i = 0; i < n; i++) {
    const mid = (i + 0.5) * ds;
    const h = clothoidHeading(kappa0, sigma, mid, heading0);
    x += Math.cos(h) * ds;
    z += Math.sin(h) * ds;
  }
  return { x, z };
}

// ---------------------------------------------------------------------------
// Model 1. Pacejka "Magic Formula" non-linear tire slip.
// ---------------------------------------------------------------------------

export interface PacejkaCoefficients {
  /** Stiffness factor. */
  B: number;
  /** Shape factor. */
  C: number;
  /** Peak force at full load (N). */
  D: number;
  /** Curvature factor. */
  E: number;
}

export function pacejkaForce(coeffs: PacejkaCoefficients, slip: number): number {
  const { B, C, D, E } = coeffs;
  const phi = B * slip;
  const inner = phi - E * (phi - Math.atan(phi));
  return D * Math.sin(C * Math.atan(inner));
}

/** Mu-split friction: monsoon water film and loose gravel reduce grip. */
export function surfaceFrictionCoefficient(
  baseMu: number,
  surface: 'asphalt' | 'gravel' | 'wet_asphalt',
  waterFilmMm = 0
): number {
  const surfaceScale = surface === 'gravel' ? 0.62 : surface === 'wet_asphalt' ? 0.78 : 1;
  const filmLoss = Math.min(0.45, Math.max(0, waterFilmMm) * 0.09);
  return Math.max(0.05, baseMu * surfaceScale * (1 - filmLoss));
}

export function pacejkaWithLoad(
  coeffs: PacejkaCoefficients,
  slip: number,
  normalLoadN: number,
  mu: number
): number {
  const peak = Math.max(0, normalLoadN) * Math.max(0, mu);
  return pacejkaForce({ ...coeffs, D: Math.min(coeffs.D, peak) }, slip);
}

// ---------------------------------------------------------------------------
// Model 12. Intelligent Driver Model (IDM) + MOBIL lane-change utility.
// ---------------------------------------------------------------------------

export interface IdmParams {
  desiredSpeedMs: number;
  maxAccel: number;
  comfortableBrake: number;
  timeHeadway: number;
  minGapM: number;
  delta?: number;
}

/** Desired dynamic gap s*(v, dv) of the IDM car-following law. */
export function idmDesiredGap(speedMs: number, leaderSpeedMs: number, p: IdmParams): number {
  const dv = speedMs - leaderSpeedMs;
  const brakeTerm = (speedMs * dv) / (2 * Math.sqrt(Math.max(1e-6, p.maxAccel * p.comfortableBrake)));
  return p.minGapM + Math.max(0, speedMs * p.timeHeadway + brakeTerm);
}

export function idmAcceleration(
  speedMs: number,
  gapM: number,
  leaderSpeedMs: number,
  p: IdmParams
): number {
  const delta = p.delta ?? 4;
  const v = Math.max(0, speedMs);
  const free = 1 - Math.pow(v / Math.max(0.1, p.desiredSpeedMs), delta);
  const sStar = idmDesiredGap(v, leaderSpeedMs, p);
  const interaction = gapM > 1e-3 ? Math.pow(sStar / gapM, 2) : 1e6;
  return p.maxAccel * (free - interaction);
}

export interface MobilIncentives {
  ownAccelBefore: number;
  ownAccelAfter: number;
  leaderAccelBefore: number;
  leaderAccelAfter: number;
  followerAccelBefore: number;
  followerAccelAfter: number;
  politeness?: number;
}

/** MOBIL utility: own gain minus politeness-weighted neighbour gains. */
export function mobilLaneChangeUtility(i: MobilIncentives): number {
  const p = i.politeness ?? 0.5;
  const ownGain = i.ownAccelAfter - i.ownAccelBefore;
  const leaderGain = i.leaderAccelAfter - i.leaderAccelBefore;
  const followerGain = i.followerAccelAfter - i.followerAccelBefore;
  return ownGain - p * (leaderGain + followerGain);
}

export function mobilSafe(followerAccelAfter: number, safetyBrakeMs2 = -3): boolean {
  return followerAccelAfter >= safetyBrakeMs2;
}

// ---------------------------------------------------------------------------
// Model 15. Lighthill-Whitham-Richards macroscopic traffic with Greenshields.
// ---------------------------------------------------------------------------

export function greenshieldsFlow(densityVehKm: number, freeFlowKmh: number, jamDensityVehKm: number): number {
  const jam = Math.max(1e-6, jamDensityVehKm);
  const rho = Math.max(0, Math.min(jam, densityVehKm));
  return freeFlowKmh * rho * (1 - rho / jam);
}

/** Characteristic wave speed dq/drho of the Greenshields fundamental diagram. */
export function greenshieldsWaveSpeed(densityVehKm: number, freeFlowKmh: number, jamDensityVehKm: number): number {
  const jam = Math.max(1e-6, jamDensityVehKm);
  return freeFlowKmh * (1 - (2 * Math.max(0, densityVehKm)) / jam);
}

/** Rankine-Hugoniot shock speed across a density discontinuity (negative = backward). */
export function shockwaveSpeedKmh(qUp: number, qDown: number, rhoUp: number, rhoDown: number): number {
  const dRho = rhoDown - rhoUp;
  if (Math.abs(dRho) < 1e-6) return 0;
  return (qDown - qUp) / dRho;
}

// ---------------------------------------------------------------------------
// Model 17. Monsoon water film, drainage and hydroplaning threshold.
// ---------------------------------------------------------------------------

export const PSI_TO_KPA = 6.894757;

/** Horne's classic threshold v(mph) = 6.34 sqrt(p psi), returned in km/h. */
export function hydroplaningSpeedKmh(tirePressureKpa: number): number {
  const psi = Math.max(0, tirePressureKpa) / PSI_TO_KPA;
  return 6.34 * Math.sqrt(psi) * 1.609344;
}

/**
 * Analytical solution of dh/dt = rain - k h with drainage k rising with
 * cross-slope banking: h(t) = (rain / k) (1 - e^{-k t}).
 */
export function waterFilmDepthMm(
  rainfallMmH: number,
  exposureS: number,
  crossSlopeDeg: number,
  baseDrainagePerS = 0.05
): number {
  const rainPerS = Math.max(0, rainfallMmH) / 3600;
  const k = baseDrainagePerS + Math.sin((Math.max(0, crossSlopeDeg) * Math.PI) / 180) * 0.35;
  const t = Math.max(0, exposureS);
  return (rainPerS / k) * (1 - Math.exp(-k * t));
}

// ---------------------------------------------------------------------------
// Model 14a. Acoustic horn propagation.
// ---------------------------------------------------------------------------

/** Spherical spreading (-6 dB per doubling) plus atmospheric absorption. */
export function hornSplAtDistance(
  referenceDb: number,
  distanceM: number,
  atmosphericAbsorptionDbPerM = 0.004
): number {
  const r = Math.max(1, distanceM);
  return referenceDb - 20 * Math.log10(r) - atmosphericAbsorptionDbPerM * r;
}

// ---------------------------------------------------------------------------
// Model 18. Inverse-square volumetric headlight scattering.
// ---------------------------------------------------------------------------

export function headlightIlluminanceLux(
  intensityCd: number,
  distanceM: number,
  fogSigmaPerM = 0
): number {
  const r = Math.max(0.5, distanceM);
  return (Math.max(0, intensityCd) / (r * r)) * Math.exp(-Math.max(0, fogSigmaPerM) * r);
}

/**
 * Distance at which illuminance drops below `minLux`. Illuminance is strictly
 * decreasing for r > 0, so a bisection over [0.5, 500] m is exact to tolerance.
 */
export function headlightEffectiveRangeM(
  intensityCd: number,
  minLux: number,
  fogSigmaPerM = 0
): number {
  const target = Math.max(1e-9, minLux);
  let lo = 0.5;
  let hi = 500;
  if (headlightIlluminanceLux(intensityCd, lo, fogSigmaPerM) < target) return lo;
  if (headlightIlluminanceLux(intensityCd, hi, fogSigmaPerM) > target) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (headlightIlluminanceLux(intensityCd, mid, fogSigmaPerM) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Model 6. Altitude-dependent air density and aerodynamic drag / tunnel piston.
// ---------------------------------------------------------------------------

export function airDensityKgM3(
  altitudeM: number,
  seaLevelDensity = 1.225,
  scaleHeightM = 8500
): number {
  return seaLevelDensity * Math.exp(-Math.max(0, altitudeM) / Math.max(1, scaleHeightM));
}

export interface AeroDragInput {
  speedMs: number;
  headwindMs?: number;
  altitudeM?: number;
  dragCoefficient: number;
  frontalAreaM2: number;
  tunnelBlockage?: number;
}

export function aeroDragForceN(input: AeroDragInput): number {
  const rho = airDensityKgM3(input.altitudeM ?? 0);
  const vRel = Math.max(0, input.speedMs + (input.headwindMs ?? 0));
  const blockage = 1 + Math.max(0, Math.min(1, input.tunnelBlockage ?? 0)) * 1.8;
  return 0.5 * rho * Math.max(0, input.dragCoefficient) * Math.max(0, input.frontalAreaM2) * vRel * vRel * blockage;
}

// ---------------------------------------------------------------------------
// Model 4a. Brake rotor lumped-capacitance thermal ODE (analytical solution).
// ---------------------------------------------------------------------------

export function brakeTemperatureC(
  timeS: number,
  ambientC: number,
  initialC: number,
  heatInputW: number,
  massKg: number,
  specificHeatJpKgK: number,
  convectiveHwPerK: number
): number {
  const hA = Math.max(1e-6, convectiveHwPerK);
  const tau = Math.max(1e-6, (massKg * specificHeatJpKgK) / hA);
  const steady = ambientC + heatInputW / hA;
  return steady + (initialC - steady) * Math.exp(-Math.max(0, timeS) / tau);
}

// ---------------------------------------------------------------------------
// Model 13a. Ornstein-Uhlenbeck lane drift (bounded mean reversion).
// ---------------------------------------------------------------------------

export function ouStationaryVariance(theta: number, sigma: number): number {
  if (theta <= 0) return Infinity;
  return (sigma * sigma) / (2 * theta);
}

/** One Euler-Maruyama step with an injected standard Gaussian increment. */
export function ouStep(
  x: number,
  theta: number,
  mu: number,
  sigma: number,
  dt: number,
  gaussian: number
): number {
  return x + theta * (mu - x) * dt + sigma * Math.sqrt(Math.max(0, dt)) * gaussian;
}

// ---------------------------------------------------------------------------
// Model 11a. Kinematic stopping sight distance.
// ---------------------------------------------------------------------------

export function stoppingSightDistanceM(
  speedKmh: number,
  reactionS: number,
  friction: number,
  gradePercent = 0
): number {
  const v = Math.max(0, speedKmh) / 3.6;
  const g = 9.81;
  const grade = gradePercent / 100;
  const brakeDenom = 2 * g * Math.max(0.05, friction + grade);
  return v * Math.max(0, reactionS) + (v * v) / brakeDenom;
}
