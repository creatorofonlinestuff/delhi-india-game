/**
 * Dynamic Himalayan weather, time-of-day and headlight-optics state machine.
 *
 * Blends five continuous phase weights (golden dawn, crisp afternoon, monsoon
 * mist, mountain twilight, mountain night) instead of hard-switching presets,
 * then derives wiper cadence, Horne hydroplaning grip loss, dual-beam headlight
 * throw and the night-glow levels used by the Parwanoo cable cars, dhaba string
 * lights and hairpin chevrons. Pure and deterministic for unit tests.
 */
import {
  headlightEffectiveRangeM,
  hydroplaningSpeedKmh,
  surfaceFrictionCoefficient,
  waterFilmDepthMm,
} from './advancedModels';

export type HimalayanPhase =
  | 'golden_dawn'
  | 'crisp_afternoon'
  | 'monsoon_mist'
  | 'mountain_twilight'
  | 'mountain_night';

export const HIMALAYAN_PHASES: readonly HimalayanPhase[] = [
  'golden_dawn',
  'crisp_afternoon',
  'monsoon_mist',
  'mountain_twilight',
  'mountain_night',
];

export interface HimalayanConditionInput {
  hours: number;
  /** 0..1 rain intensity (live API, monsoon preset or micro-climate). */
  rainIntensity?: number;
  /** 0..1 volumetric mist band strength. */
  mistBandStrength?: number;
  speedKmh?: number;
  altitudeM?: number;
}

export interface HimalayanWiperState {
  mode: 'parked' | 'intermittent' | 'fast';
  sweepsPerMinute: number;
  bladeAngleRad: number;
}

export interface HimalayanHeadlightOptics {
  mode: 'off' | 'low' | 'high';
  intensityCd: number;
  colorTempK: number;
  effectiveRangeM: number;
  dualBeamSeparationM: number;
  glareCutoffDeg: number;
  volumetricConeOpacity: number;
}

export interface HimalayanGripState {
  muScale: number;
  waterFilmMm: number;
  hydroplaningRisk: number;
  wetAsphaltSpecular: number;
}

export interface HimalayanNightGlow {
  cableCarCabins: number;
  dhabaStringLights: number;
  chevronMarkers: number;
}

export interface HimalayanConditionState {
  phase: HimalayanPhase;
  label: string;
  hours: number;
  phaseWeights: Record<HimalayanPhase, number>;
  wiper: HimalayanWiperState;
  headlight: HimalayanHeadlightOptics;
  grip: HimalayanGripState;
  nightGlow: HimalayanNightGlow;
}

const PHASE_ANCHOR_HOURS: Record<Exclude<HimalayanPhase, 'monsoon_mist'>, number> = {
  golden_dawn: 6.6,
  crisp_afternoon: 13.0,
  mountain_twilight: 18.3,
  mountain_night: 22.8,
};

const PHASE_LABELS: Record<HimalayanPhase, string> = {
  golden_dawn: 'Golden-Hour Dawn · warm rim light on the ridge',
  crisp_afternoon: 'Crisp Afternoon · deep blue Shivalik visibility',
  monsoon_mist: 'Monsoon Mist & Rain · wet asphalt, low cloud',
  mountain_twilight: 'Mountain Twilight · headlights rising',
  mountain_night: 'Mountain Night · dual-beam and glowing cabins',
};

const PARKED_WIPER_ANGLE_RAD = 0.22;
const PEAK_WIPER_ANGLE_RAD = 1.17;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function normalizeHours(hours: number): number {
  if (!Number.isFinite(hours)) return 12;
  const mod = hours % 24;
  return mod < 0 ? mod + 24 : mod;
}

function circularHourDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

/**
 * Gaussian phase weights around diurnal anchors plus a weather-driven monsoon
 * weight. Weights are normalized to sum to 1 so the renderer can crossfade.
 */
