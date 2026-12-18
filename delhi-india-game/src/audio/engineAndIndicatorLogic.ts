import type { WeatherMode } from '../sim/vehiclePhysics';

export type TurnSignalMode = 'off' | 'left' | 'right' | 'hazard';

export interface EngineSynthProfile {
  gear: number;
  rpm: number;
  fundamentalHz: number;
  harmonicHz: number;
  subBassHz: number;
  intakeFilterHz: number;
  masterGain: number;
  harmonicGain: number;
  subBassGain: number;
}

export interface TurnSignalState {
  mode: TurnSignalMode;
  phaseStartedAtMs: number;
  lastPulseIndex: number;
  peakAbsSteerDuringSignal: number;
  segmentAtStart: string;
}

export interface TurnSignalStepResult {
  tickEdge: 'tick' | 'tock' | null;
  isFlashOn: boolean;
  leftLit: boolean;
  rightLit: boolean;
  autoCancelled: boolean;
}

export const TURN_SIGNAL_HALF_PERIOD_MS = 380; // ~79 flashes/min automotive standard

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes multi-harmonic 6-speed powertrain synthesis parameters for smooth highway driving
 * and steep Himalayan hill climbing without harsh or fatiguing frequencies.
 */
export function computeEngineSynthProfile(params: {
  speedKmh: number;
  engineLoad: number;
  gradientPct?: number;
  weatherMode?: WeatherMode;
}): EngineSynthProfile {
  const absSpeed = Math.abs(params.speedKmh);
  const load = clamp(params.engineLoad, 0, 1);
  const grade = Number.isFinite(params.gradientPct ?? 0) ? (params.gradientPct ?? 0) : 0;

  // Determine automatic gear 1..6 (downshifts earlier on steep Himalayan climbs >= 3.5%)
  const climbShiftBias = Math.max(0, grade) * 1.8;
  const effectiveSpeed = Math.max(0, absSpeed - climbShiftBias);
  let gear = 1;
  if (effectiveSpeed >= 104) gear = 6;
  else if (effectiveSpeed >= 78) gear = 5;
  else if (effectiveSpeed >= 54) gear = 4;
  else if (effectiveSpeed >= 34) gear = 3;
  else if (effectiveSpeed >= 16) gear = 2;

  const gearRanges: Array<[number, number]> = [
    [0, 26],
    [14, 48],
    [30, 72],
    [50, 96],
    [72, 122],
    [94, 165],
  ];
  const [minG, maxG] = gearRanges[gear - 1];
  const span = Math.max(12, maxG - minG);
  const inGearFrac = clamp((absSpeed - minG) / span, 0, 1);

  const idleRpm = 780;
  const baseRpm =
    absSpeed < 1.2
      ? idleRpm + load * 420
      : 1350 + inGearFrac * 3100 + load * 780 + Math.max(0, grade) * 55;
  const rpm = Math.round(clamp(baseRpm, 760, 5800));

  // 4-cylinder crank firing frequency (RPM / 60 * 2 cycles) gently scaled into warm cabin range
  const fundamentalHz = Number(((rpm / 60) * 1.85).toFixed(2));
  const harmonicHz = Number((fundamentalHz * 2.0).toFixed(2));
  const subBassHz = Number((fundamentalHz * 0.5).toFixed(2));

  const speedNorm = clamp(absSpeed / 130, 0, 1);
  const intakeFilterHz = Math.round(
    clamp(210 + (rpm - 780) * 0.16 + load * 340, 200, 1420)
  );

  const masterGain = Number(
    clamp(0.018 + speedNorm * 0.026 + load * 0.016, 0.015, 0.062).toFixed(4)
  );
  const harmonicGain = Number(
    clamp(0.008 + load * 0.015 + speedNorm * 0.01, 0.006, 0.036).toFixed(4)
  );
  const subBassGain = Number(
    clamp(0.014 + speedNorm * 0.012 + load * 0.008, 0.012, 0.034).toFixed(4)
  );

  return {
    gear,
    rpm,
    fundamentalHz,
    harmonicHz,
    subBassHz,
    intakeFilterHz,
    masterGain,
    harmonicGain,
    subBassGain,
  };
}

