import {
  airDensityKgM3,
  hydroplaningSpeedKmh,
  pacejkaForce,
  stoppingSightDistanceM,
  surfaceFrictionCoefficient,
  type PacejkaCoefficients,
} from './advancedModels';

export type MathCurveRegime = 'plains' | 'shivalik_ramp' | 'kasauli_ascent';

export interface RouteInterchangeNode {
  id: string;
  legNumber: number;
  name: string;
  highwayPair: string;
  geometryType: 'flyover_cloverleaf' | 'cloverleaf' | 'trumpet_split' | 'bypass_ramp' | 't_junction' | 'cantonment_fork';
  kmMarker: number;
  targetEntrySpeedKmh: number;
  speedWindowToleranceKmh: number;
  maxLateralG: number;
  guidanceCue: string;
}

export interface MathTelemetrySample {
  elapsedSec: number;
  cumulativeKm: number; // Strictly monotonic s(t)
  wearIndex: number; // Monotonically non-decreasing W(t)
  elevationM: number; // Piecewise linear h(s)
  gradeSlopeMPerKm: number; // dh/ds
  ambientTempC: number; // Linear lapse rate T(h)
  speedKmh: number; // Acceleration -> plateau v(t)
  brakeThermalC: number; // Thermal saturation curve
  cognitiveAlertnessPct: number; // Fatigue decay + pit-stop recovery plateau
  regime: MathCurveRegime;
  lateralG?: number; // v^2 kappa / g
  longitudinalG?: number; // Brake / engine load estimate
  frictionCircleUtil?: number; // sqrt(lat^2 + long^2) / mu
  surfaceMu?: number; // Effective tyre-road friction
  tireSlipDeg?: number; // Pacejka-inverted slip angle
  ssdM?: number; // Required stopping sight distance
  sightAvailableM?: number; // Available distance around the bend
  ssdWarning?: boolean; // SSD exceeds available sight distance
  airDensityKgM3?: number; // Altitude-corrected density
  hydroplaningKmh?: number; // Horne threshold at tyre pressure
  waterFilmMm?: number; // Monsoon water film on the road
}

/** Normalised Pacejka curve (D = 1) used inverse-solve of the slip angle. */
export const TELEMETRY_TIRE: PacejkaCoefficients = { B: 10, C: 1.4, D: 1, E: 0.9 };

/** Practical slip-angle envelope (rad) for road tyres; beyond it the tyre is saturated. */
export const TELEMETRY_MAX_SLIP_RAD = 0.2;

/**
 * Invert the monotonic low-slip branch of the Pacejka curve for the slip
 * angle needed to deliver a normalised lateral force demand (a_lat / mu g).
 * Demands beyond the practical envelope return the envelope (fully saturated).
 */
