export interface SilentAdaptationInput {
  speedKmh: number;
  speedLimitKmh: number;
  gradientPct: number;
  brakeActive: boolean;
  absSteerAngleRad: number;
  dt: number;
}

export interface SilentWorldTuning {
  /** Internal pace score [0 = measured/cautious, 1 = brisk highway cruise] */
  cruisePaceScore: number;
  /** Internal hill caution score [0..1] */
  hillCautionScore: number;
  /** Subtle ambient traffic headway factor [0.85..1.35] */
  trafficSpacingScale: number;
  /** Gentle hill mist contrast softness bias [0.9..1.08] */
  mistSoftnessBias: number;
}

export interface SilentAdaptationTracker {
  cruisePaceScore: number;
  hillCautionScore: number;
  brakeCadence: number;
  steerSmoothness: number;
}

export function createSilentAdaptationTracker(): SilentAdaptationTracker {
  return {
    cruisePaceScore: 0.5,
    hillCautionScore: 0.35,
    brakeCadence: 0.1,
    steerSmoothness: 0.85,
  };
}

/**
 * Silently updates internal world pacing signals from driving cadence without generating
 * any mood labels, streak notices, or psychological UI banners.
 */
export function stepSilentAdaptation(
  tracker: SilentAdaptationTracker,
  input: SilentAdaptationInput
): SilentWorldTuning {
  const dt = Math.min(Math.max(input.dt, 0), 0.1);
  if (dt > 0) {
    const speedRatio = Math.max(0, Math.min(1.2, Math.abs(input.speedKmh) / Math.max(30, input.speedLimitKmh)));
    const alpha = 1 - Math.exp(-dt * 0.25);

    tracker.cruisePaceScore += (Math.min(1, speedRatio) - tracker.cruisePaceScore) * alpha;
    const isClimbing = Math.abs(input.gradientPct) >= 3.0;
    const cautionTarget = isClimbing ? Math.max(0.2, 1 - speedRatio * 0.75) : 0.25;
    tracker.hillCautionScore += (cautionTarget - tracker.hillCautionScore) * alpha;
    tracker.brakeCadence += ((input.brakeActive ? 1 : 0) - tracker.brakeCadence) * (1 - Math.exp(-dt * 0.8));
    const smoothTarget = Math.max(0, 1 - input.absSteerAngleRad * 1.4);
    tracker.steerSmoothness += (smoothTarget - tracker.steerSmoothness) * alpha;
  }

  return {
    cruisePaceScore: Number(tracker.cruisePaceScore.toFixed(3)),
    hillCautionScore: Number(tracker.hillCautionScore.toFixed(3)),
    trafficSpacingScale: Number((0.92 + tracker.hillCautionScore * 0.36).toFixed(3)),
    mistSoftnessBias: Number((0.94 + tracker.steerSmoothness * 0.12).toFixed(3)),
  };
}