export function createTurnSignalState(segmentId = 'spr_gurugram'): TurnSignalState {
  return {
    mode: 'off',
    phaseStartedAtMs: 0,
    lastPulseIndex: -1,
    peakAbsSteerDuringSignal: 0,
    segmentAtStart: segmentId,
  };
}

export function toggleTurnSignalMode(
  state: TurnSignalState,
  requested: Exclude<TurnSignalMode, 'off'>,
  nowMs: number,
  currentSegmentId: string
): TurnSignalMode {
  if (state.mode === requested) {
    state.mode = 'off';
    state.lastPulseIndex = -1;
    state.peakAbsSteerDuringSignal = 0;
    return 'off';
  }
  state.mode = requested;
  state.phaseStartedAtMs = nowMs;
  state.lastPulseIndex = -1;
  state.peakAbsSteerDuringSignal = 0;
  state.segmentAtStart = currentSegmentId;
  return requested;
}

export function setTurnSignalMode(
  state: TurnSignalState,
  mode: TurnSignalMode,
  nowMs: number,
  currentSegmentId: string
): TurnSignalMode {
  if (mode === 'off') {
    state.mode = 'off';
    state.lastPulseIndex = -1;
    state.peakAbsSteerDuringSignal = 0;
    return 'off';
  }
  if (state.mode === mode) return mode;
  state.mode = mode;
  state.phaseStartedAtMs = nowMs;
  state.lastPulseIndex = -1;
  state.peakAbsSteerDuringSignal = 0;
  state.segmentAtStart = currentSegmentId;
  return mode;
}

/**
 * Steps flash cadence & emits exact relay 'tick' / 'tock' pulse edges,
 * with realistic automatic turn-signal cancel once steering straightens out after a corner.
 */
export function stepTurnSignalState(
  state: TurnSignalState,
  nowMs: number,
  steerAngleRad: number,
  currentSegmentId: string
): TurnSignalStepResult {
  if (state.mode === 'off') {
    return {
      tickEdge: null,
      isFlashOn: false,
      leftLit: false,
      rightLit: false,
      autoCancelled: false,
    };
  }

  let autoCancelled = false;
  const absSteer = Math.abs(steerAngleRad);
  if (state.mode === 'left' || state.mode === 'right') {
    if (absSteer > state.peakAbsSteerDuringSignal) {
      state.peakAbsSteerDuringSignal = absSteer;
    }
    const completedTurn =
      state.peakAbsSteerDuringSignal >= 0.085 && absSteer <= 0.025;
    const crossedSegmentAfterSteer =
      state.segmentAtStart !== currentSegmentId &&
      state.peakAbsSteerDuringSignal >= 0.03;
    if (completedTurn || crossedSegmentAfterSteer) {
      state.mode = 'off';
      state.lastPulseIndex = -1;
      state.peakAbsSteerDuringSignal = 0;
      autoCancelled = true;
      return {
        tickEdge: null,
        isFlashOn: false,
        leftLit: false,
        rightLit: false,
        autoCancelled,
      };
    }
  }

  const elapsed = Math.max(0, nowMs - state.phaseStartedAtMs);
  const pulseIdx = Math.floor(elapsed / TURN_SIGNAL_HALF_PERIOD_MS);
  const isFlashOn = pulseIdx % 2 === 0;

  let tickEdge: 'tick' | 'tock' | null = null;
  if (pulseIdx > state.lastPulseIndex) {
    state.lastPulseIndex = pulseIdx;
    tickEdge = isFlashOn ? 'tick' : 'tock';
  }

  return {
    tickEdge,
    isFlashOn,
    leftLit: isFlashOn && (state.mode === 'left' || state.mode === 'hazard'),
    rightLit: isFlashOn && (state.mode === 'right' || state.mode === 'hazard'),
    autoCancelled,
  };
}
