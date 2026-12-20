import { pacejkaForce, type PacejkaCoefficients } from '../sim/advancedModels';

export type WheelCorner = 'FL' | 'FR' | 'RL' | 'RR';

export const WHEEL_CORNERS: readonly WheelCorner[] = ['FL', 'FR', 'RL', 'RR'];

const GRAVITY = 9.81;
const TIRE: PacejkaCoefficients = { B: 10, C: 1.4, D: 1, E: 0.9 };
const MAX_SLIP_RAD = 0.2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Invert the monotonic low-slip branch of the normalised Pacejka curve. */
function inversePacejka(normalizedDemand: number): number {
  const target = clamp(normalizedDemand, 0, 0.999);
  if (target <= 0) return 0;
  if (pacejkaForce(TIRE, MAX_SLIP_RAD) <= target) return MAX_SLIP_RAD;
  let lo = 0;
  let hi = MAX_SLIP_RAD;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (pacejkaForce(TIRE, mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface WheelSlipInput {
  massKg: number;
  speedKmh?: number;
  /** Lateral acceleration in g, positive = accelerating to the driver's right. */
  lateralG: number;
  /** Longitudinal acceleration in g, positive = traction, negative = braking. */
  longitudinalG: number;
  /** Effective tyre-road friction coefficient. */
  mu: number;
  wheelbaseM?: number;
  trackM?: number;
  cgHeightM?: number;
  /** Static front axle load fraction. */
  frontWeightBias?: number;
  /** Hydraulic brake proportioning to the front axle. */
  brakeBiasFront?: number;
  drivetrain?: 'fwd' | 'rwd' | 'awd';
}

export interface WheelSlipState {
  corner: WheelCorner;
  loadN: number;
  /** Combined tyre force demand divided by the friction-limited capacity. */
  utilization: number;
  slipDeg: number;
  saturated: boolean;
}

/**
 * Quasi-static four-wheel slip estimate: longitudinal/lateral load transfer,
 * per-axle force demand and Pacejka-inverted slip angles. It is an estimate for
 * the telemetry HUD, not a full multi-body tyre solver.
 */
export function estimateFourWheelSlip(input: WheelSlipInput): WheelSlipState[] {
  const mass = Math.max(1, input.massKg);
  const bias = clamp(input.frontWeightBias ?? 0.57, 0.3, 0.7);
  const wheelbase = Math.max(1.5, input.wheelbaseM ?? 2.7);
  const track = Math.max(1.2, input.trackM ?? 1.55);
  const cgHeight = clamp(input.cgHeightM ?? 0.55, 0.2, 1.4);
  const lateralG = clamp(input.lateralG, -2.5, 2.5);
  const longitudinalG = clamp(input.longitudinalG, -2.5, 2.5);
  const mu = Math.max(0.05, input.mu);

  const weight = mass * GRAVITY;
  const frontAxleStatic = weight * bias;
  const rearAxleStatic = weight * (1 - bias);
  const longitudinalTransfer = (mass * longitudinalG * GRAVITY * cgHeight) / wheelbase;
  const lateralTransfer = (mass * Math.abs(lateralG) * GRAVITY * cgHeight) / track;

  const frontAxleLoad = Math.max(weight * 0.08, frontAxleStatic - longitudinalTransfer);
  const rearAxleLoad = Math.max(weight * 0.08, rearAxleStatic + longitudinalTransfer);
  const leftHeavy = lateralG >= 0 ? 1 : -1;
  const frontTransfer = lateralTransfer * bias;
  const rearTransfer = lateralTransfer * (1 - bias);

  const loads: Record<WheelCorner, number> = {
    FL: Math.max(weight * 0.02, frontAxleLoad / 2 + (leftHeavy * frontTransfer) / 2),
    FR: Math.max(weight * 0.02, frontAxleLoad / 2 - (leftHeavy * frontTransfer) / 2),
    RL: Math.max(weight * 0.02, rearAxleLoad / 2 + (leftHeavy * rearTransfer) / 2),
    RR: Math.max(weight * 0.02, rearAxleLoad / 2 - (leftHeavy * rearTransfer) / 2),
  };

  const frontShare = frontAxleLoad / (frontAxleLoad + rearAxleLoad);
  const lateralForceN = mass * Math.abs(lateralG) * GRAVITY;
  const lateralFrontPerWheel = (lateralForceN * frontShare) / 2;
  const lateralRearPerWheel = (lateralForceN * (1 - frontShare)) / 2;

  const drivetrain = input.drivetrain ?? 'awd';
  const driveSplit = drivetrain === 'fwd' ? [1, 0] : drivetrain === 'rwd' ? [0, 1] : [0.45, 0.55];
  const longitudinalForceN = mass * longitudinalG * GRAVITY;
  const braking = longitudinalG < 0;
  const brakeBias = clamp(input.brakeBiasFront ?? 0.62, 0.4, 0.85);
  let brakeFrontAxle = Math.abs(longitudinalForceN) * brakeBias;
  let brakeRearAxle = Math.abs(longitudinalForceN) * (1 - brakeBias);
  if (braking) {
    const rearProportioningCapN = mu * rearAxleLoad * 0.85;
    if (brakeRearAxle > rearProportioningCapN) {
      brakeFrontAxle += brakeRearAxle - rearProportioningCapN;
      brakeRearAxle = rearProportioningCapN;
    }
  }
  const longitudinalFrontPerWheel = braking ? brakeFrontAxle / 2 : (longitudinalForceN * driveSplit[0]) / 2;
  const longitudinalRearPerWheel = braking ? brakeRearAxle / 2 : (longitudinalForceN * driveSplit[1]) / 2;

  const demands: Record<WheelCorner, number> = {
    FL: Math.hypot(lateralFrontPerWheel, longitudinalFrontPerWheel),
    FR: Math.hypot(lateralFrontPerWheel, longitudinalFrontPerWheel),
    RL: Math.hypot(lateralRearPerWheel, longitudinalRearPerWheel),
    RR: Math.hypot(lateralRearPerWheel, longitudinalRearPerWheel),
  };

  return WHEEL_CORNERS.map((corner) => {
    const loadN = loads[corner];
    const utilization = demands[corner] / Math.max(1, mu * loadN);
    const slipRad = inversePacejka(utilization);
    return {
      corner,
      loadN,
      utilization,
      slipDeg: (slipRad * 180) / Math.PI,
      saturated: utilization >= 1,
    };
  });
}

export interface CoolantStepInput {
  prevC: number;
  ambientC: number;
  engineLoad01: number;
  speedKmh: number;
  dtS: number;
}

/**
 * Lumped-capacitance coolant loop with a thermostat-controlled radiator.
 * Explicit sub-steps of at most 50 ms keep the integration stable for the
 * clamped simulation delta-time.
 */
export function stepCoolantTempC(input: CoolantStepInput): number {
  const ambient = clamp(input.ambientC, -20, 55);
  const load = clamp(input.engineLoad01, 0, 1);
  const speed = Math.max(0, input.speedKmh);
  const dt = clamp(input.dtS, 0, 0.5);
  const steps = Math.max(1, Math.ceil(dt / 0.05));
  const h = dt / steps;
  const heatCapacityJPerK = 6 * 3800;
  let tempC = clamp(input.prevC, ambient, 128);
  for (let k = 0; k < steps; k++) {
    const heatW = 9000 + 52000 * load;
    const convectiveWPerK = 95 + 2.4 * speed + Math.max(0, tempC - 86) * 55;
    const dTemp = (heatW - convectiveWPerK * (tempC - ambient)) / heatCapacityJPerK;
    tempC = clamp(tempC + dTemp * h, ambient, 128);
  }
  return tempC;
}

export function pushHistory<T>(items: readonly T[], value: T, maxLength: number): T[] {
  const limit = Math.max(1, Math.floor(maxLength));
  const next = items.length >= limit ? items.slice(items.length - limit + 1) : items.slice();
  next.push(value);
  return next;
}
