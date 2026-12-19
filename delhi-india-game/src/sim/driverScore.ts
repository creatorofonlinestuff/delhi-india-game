/**
 * Driver economy: e-challan fines for speeding through ANPR camera zones,
 * a clean-driver streak multiplier and XP rewards for staying within limits.
 * Pure and deterministic so it can be unit-tested and persisted locally.
 */

export interface DriverScoreState {
  walletInr: number;
  xp: number;
  cleanStreak: number;
  totalFines: number;
  totalBonusXp: number;
  lastCameraId: string | null;
}

export type SpeedCameraEvent = 'fine' | 'bonus' | 'none';

export interface SpeedCameraOutcome {
  state: DriverScoreState;
  event: SpeedCameraEvent;
  amount: number;
  message: string;
}

export const STARTING_WALLET_INR = 10_000;

export function createDriverScore(): DriverScoreState {
  return {
    walletInr: STARTING_WALLET_INR,
    xp: 0,
    cleanStreak: 0,
    totalFines: 0,
    totalBonusXp: 0,
    lastCameraId: null,
  };
}

/** Clean-driver multiplier grows 0.5x per clean camera pass, capped at 4x. */
export function cleanDriverMultiplier(streak: number): number {
  return 1 + Math.min(6, Math.max(0, Math.floor(streak))) * 0.5;
}

/**
 * Evaluates one pass through a camera zone. Each camera only counts once per
 * trip. Speeding (> limit + 5) issues a graded e-challan and resets the streak;
 * staying within the limit awards XP scaled by the streak multiplier.
 */
export function evaluateSpeedCameraPass(
  state: DriverScoreState,
  cameraId: string,
  speedKmh: number,
  limitKmh: number
): SpeedCameraOutcome {
  if (!cameraId || state.lastCameraId === cameraId) {
    return { state, event: 'none', amount: 0, message: '' };
  }
  const speed = Math.abs(speedKmh);
  const limit = Math.max(20, limitKmh);
  if (speed > limit + 5) {
    const over = speed - limit;
    const fine = Math.min(2000, Math.max(200, Math.ceil((over * 20) / 50) * 50));
    const next: DriverScoreState = {
      ...state,
      lastCameraId: cameraId,
      walletInr: Math.max(0, state.walletInr - fine),
      cleanStreak: 0,
      totalFines: state.totalFines + fine,
    };
    return {
      state: next,
      event: 'fine',
      amount: fine,
      message: `E-challan ₹${fine} · clean streak reset`,
    };
  }
  const multiplier = cleanDriverMultiplier(state.cleanStreak);
  const xp = Math.round(40 * multiplier);
  const next: DriverScoreState = {
    ...state,
    lastCameraId: cameraId,
    cleanStreak: state.cleanStreak + 1,
    xp: state.xp + xp,
    totalBonusXp: state.totalBonusXp + xp,
  };
  return {
    state: next,
    event: 'bonus',
    amount: xp,
    message: `Clean pass +${xp} XP · streak ${next.cleanStreak} (${multiplier.toFixed(1)}×)`,
  };
}

export interface CameraGovernorInput {
  distanceM: number;
  speedKmh: number;
  limitKmh: number;
  enabled: boolean;
}

export interface CameraGovernorOutput {
  active: boolean;
  brake: boolean;
  projectedFineInr: number;
  warning: string;
}

/**
 * Active speed-camera governor: as a camera approaches, an over-limit vehicle is
 * gently auto-braked and the driver is told exactly what the pass would cost.
 * This closes the loop between the graded fine and actually slowing down.
 */
export function computeCameraGovernor(input: CameraGovernorInput): CameraGovernorOutput {
  const limit = Math.max(20, input.limitKmh);
  const speed = Math.abs(input.speedKmh);
  const over = speed - limit;
  if (!input.enabled || input.distanceM < 0 || input.distanceM > 220) {
    return { active: false, brake: false, projectedFineInr: 0, warning: '' };
  }
  if (over <= 0) {
    return { active: true, brake: false, projectedFineInr: 0, warning: '' };
  }
  const projectedFineInr = Math.min(2000, Math.max(200, Math.ceil((over * 20) / 50) * 50));
  const proximity = Math.max(0, Math.min(1, 1 - input.distanceM / 220));
  const intensity = Math.max(0, Math.min(1, over / 25));
  return {
    active: true,
    brake: proximity > 0.15 || over > 12,
    projectedFineInr,
    warning: `Speed camera ${Math.round(input.distanceM)} m · ${Math.round(speed)} / ${limit} km/h · ₹${projectedFineInr} e-challan at risk`,
  };
}