export function solveTireSlipRad(
  normalizedDemand: number,
  coeffs: PacejkaCoefficients = TELEMETRY_TIRE,
  maxSlipRad: number = TELEMETRY_MAX_SLIP_RAD
): number {
  const target = Math.max(0, Math.min(0.999, normalizedDemand));
  if (target <= 0) return 0;
  if (pacejkaForce(coeffs, maxSlipRad) <= target) return maxSlipRad;
  let lo = 0;
  let hi = maxSlipRad;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (pacejkaForce(coeffs, mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface InterchangeExecutionRecord {
  nodeId: string;
  name: string;
  status: 'pending' | 'passed_clean' | 'lateral_slip_warning';
  entrySpeedKmh: number;
  lateralG: number;
  alignedSignal: boolean;
}

export interface RouteMathInspectorState {
  samples: MathTelemetrySample[];
  cumulativeDistanceKm: number;
  cumulativeWearIndex: number;
  cognitiveAlertnessPct: number;
  thermalEquilibriumCeilingC: number;
  activeInterchange: RouteInterchangeNode | null;
  interchangeDistanceKm: number;
  interchangeRecords: InterchangeExecutionRecord[];
  rampAligned: boolean;
  hornDipperActiveUntilMs: number;
}

export const MATH_CORRIDOR_INTERCHANGES: ReadonlyArray<RouteInterchangeNode> = [
  {
    id: 'mukarba_chowk',
    legNumber: 1,
    name: 'Mukarba Chowk Interchange',
    highwayPair: 'NH-48 / UER-II → NH-44 North',
    geometryType: 'flyover_cloverleaf',
    kmMarker: 42,
    targetEntrySpeedKmh: 72,
    speedWindowToleranceKmh: 18,
    maxLateralG: 0.34,
    guidanceCue: 'Match 55→80 km/h weave speed across outer cloverleaf slip lane.',
  },
  {
    id: 'kmp_cloverleaf',
    legNumber: 2,
    name: 'KMP / EPE Cloverleaf & Murthal Pit Stop',
    highwayPair: 'KMP (WPE) ↔ NE-5 / NH-44',
    geometryType: 'cloverleaf',
    kmMarker: 101,
    targetEntrySpeedKmh: 85,
    speedWindowToleranceKmh: 20,
    maxLateralG: 0.32,
    guidanceCue: 'Merge cleanly past freight loops; optional 12s Murthal recovery stop.',
  },
  {
    id: 'zirakpur_trumpet',
    legNumber: 3,
    name: 'Zirakpur Flyover / Trumpet Split',
    highwayPair: 'NH-44 / NH-152 → NH-5 Himalayan Expy',
    geometryType: 'trumpet_split',
    kmMarker: 205,
    targetEntrySpeedKmh: 56,
    speedWindowToleranceKmh: 14,
    maxLateralG: 0.38,
    guidanceCue: 'Signal right ramp exit (100→50 km/h) before elevated NH-5 curve.',
  },
  {
    id: 'pinjore_parwanoo',
    legNumber: 4,
    name: 'Pinjore Bypass & Parwanoo Entry',
    highwayPair: 'NH-5 4-Lane Bypass → Timber Trail Switchbacks',
    geometryType: 'bypass_ramp',
    kmMarker: 230,
    targetEntrySpeedKmh: 50,
    speedWindowToleranceKmh: 14,
    maxLateralG: 0.36,
    guidanceCue: 'Begin sustained +18.5 m/km Shivalik climb; hold gear torque.',
  },
  {
    id: 'dharampur_t_junction',
    legNumber: 5,
    name: 'Dharampur T-Junction Link',
    highwayPair: 'NH-5 (Shimla) → Kasauli / Garkhal Ridge Road',
    geometryType: 't_junction',
    kmMarker: 252,
    targetEntrySpeedKmh: 38,
    speedWindowToleranceKmh: 12,
    maxLateralG: 0.40,
    guidanceCue: 'Flash dipper / horn before blind cut-rock cliff hairpins (+22.3 m/km).',
  },
  {
    id: 'garkhal_sunset_ridge',
    legNumber: 6,
    name: 'Garkhal Fork → Kasauli Cantt Crest',
    highwayPair: 'Cantonment Zone → Sunset Ridge (1,927 m)',
    geometryType: 'cantonment_fork',
    kmMarker: 285,
    targetEntrySpeedKmh: 28,
    speedWindowToleranceKmh: 12,
    maxLateralG: 0.30,
    guidanceCue: 'Zero-horn pine corridor; decelerate smoothly to terminal plateau.',
  },
];

/**
 * Piecewise linear constant-rate-of-change elevation profile h(s) across the 285 km reference arc:
 * - Plains Corridor (0..205 km): +0.507 m/km (216 m -> 320 m)
 * - Shivalik Foothill Ramp (205..252 km): +18.51 m/km (320 m -> 1,190 m)
 * - Kasauli Ridge Ascent (252..285 km): +22.33 m/km (1,190 m -> 1,927 m)
 */
export function evaluatePiecewiseElevationM(kmInput: number): {
  elevationM: number;
  slopeMPerKm: number;
  regime: MathCurveRegime;
} {
  const km = Math.max(0, Math.min(285, Number.isFinite(kmInput) ? kmInput : 0));
  if (km <= 205) {
    const slope = (320 - 216) / 205; // +0.5073 m/km
    return {
      elevationM: Number((216 + km * slope).toFixed(1)),
      slopeMPerKm: Number(slope.toFixed(2)),
      regime: 'plains',
    };
  }
  if (km <= 252) {
    const slope = (1190 - 320) / (252 - 205); // +18.51 m/km
    return {
      elevationM: Number((320 + (km - 205) * slope).toFixed(1)),
      slopeMPerKm: Number(slope.toFixed(2)),
      regime: 'shivalik_ramp',
    };
  }
  const slope = (1927 - 1190) / (285 - 252); // +22.33 m/km
  return {
    elevationM: Number((1190 + (km - 252) * slope).toFixed(1)),
    slopeMPerKm: Number(slope.toFixed(2)),
    regime: 'kasauli_ascent',
  };
}

/**
 * Standard tropospheric temperature lapse rate T(h): dT/dh = -6.5 C per 1,000 m.
 * Starts at 34.0 C at Gurugram (216 m ASL) and drops linearly to ~22.9 C at Kasauli (1,927 m).
 */
export function evaluateLapseTemperatureC(elevationM: number, baseTempAt216M = 34.0): number {
  const deltaElevM = Math.max(-100, elevationM - 216);
  return Number((baseTempAt216M - (deltaElevM / 1000) * 6.5).toFixed(1));
}

/**
 * Exponential plateau / saturation helper: f(x) = base + (ceiling - base) * (1 - e^{-k * x})
 */
export function evaluatePlateauSaturation(
  current: number,
  ceiling: number,
  rateK: number,
  dt: number
): number {
  const safeDt = Math.max(0, dt);
  if (safeDt <= 0) return current;
  const alpha = 1 - Math.exp(-Math.max(0, rateK) * safeDt);
  return current + (ceiling - current) * alpha;
}

export function createInitialRouteMathState(): RouteMathInspectorState {
  return {
    samples: [],
    cumulativeDistanceKm: 0,
    cumulativeWearIndex: 0,
    cognitiveAlertnessPct: 100,
    thermalEquilibriumCeilingC: 520,
    activeInterchange: MATH_CORRIDOR_INTERCHANGES[0],
    interchangeDistanceKm: MATH_CORRIDOR_INTERCHANGES[0].kmMarker,
    interchangeRecords: MATH_CORRIDOR_INTERCHANGES.map((node) => ({
      nodeId: node.id,
      name: node.name,
      status: 'pending',
      entrySpeedKmh: 0,
      lateralG: 0,
      alignedSignal: false,
    })),
    rampAligned: false,
    hornDipperActiveUntilMs: 0,
  };
}

/**
 * Updates strictly monotonic distance s(t) & wear W(t), asymptotic thermal & cognitive alertness curves,
 * and interchange execution scoring.
 */
export function stepRouteMathInspector(
  prev: RouteMathInspectorState,
  params: {
    dt: number;
    elapsedSec: number;
    speedKmh: number;
    brakeLoad: number;
    engineLoad: number;
    brakeTempC: number;
    curvatureAbs: number;
    realElevationM?: number;
    pitStopRecovering?: boolean;
    waterFilmMm?: number;
    tirePressureKpa?: number;
  }
): RouteMathInspectorState {
  const dt = Math.max(0, Math.min(0.25, params.dt));
  const absSpeedKmh = Math.max(0, Math.abs(params.speedKmh));
  // Calibrated 285 km reference pace progress (strictly monotonic: ds/dt >= 0)
  const deltaKm = (absSpeedKmh * dt) / 145; // scales realistic cruise into 6.5m telemetry window cleanly
  const cumulativeDistanceKm = Number((prev.cumulativeDistanceKm + Math.max(0, deltaKm)).toFixed(4));
  const mathKm = Math.min(285, cumulativeDistanceKm);

  // Monotonically non-decreasing wear integral W(t)
  const thermalStress = Math.max(0, (params.brakeTempC - 65) / 340);
  const lateralLoad = Math.min(1.5, Math.abs(params.curvatureAbs) * (absSpeedKmh / 3.6) ** 2 / 9.81);
  const wearRate =
    (absSpeedKmh > 1 ? 0.012 : 0) +
    Math.max(0, params.brakeLoad) * 0.14 +
    Math.max(0, params.engineLoad) * 0.05 +
    thermalStress * 0.08 +
    lateralLoad * 0.06;
  const cumulativeWearIndex = Number(
    (prev.cumulativeWearIndex + Math.max(0, wearRate) * dt).toFixed(4)
  );

  // Cognitive alertness: gentle steady fatigue while driving, rapid asymptotic recovery toward 100% during pit stop
  let cognitiveAlertnessPct = prev.cognitiveAlertnessPct;
  if (params.pitStopRecovering) {
    cognitiveAlertnessPct = evaluatePlateauSaturation(cognitiveAlertnessPct, 100, 0.45, dt);
  } else if (absSpeedKmh > 5) {
    cognitiveAlertnessPct = Math.max(48, cognitiveAlertnessPct - 0.14 * dt);
  }

  const piece = evaluatePiecewiseElevationM(mathKm);
  const effectiveElevM =
    typeof params.realElevationM === 'number' && Number.isFinite(params.realElevationM)
      ? params.realElevationM
      : piece.elevationM;
  const ambientTempC = evaluateLapseTemperatureC(effectiveElevM);

  // Active upcoming interchange + execution scoring
  let activeInterchange: RouteInterchangeNode | null = null;
  let interchangeDistanceKm = 0;
  const interchangeRecords = prev.interchangeRecords.map((rec) => ({ ...rec }));

  for (let i = 0; i < MATH_CORRIDOR_INTERCHANGES.length; i++) {
    const node = MATH_CORRIDOR_INTERCHANGES[i];
    const rec = interchangeRecords[i];
    if (rec.status === 'pending' && mathKm >= node.kmMarker) {
      const speedDiff = Math.abs(absSpeedKmh - node.targetEntrySpeedKmh);
      const slipWarn = speedDiff > node.speedWindowToleranceKmh * 1.4 || lateralLoad > node.maxLateralG;
      rec.status = slipWarn ? 'lateral_slip_warning' : 'passed_clean';
      rec.entrySpeedKmh = Math.round(absSpeedKmh);
      rec.lateralG = Number(lateralLoad.toFixed(2));
      rec.alignedSignal = prev.rampAligned;
    }
    if (!activeInterchange && mathKm < node.kmMarker) {
      activeInterchange = node;
      interchangeDistanceKm = Number(Math.max(0, node.kmMarker - mathKm).toFixed(1));
    }
  }

  // Engineering telemetry: friction circle, Pacejka slip, monsoon grip,
  // hydroplaning threshold, altitude density and stopping sight distance.
  const waterFilmMm = Math.max(0, params.waterFilmMm ?? 0);
  const surfaceMu = surfaceFrictionCoefficient(0.85, waterFilmMm > 0.5 ? 'wet_asphalt' : 'asphalt', waterFilmMm);
  const longitudinalG = Math.max(
    -1.2,
    Math.min(1.2, -Math.max(0, params.brakeLoad) * 0.55 + Math.max(0, params.engineLoad) * 0.18)
  );
  const frictionCircleUtil = Math.min(
    1.6,
    Math.hypot(lateralLoad, longitudinalG) / Math.max(0.05, surfaceMu)
  );
  const tireSlipDeg = Number(((solveTireSlipRad(lateralLoad / Math.max(0.05, surfaceMu)) * 180) / Math.PI).toFixed(2));
  const gradePct = piece.slopeMPerKm / 10;
  const ssdM = stoppingSightDistanceM(absSpeedKmh, 1.2, surfaceMu * 0.72, gradePct);
  // Available sight distance: half the arc of the bend before the inner cut
  // slope blocks the line of sight, capped by the open corridor length.
  const sightAvailableM =
    params.curvatureAbs > 1e-5 ? Math.min(160, (Math.PI / params.curvatureAbs) * 0.35) : 220;
  const airDensity = airDensityKgM3(effectiveElevM);
  const hydroplaningKmh = hydroplaningSpeedKmh(params.tirePressureKpa ?? 220);

  const nextSamples = prev.samples;
  const lastSample = nextSamples[nextSamples.length - 1];
  let updatedSamples = nextSamples;
  if (!lastSample || params.elapsedSec - lastSample.elapsedSec >= 0.75) {
    const sample: MathTelemetrySample = {
      elapsedSec: Number(params.elapsedSec.toFixed(1)),
      cumulativeKm: Number(cumulativeDistanceKm.toFixed(2)),
      wearIndex: Number(cumulativeWearIndex.toFixed(2)),
      elevationM: Math.round(effectiveElevM),
      gradeSlopeMPerKm: piece.slopeMPerKm,
      ambientTempC,
      speedKmh: Math.round(absSpeedKmh),
      brakeThermalC: Math.round(params.brakeTempC),
      cognitiveAlertnessPct: Number(cognitiveAlertnessPct.toFixed(1)),
      regime: piece.regime,
      lateralG: Number(lateralLoad.toFixed(3)),
      longitudinalG: Number(longitudinalG.toFixed(3)),
      frictionCircleUtil: Number(frictionCircleUtil.toFixed(3)),
      surfaceMu: Number(surfaceMu.toFixed(3)),
      tireSlipDeg,
      ssdM: Math.round(ssdM),
      sightAvailableM: Math.round(sightAvailableM),
      ssdWarning: ssdM > sightAvailableM,
      airDensityKgM3: Number(airDensity.toFixed(4)),
      hydroplaningKmh: Math.round(hydroplaningKmh),
      waterFilmMm: Number(waterFilmMm.toFixed(2)),
    };
    updatedSamples = [...nextSamples.slice(-59), sample];
  }

  return {
    ...prev,
    samples: updatedSamples,
    cumulativeDistanceKm,
    cumulativeWearIndex,
    cognitiveAlertnessPct: Number(cognitiveAlertnessPct.toFixed(1)),
    activeInterchange,
    interchangeDistanceKm,
    interchangeRecords,
    rampAligned:
      activeInterchange && interchangeDistanceKm > 0.2 && interchangeDistanceKm < 12
        ? prev.rampAligned
        : false,
  };
}

/**
 * Generates exportable Markdown mathematical & interchange debrief summary.
 */
export function buildTelemetryMarkdownDebrief(state: RouteMathInspectorState): string {
  const cleanCount = state.interchangeRecords.filter((r) => r.status === 'passed_clean').length;
  const totalCount = state.interchangeRecords.length;
  const latest = state.samples[state.samples.length - 1];
  const lines = [
    '# NH-48 → NH-44 → NH-5 Mathematical Telemetry Debrief',
    '',
    `- **Monotonic Distance s(t):** ${state.cumulativeDistanceKm.toFixed(2)} km`,
    `- **Cumulative Mechanical Wear W(t):** ${state.cumulativeWearIndex.toFixed(2)}`,
    `- **Cognitive Alertness:** ${state.cognitiveAlertnessPct.toFixed(1)}%`,
    `- **Elevation & Temperature:** ${latest ? `${latest.elevationM} m ASL (${latest.ambientTempC}°C, dh/ds=${latest.gradeSlopeMPerKm} m/km)` : '216 m ASL (34.0°C)'}`,
    `- **Interchange Execution Score:** ${cleanCount} / ${totalCount} clean merges`,
    '',
    '## Highway Interchange Log',
    ...state.interchangeRecords.map(
      (r) =>
        `- **${r.name}:** ${r.status.toUpperCase()} · Entry ${r.entrySpeedKmh} km/h · Lateral ${r.lateralG}g · Signal ${r.alignedSignal ? 'Aligned' : 'Unflagged'}`
    ),
  ];
  return lines.join('\n');
}
