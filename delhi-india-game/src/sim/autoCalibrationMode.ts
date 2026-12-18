export type AutonomyModeLabel = 'MODE: SCENIC CRUISE' | 'MODE: APEX FLOW';

export interface AutonomyModeInput {
  cruisePaceScore: number;
  hillCautionScore: number;
  steerSmoothness: number;
}

export function resolveAutonomyMode(input: AutonomyModeInput): AutonomyModeLabel {
  const brisk =
    input.cruisePaceScore >= 0.62 &&
    input.steerSmoothness >= 0.7 &&
    input.hillCautionScore <= 0.45;
  return brisk ? 'MODE: APEX FLOW' : 'MODE: SCENIC CRUISE';
}

export interface AutoCalibrationSample {
  speedKmh: number;
  brakeActive: boolean;
  absSteerAngleRad: number;
}

export interface AutoCalibrationAccumulator {
  elapsedSeconds: number;
  sampleCount: number;
  totalSpeedKmh: number;
  totalBrakeEvents: number;
  totalSteerAngleRad: number;
}

export function createAutoCalibrationAccumulator(): AutoCalibrationAccumulator {
  return {
    elapsedSeconds: 0,
    sampleCount: 0,
    totalSpeedKmh: 0,
    totalBrakeEvents: 0,
    totalSteerAngleRad: 0,
  };
}

export function stepAutoCalibrationAccumulator(
  acc: AutoCalibrationAccumulator,
  sample: AutoCalibrationSample,
  dt: number
): AutoCalibrationAccumulator {
  if (acc.elapsedSeconds >= 25) return acc;
  const dtc = Math.max(0, Math.min(dt, 0.05));
  acc.elapsedSeconds += dtc;
  acc.totalSpeedKmh += sample.speedKmh;
  if (sample.brakeActive) acc.totalBrakeEvents += 1;
  acc.totalSteerAngleRad += sample.absSteerAngleRad;
  acc.sampleCount += 1;
  return acc;
}

export function autoCalibrationModeFromAccumulator(
  acc: AutoCalibrationAccumulator
): AutonomyModeLabel {
  if (acc.sampleCount === 0) return 'MODE: SCENIC CRUISE';
  const avgSpeedKmh = acc.totalSpeedKmh / acc.sampleCount;
  const aggression = acc.totalSteerAngleRad / acc.sampleCount;
  const brakeRate = acc.totalBrakeEvents / acc.sampleCount;
  return resolveAutonomyMode({
    cruisePaceScore: Math.min(1, avgSpeedKmh / 110),
    hillCautionScore: Math.min(1, brakeRate * 2.5),
    steerSmoothness: Math.max(0, 1 - aggression * 1.4),
  });
}