export function computeHimalayanPhaseWeights(
  hours: number,
  rainIntensity = 0,
  mistBandStrength = 0
): Record<HimalayanPhase, number> {
  const h = normalizeHours(hours);
  const sigma = 2.35;
  const raw: Record<HimalayanPhase, number> = {
    golden_dawn: 0,
    crisp_afternoon: 0,
    monsoon_mist: 0,
    mountain_twilight: 0,
    mountain_night: 0,
  };
  for (const phase of Object.keys(PHASE_ANCHOR_HOURS) as Array<
    Exclude<HimalayanPhase, 'monsoon_mist'>
  >) {
    const d = circularHourDistance(h, PHASE_ANCHOR_HOURS[phase]);
    raw[phase] = Math.exp(-(d * d) / (2 * sigma * sigma));
  }
  raw.monsoon_mist =
    clamp01(rainIntensity) * 1.35 + clamp01(mistBandStrength) * 0.55;
  const total = HIMALAYAN_PHASES.reduce((sum, phase) => sum + raw[phase], 0) || 1;
  for (const phase of HIMALAYAN_PHASES) raw[phase] = round3(raw[phase] / total);
  return raw;
}

export function classifyHimalayanPhase(
  hours: number,
  rainIntensity = 0,
  mistBandStrength = 0
): HimalayanPhase {
  if (clamp01(rainIntensity) >= 0.22 || clamp01(mistBandStrength) >= 0.72) {
    return 'monsoon_mist';
  }
  const weights = computeHimalayanPhaseWeights(hours, rainIntensity, mistBandStrength);
  let best: HimalayanPhase = 'crisp_afternoon';
  for (const phase of HIMALAYAN_PHASES) {
    if (phase === 'monsoon_mist') continue;
    if (weights[phase] > weights[best]) best = phase;
  }
  return best;
}

export function computeWiperCadence(
  rainIntensity: number,
  speedKmh = 0
): HimalayanWiperState {
  const rain = clamp01(rainIntensity);
  const mode: HimalayanWiperState['mode'] =
    rain <= 0.02 ? 'parked' : rain < 0.45 ? 'intermittent' : 'fast';
  if (mode === 'parked') {
    return { mode, sweepsPerMinute: 0, bladeAngleRad: PARKED_WIPER_ANGLE_RAD };
  }
  const sweepsPerMinute = Math.round(
    (mode === 'intermittent' ? 16 : 62) + rain * 44 + clamp(speedKmh, 0, 180) * 0.08
  );
  return {
    mode,
    sweepsPerMinute,
    bladeAngleRad: round3(
      PARKED_WIPER_ANGLE_RAD +
        (PEAK_WIPER_ANGLE_RAD - PARKED_WIPER_ANGLE_RAD) * (0.35 + rain * 0.55)
    ),
  };
}

/** Continuous blade sweep for a given cadence and wall clock (ms). */
export function wiperBladeAngleRad(sweepsPerMinute: number, nowMs: number): number {
  if (!(sweepsPerMinute > 0)) return PARKED_WIPER_ANGLE_RAD;
  const cycle = ((nowMs / 1000) * (sweepsPerMinute / 60)) % 1;
  const blend = 0.5 - 0.5 * Math.cos(cycle * Math.PI * 2);
  return (
    PARKED_WIPER_ANGLE_RAD +
    (PEAK_WIPER_ANGLE_RAD - PARKED_WIPER_ANGLE_RAD) * blend
  );
}

/**
 * Horne hydroplaning threshold plus a dynamic water-film depth from rain,
 * cross-slope drainage and exposure time. The returned muScale multiplies the
 * base tire friction so the vehicle physics feels the monsoon grip drop.
 */
