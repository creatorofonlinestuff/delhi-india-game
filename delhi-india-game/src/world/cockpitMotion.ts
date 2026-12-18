import type { WeatherMode } from '../sim/vehiclePhysics';
import { COCKPIT_VISUAL_CONFIG } from '../config';

export interface WiperSweepState {
  leftAngleRad: number;
  rightAngleRad: number;
  active: boolean;
}

export const WIPER_PARKED_ANGLE_RAD = COCKPIT_VISUAL_CONFIG.wipers.parkedAngleRad;
export const WIPER_PEAK_ANGLE_RAD = COCKPIT_VISUAL_CONFIG.wipers.peakAngleRad;

/**
 * Computes bottom-hinged windshield wiper arm Z-angles (in radians) from weather state & clock.
 * - `monsoon` (or active live rain): continuous rhythmic sweep across the windshield sightline.
 * - `winter`: intermittent mist-clearing sweep once every cycle window.
 * - `summer` / `golden`: cleanly parked at the lower cowl edge.
 */
export function computeWiperSweepAngles(
  weather: WeatherMode,
  nowMs: number,
  liveIsRaining = false
): WiperSweepState {
  const isRaining =
    weather === 'monsoon' || ((weather === 'live' || weather === 'auto') && liveIsRaining);
  const isFog = weather === 'winter';
  const cfg = COCKPIT_VISUAL_CONFIG.wipers;

  if (isRaining) {
    // ~1.05 sweeps/sec smooth cosine back-and-forth
    const cyclePhase = ((nowMs % cfg.rainSweepPeriodMs) / cfg.rainSweepPeriodMs) * Math.PI * 2;
    const blend = 0.5 - 0.5 * Math.cos(cyclePhase);
    const angle =
      WIPER_PARKED_ANGLE_RAD +
      (WIPER_PEAK_ANGLE_RAD - WIPER_PARKED_ANGLE_RAD) * blend;
    return {
      leftAngleRad: angle,
      rightAngleRad: angle + cfg.rightOffsetRad,
      active: true,
    };
  }

  if (isFog) {
    // Periodic mist wipe during the active window of each fog cycle
    const modMs = nowMs % cfg.fogCyclePeriodMs;
    if (modMs < cfg.fogSweepWindowMs) {
      const cyclePhase = (modMs / cfg.fogSweepWindowMs) * Math.PI * 2;
      const blend = 0.5 - 0.5 * Math.cos(cyclePhase);
      const angle =
        WIPER_PARKED_ANGLE_RAD +
        (WIPER_PEAK_ANGLE_RAD - WIPER_PARKED_ANGLE_RAD) * blend;
      return {
        leftAngleRad: angle,
        rightAngleRad: angle + cfg.rightOffsetRad,
        active: true,
      };
    }
    return {
      leftAngleRad: WIPER_PARKED_ANGLE_RAD,
      rightAngleRad: WIPER_PARKED_ANGLE_RAD,
      active: true,
    };
  }

  return {
    leftAngleRad: WIPER_PARKED_ANGLE_RAD,
    rightAngleRad: WIPER_PARKED_ANGLE_RAD,
    active: false,
  };
}

/**
 * Returns translucent glass sheen opacity for subtle cockpit windshield rain/mist overlay.
 */
export function computeWindshieldMistOpacity(
  weather: WeatherMode,
  liveIsRaining = false,
  liveMist = false,
  dewIntensity = 0,
  defrosterClearFactor = 0
): number {
  const clearScale = 1 - Math.max(0, Math.min(0.88, defrosterClearFactor * 0.88));
  const dewBoost = Math.max(0, Math.min(1, dewIntensity)) * 0.11;
  if (weather === 'monsoon' || ((weather === 'live' || weather === 'auto') && liveIsRaining)) {
    return Math.min(0.22, (0.15 + dewBoost * 0.4) * clearScale);
  }
  if (weather === 'winter' || ((weather === 'live' || weather === 'auto') && liveMist)) {
    return Math.min(0.21, (0.12 + dewBoost * 0.65) * clearScale);
  }
  return Math.min(0.16, (0.025 + dewBoost) * clearScale);
}