export function computeHydroplaningGrip(
  speedKmh: number,
  rainIntensity: number,
  tirePressureKpa = 220,
  crossSlopeDeg = 3
): HimalayanGripState {
  const rain = clamp01(rainIntensity);
  if (rain <= 0.02) {
    return { muScale: 1, waterFilmMm: 0, hydroplaningRisk: 0, wetAsphaltSpecular: 0 };
  }
  const rainfallMmH = rain * 28;
  const waterFilm = waterFilmDepthMm(rainfallMmH, 2.4, crossSlopeDeg);
  const threshold = hydroplaningSpeedKmh(tirePressureKpa);
  const overThreshold = Math.max(0, Math.abs(speedKmh) - threshold * 0.72);
  const risk = clamp01(
    (overThreshold / Math.max(12, threshold * 0.55)) *
      clamp01(waterFilm / 0.55 + 0.18) *
      (0.45 + rain * 0.55)
  );
  const wetMu = surfaceFrictionCoefficient(1, 'wet_asphalt', waterFilm);
  const muScale = clamp(wetMu * (1 - risk * 0.3), 0.48, 1);
  return {
    muScale: round3(muScale),
    waterFilmMm: round3(waterFilm),
    hydroplaningRisk: round3(risk),
    wetAsphaltSpecular: round3(clamp01(rain * 0.72 + waterFilm / 1.4)),
  };
}

/**
 * Dual-beam headlight optics: beam mode by darkness, warm color temperature in
 * mist/night, and effective throw from the inverse-square + fog-scattering model.
 */
export function computeHeadlightOptics(
  phase: HimalayanPhase,
  mistBandStrength = 0
): HimalayanHeadlightOptics {
  const mist = clamp01(mistBandStrength);
  const darkness: Record<HimalayanPhase, number> = {
    golden_dawn: 0.24,
    crisp_afternoon: 0,
    monsoon_mist: 0.46,
    mountain_twilight: 0.68,
    mountain_night: 1,
  };
  const dark = darkness[phase];
  const mode: HimalayanHeadlightOptics['mode'] =
    dark >= 0.35 ? (mist > 0.55 ? 'low' : 'high') : dark > 0.08 ? 'low' : 'off';
  const intensityCd = mode === 'off' ? 0 : mode === 'high' ? 42000 : 19000;
  const fogSigma = mist * 0.004;
  const effectiveRangeM =
    mode === 'off'
      ? 0
      : Math.round(
          headlightEffectiveRangeM(intensityCd, mode === 'high' ? 0.9 : 1.6, fogSigma)
        );
  return {
    mode,
    intensityCd,
    colorTempK: Math.round(3050 + (1 - dark) * 1350),
    effectiveRangeM,
    dualBeamSeparationM: 1.42,
    glareCutoffDeg: mode === 'high' ? -0.3 : mode === 'low' ? -1.2 : 0,
    volumetricConeOpacity: round3(
      mode === 'off' ? 0 : (mode === 'high' ? 0.14 : 0.1) * (0.55 + mist * 0.9)
    ),
  };
}

/**
 * Emissive levels for the night set-dressing: Parwanoo cable-car cabins, warm
 * dhaba string lights and retro-reflective chevron hairpin markers.
 */
export function computeNightGlowLevels(
  phase: HimalayanPhase,
  mistBandStrength = 0
): HimalayanNightGlow {
  const mist = clamp01(mistBandStrength);
  const darkness: Record<HimalayanPhase, number> = {
    golden_dawn: 0.18,
    crisp_afternoon: 0,
    monsoon_mist: 0.5,
    mountain_twilight: 0.64,
    mountain_night: 1,
  };
  const d = darkness[phase];
  return {
    cableCarCabins: round3(clamp01(d * 1.08 + mist * 0.08)),
    dhabaStringLights: round3(clamp01(d * 0.95 + mist * 0.05)),
    chevronMarkers: round3(clamp01(d * 0.88 + mist * 0.26)),
  };
}

export function evaluateHimalayanConditions(
  input: HimalayanConditionInput
): HimalayanConditionState {
  const hours = normalizeHours(input.hours);
  const rain = clamp01(input.rainIntensity ?? 0);
  const mist = clamp01(input.mistBandStrength ?? 0);
  const phase = classifyHimalayanPhase(hours, rain, mist);
  return {
    phase,
    label: PHASE_LABELS[phase],
    hours,
    phaseWeights: computeHimalayanPhaseWeights(hours, rain, mist),
    wiper: computeWiperCadence(rain, input.speedKmh ?? 0),
    headlight: computeHeadlightOptics(phase, mist),
    grip: computeHydroplaningGrip(input.speedKmh ?? 0, rain),
    nightGlow: computeNightGlowLevels(phase, mist),
  };
}
