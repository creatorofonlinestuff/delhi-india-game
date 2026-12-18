import { DRIVE_PACING_CONFIG } from '../config';
import {
  PlayerVehicleState,
  TrafficVehicleState,
  WeatherMode,
} from '../sim/vehiclePhysics';
import {
  SELECTABLE_DESTINATIONS,
  SelectableDestinationId,
} from '../world/routeGraph';
import { computeBrakeFadeFactor } from '../sim/mathModels';
import type { LiveShivalikWeather } from '../world/weatherState';

export type DockWeatherLabel = 'Auto' | 'Clear' | 'Rain' | 'Fog' | 'Live';

export interface WeatherCycleResult {
  weather: WeatherMode;
  label: DockWeatherLabel;
  toast: string;
}

export type HazardKind = 'roadwork' | 'cattle' | 'slow_vehicle';

export interface ActiveHighwayHazard {
  id: string;
  kind: HazardKind;
  badge: string;
  title: string;
  detail: string;
  distanceM: number;
  severity: 'warn' | 'alert';
}

export interface StaticHazardZone {
  id: string;
  segmentId: string;
  t: number;
  kind: 'roadwork' | 'cattle';
  badge: string;
  title: string;
  detail: string;
}

export interface CorridorCheckpoint {
  id: string;
  label: string;
  segmentIds: string[];
  kmMark: number;
}

export interface CheckpointProgress {
  activeIndex: number;
  totalCheckpoints: number;
  currentLabel: string;
  nextLabel: string;
  pct: number;
}

export const CORRIDOR_CHECKPOINTS: CorridorCheckpoint[] = [
  { id: 'white_bldg', label: 'Tata Primanti', segmentIds: ['spr_gurugram'], kmMark: 0 },
  { id: 'dwarka', label: 'Dwarka Expy', segmentIds: ['dwarka_expy'], kmMark: 29 },
  { id: 'uer2', label: 'UER II', segmentIds: ['uer_ii', 'uer_nh9_connector'], kmMark: 67 },
  { id: 'kmp', label: 'KMP Expy', segmentIds: ['nh9_to_kmp', 'delhi_katra_spur', 'kgp_uttarakhand'], kmMark: 101 },
  { id: 'ne5_152d', label: 'NE-5 / 152D', segmentIds: ['delhi_katra_trans_haryana', 'trans_haryana_north', 'gt_road_north'], kmMark: 265 },
  { id: 'saha', label: 'Saha NH-152', segmentIds: ['nh152_saha_road'], kmMark: 310 },
  {
    id: 'chandigarh',
    label: 'Chandigarh 17',
    segmentIds: ['chandigarh_dakshin_marg', 'chandigarh_himalaya_marg', 'chandigarh_jan_marg', 'chandigarh_madhya_marg', 'zirakpur_chd_border'],
    kmMark: 346,
  },
  { id: 'parwanoo', label: 'Pinjore · NH-5', segmentIds: ['pinjore_nh5', 'himalayan_expy_dharampur'], kmMark: 364 },
  { id: 'kumarhatti', label: 'Kumarhatti', segmentIds: ['kumarhatti_nahan_joharji', 'kasauli_old_mall'], kmMark: 376 },
  { id: 'tata_myst', label: 'Tata Myst', segmentIds: ['joharji_tata_myst'], kmMark: 400 },
];

export const STATIC_HAZARD_ZONES: StaticHazardZone[] = [
  {
    id: 'haz_uer_roadwork',
    segmentId: 'uer_ii',
    t: 0.48,
    kind: 'roadwork',
    badge: 'ROAD WORK',
    title: 'NHAI Lane Work Ahead',
    detail: 'Right shoulder milled — taper speed to 60 km/h',
  },
  {
    id: 'haz_kmp_work',
    segmentId: 'nh9_to_kmp',
    t: 0.68,
    kind: 'roadwork',
    badge: 'ROAD WORK',
    title: 'KMP Deck Resurfacing',
    detail: 'Cones & reflective drums on slow lane — keep center',
  },
  {
    id: 'haz_gt_cattle',
    segmentId: 'gt_road_north',
    t: 0.42,
    kind: 'cattle',
    badge: 'CATTLE ZONE',
    title: 'Cattle Crossing Alert',
    detail: 'Village median cut near Karnal–Ambala stretch',
  },
  {
    id: 'haz_saha_cattle',
    segmentId: 'nh152_saha_road',
    t: 0.36,
    kind: 'cattle',
    badge: 'CATTLE ZONE',
    title: 'Stray Cattle Caution',
    detail: 'Unfenced rural culvert ahead — watch left shoulder',
  },
  {
    id: 'haz_nh5_slide',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.58,
    kind: 'roadwork',
    badge: 'HILL WORK',
    title: 'Slope Netting & Barricades',
    detail: 'Single-lane parapet repair past Timber Trail',
  },
];

export interface RouteLegSummary {
  id: string;
  label: string;
  km: number;
  estimatedRealMin: number;
  highlight: string;
}

export interface TripSummaryData {
  totalDistanceKm: number;
  drivenDistanceKm: number;
  remainingKm: number;
  aerialCorridorKm: number;
  progressPct: number;
  estimatedCompressedMinutes: number;
  estimatedCompressedSeconds: number;
  estimatedCompressedLabel: string;
  estimatedRealHighwayLabel: string;
  elapsedTimeLabel: string;
  remainingEtaLabel: string;
  directionLabel: string;
  routeLegs: RouteLegSummary[];
}

export const TOTAL_CORRIDOR_DISTANCE_KM = DRIVE_PACING_CONFIG.totalCorridorDistanceKm;
export const AERIAL_CORRIDOR_KM = DRIVE_PACING_CONFIG.aerialCorridorKm;
export const ESTIMATED_COMPRESSED_SECONDS_TOTAL = DRIVE_PACING_CONFIG.targetDriveSecondsTotal; // 6m 30s (6–7 min target)
export const ESTIMATED_REAL_HIGHWAY_MINUTES = DRIVE_PACING_CONFIG.estimatedRealHighwayMinutes; // ~7h 15m real-world Primanti -> Tata Myst

export const ROUTE_LEG_SUMMARIES: RouteLegSummary[] = [
  {
    id: 'ncr_urban',
    label: 'Tata Primanti (Gurugram) · SPR → Dwarka Expy → UER II',
    km: 34,
    estimatedRealMin: 45,
    highlight: 'Sector 72 Start · 30m to UER II + 15m (12 km) Outer Ring',
  },
  {
    id: 'ncr_ring',
    label: 'NH-9 Connector (5m) → NH-9 (15m) → KMP Expy (10m)',
    km: 67,
    estimatedRealMin: 45,
    highlight: 'Asaudha Cloverleaf · Swept Double-Y Lights · EXIT E-09',
  },
  {
    id: 'haryana_expy',
    label: 'Delhi–Katra NE-5 (42m) → Trans-Haryana NH-152D (40m)',
    km: 164,
    estimatedRealMin: 125,
    highlight: '125 km/h Greenfield Corridor · RE-Wall Overpasses · Paddles',
  },
  {
    id: 'chd_gateway',
    label: 'NH-152 Ismailabad–Saha (55m) → Zirakpur / Chandigarh Grid (40m)',
    km: 81,
    estimatedRealMin: 110,
    highlight: 'Dakshin, Himalaya, Jan & Madhya Marg · Sector 17 Free Explore',
  },
  {
    id: 'shivalik_climb',
    label: 'Pinjore NH-5 (20m) → Dharampur–Kumarhatti (35m) → Tata Myst',
    km: 54,
    estimatedRealMin: 110,
    highlight: 'Pinjore Gardens · Timber Trail · Steep Chir Pine Ascent',
  },
];

export function formatDurationCompact(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export function formatMinutesAsHoursMins(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const hrs = Math.floor(m / 60);
  const mins = m % 60;
  if (hrs <= 0) return `${mins} min`;
  return `${hrs} hr ${mins.toString().padStart(2, '0')} min`;
}

export function getDockWeatherLabel(
  weather: WeatherMode,
  liveWeather?: LiveShivalikWeather | null
): DockWeatherLabel {
  if (weather === 'auto') {
    return 'Auto';
  }
  if (weather === 'live') {
    if (liveWeather && (liveWeather.rainMm >= 0.15 || liveWeather.weatherCode >= 51)) {
      return 'Rain';
    }
    if (liveWeather && liveWeather.visibilityM < 3200) {
      return 'Fog';
    }
    return 'Clear';
  }
  if (weather === 'monsoon') return 'Rain';
  if (weather === 'winter') return 'Fog';
  return 'Clear';
}

/**
 * Cycles the dock quick weather toggle cleanly between Clear -> Rain -> Fog -> Clear.
 */
export function getNextDockWeatherState(current: WeatherMode): WeatherCycleResult {
  if (current === 'auto') {
    return {
      weather: 'summer',
      label: 'Clear',
      toast: 'Weather: Clear (Sunny Plains & Crisp Himalayan Peaks)',
    };
  }
  if (current === 'summer' || current === 'golden' || current === 'live') {
    return {
      weather: 'monsoon',
      label: 'Rain',
      toast: 'Weather: Rain (Monsoon Downpour & Shivalik Mist)',
    };
  }
  if (current === 'monsoon') {
    return {
      weather: 'winter',
      label: 'Fog',
      toast: 'Weather: Fog (Winter Hill Mist & Reduced Visibility)',
    };
  }
  return {
    weather: 'summer',
    label: 'Clear',
    toast: 'Weather: Clear (Sunny Plains & Crisp Himalayan Peaks)',
  };
}

export function computeCheckpointProgress(
  segmentId: string,
  t: number,
  tripDirection: 1 | -1
): CheckpointProgress {
  const foundIdx = CORRIDOR_CHECKPOINTS.findIndex((cp) => cp.segmentIds.includes(segmentId));
  const activeIndex = foundIdx >= 0 ? foundIdx : 0;
  const current = CORRIDOR_CHECKPOINTS[activeIndex];
  const nextIdx =
    tripDirection === 1
      ? Math.min(CORRIDOR_CHECKPOINTS.length - 1, activeIndex + 1)
      : Math.max(0, activeIndex - 1);
  const nextLabel =
    nextIdx === activeIndex ? 'Destination Reached' : CORRIDOR_CHECKPOINTS[nextIdx].label;

  const totalCheckpoints = CORRIDOR_CHECKPOINTS.length;
  const rawProgress = (activeIndex + Math.max(0, Math.min(1, t)) * 0.85) / (totalCheckpoints - 1);
  const pct =
    tripDirection === 1
      ? Math.min(100, Math.max(2, Math.round(rawProgress * 100)))
      : Math.min(100, Math.max(2, Math.round((1 - rawProgress) * 100)));

  return {
    activeIndex,
    totalCheckpoints,
    currentLabel: current.label,
    nextLabel,
    pct,
  };
}

export function evaluateActiveHazard(
  player: Pick<PlayerVehicleState, 'segmentId' | 's' | 'tripDirection' | 'speedKmh'>,
  segmentWorldLength: number,
  traffic: ReadonlyArray<Pick<TrafficVehicleState, 'id' | 'segmentId' | 's' | 'direction' | 'targetSpeedKmh' | 'kind'>>
): ActiveHighwayHazard | null {
  let closest: ActiveHighwayHazard | null = null;

  // 1. Check static authored NHAI roadworks and cattle crossing zones ahead within 240m
  for (const zone of STATIC_HAZARD_ZONES) {
    if (zone.segmentId !== player.segmentId) continue;
    const zoneS = zone.t * segmentWorldLength;
    const deltaS = (zoneS - player.s) * player.tripDirection;
    if (deltaS >= -22 && deltaS <= 220) {
      const dist = Math.max(5, Math.round(deltaS));
      closest = {
        id: zone.id,
        kind: zone.kind,
        badge: zone.badge,
        title: zone.title,
        detail: zone.detail,
        distanceM: dist,
        severity: dist < 95 ? 'alert' : 'warn',
      };
      break;
    }
  }

  // 2. Check slow-moving trucks, Tata Aces, or auto-rickshaws ahead in the travel direction
  for (const v of traffic) {
    if (v.segmentId !== player.segmentId || v.direction !== player.tripDirection) continue;
    const aheadM = (v.s - player.s) * player.tripDirection;
    const isSlowType = v.kind === 'truck' || v.kind === 'tata_ace' || v.kind === 'auto';
    if (aheadM > 6 && aheadM <= 165 && (isSlowType || v.targetSpeedKmh < 55)) {
      const dist = Math.round(aheadM);
      if (!closest || dist < closest.distanceM) {
        const label =
          v.kind === 'truck'
            ? 'Slow Climbing Truck Ahead'
            : v.kind === 'tata_ace'
              ? 'Loaded Tata Ace Ahead'
              : 'Slow Auto / Carrier Ahead';
        closest = {
          id: `haz_veh_${v.id}`,
          kind: 'slow_vehicle',
          badge: 'SLOW TRAFFIC',
          title: label,
          detail: `Cruising ~${Math.round(v.targetSpeedKmh)} km/h — pass only when opposing lane clears`,
          distanceM: dist,
          severity: dist < 55 ? 'alert' : 'warn',
        };
      }
    }
  }

  return closest;
}

export function computeTripSummary(
  player: Pick<
    PlayerVehicleState,
    'odometerKm' | 'elapsedSeconds' | 'tripDirection'
  >
): TripSummaryData {
  const drivenDistanceKm = Math.max(0, player.odometerKm);
  const effectiveTripKm = drivenDistanceKm % (TOTAL_CORRIDOR_DISTANCE_KM + 1);
  const remainingKm = Math.max(
    0,
    Number((TOTAL_CORRIDOR_DISTANCE_KM - effectiveTripKm).toFixed(1))
  );
  const progressPct = Math.min(
    100,
    Math.round((effectiveTripKm / TOTAL_CORRIDOR_DISTANCE_KM) * 100)
  );
  const remainingFrac = remainingKm / TOTAL_CORRIDOR_DISTANCE_KM;
  const remainingCompressedSec = Math.round(
    ESTIMATED_COMPRESSED_SECONDS_TOTAL * remainingFrac
  );

  return {
    totalDistanceKm: TOTAL_CORRIDOR_DISTANCE_KM,
    drivenDistanceKm: Number(drivenDistanceKm.toFixed(1)),
    remainingKm,
    aerialCorridorKm: AERIAL_CORRIDOR_KM,
    progressPct,
    estimatedCompressedMinutes: Math.floor(ESTIMATED_COMPRESSED_SECONDS_TOTAL / 60),
    estimatedCompressedSeconds: ESTIMATED_COMPRESSED_SECONDS_TOTAL % 60,
    estimatedCompressedLabel: formatDurationCompact(
      ESTIMATED_COMPRESSED_SECONDS_TOTAL
    ),
    estimatedRealHighwayLabel: formatMinutesAsHoursMins(
      ESTIMATED_REAL_HIGHWAY_MINUTES
    ),
    elapsedTimeLabel: formatDurationCompact(player.elapsedSeconds),
    remainingEtaLabel:
      remainingCompressedSec <= 0
        ? 'Arrived'
        : formatDurationCompact(remainingCompressedSec),
    directionLabel:
      player.tripDirection === -1
        ? 'Southbound Return → Tata Primanti, Gurugram'
        : 'Northbound → Tata Myst, Kasauli',
    routeLegs: ROUTE_LEG_SUMMARIES,
  };
}

export const TRIP_COMPUTER_REFRESH_MS = 5000;

export interface CockpitTripComputerInput {
  odometerKm: number;
  elapsedSeconds: number;
  speedKmh: number;
  tripDirection: 1 | -1;
  altitudeM?: number;
  weatherMode?: WeatherMode;
  timeOfDayHours?: number;
  gripMultiplier?: number;
  isRaining?: boolean;
  isMisty?: boolean;
  destinationId?: SelectableDestinationId;
}

export interface CockpitTripComputerData {
  fuelEfficiencyKmPerL: number;
  fuelEfficiencyLabel: string;
  avgSpeedKmh: number;
  avgSpeedLabel: string;
  remainingToKasauliKm: number;
  remainingDistLabel: string;
  remainingToTataMystKm: number;
  remainingToTataMystPct: number;
  remainingToTataMystLabel: string;
  destinationName: string;
  gripPctLabel: string;
  clockAmPmLabel: string;
}

export type GearIntensityTier =
  | 'park'
  | 'reverse'
  | 'city'
  | 'cruise'
  | 'spirited'
  | 'climb'
  | 'steep_climb'
  | 'descent';

export interface CockpitGearPillState {
  gearText: string;
  tier: GearIntensityTier;
  cssClass: string;
  intensityLabel: string;
  accentColor: string;
  intensityRatio: number;
}

/**
 * Computes tactile style/tier for #dash-gear (cockpit-gear-pill) from speed, gradient %, and engine load.
 */
export function computeCockpitGearPillState(
  speedKmh: number,
  gradientPct: number,
  engineLoad = 0
): CockpitGearPillState {
  const absSpeed = Math.abs(speedKmh);
  const grade = Number.isFinite(gradientPct) ? gradientPct : 0;
  const load = Number.isFinite(engineLoad) ? Math.max(0, Math.min(1, engineLoad)) : 0;
  const ratio = Math.min(
    1,
    Math.max(
      0,
      (absSpeed / 130) * 0.58 + (Math.abs(grade) / 8) * 0.34 + load * 0.16
    )
  );

  if (speedKmh < -1.5) {
    return {
      gearText: 'R',
      tier: 'reverse',
      cssClass: 'intensity-reverse',
      intensityLabel: 'REVERSE',
      accentColor: '#f87171',
      intensityRatio: Math.max(0.35, ratio),
    };
  }

  if (Math.round(absSpeed) === 0 || absSpeed < 1.2) {
    return {
      gearText: 'P',
      tier: 'park',
      cssClass: 'intensity-park',
      intensityLabel: 'PARK',
      accentColor: '#94a3b8',
      intensityRatio: 0.08,
    };
  }

  if (grade >= 5.2) {
    return {
      gearText: 'L',
      tier: 'steep_climb',
      cssClass: 'intensity-steep-climb',
      intensityLabel: 'STEEP CLIMB',
      accentColor: '#fb7185',
      intensityRatio: Math.max(0.78, ratio),
    };
  }

  if (grade >= 2.2) {
    return {
      gearText: 'D+',
      tier: 'climb',
      cssClass: 'intensity-climb',
      intensityLabel: 'CLIMB',
      accentColor: '#fbbf24',
      intensityRatio: Math.max(0.55, ratio),
    };
  }

  if (grade <= -2.5) {
    return {
      gearText: 'B',
      tier: 'descent',
      cssClass: 'intensity-descent',
      intensityLabel: 'ENGINE BRAKE',
      accentColor: '#38bdf8',
      intensityRatio: Math.max(0.45, ratio),
    };
  }

  if (absSpeed >= 100) {
    return {
      gearText: 'S',
      tier: 'spirited',
      cssClass: 'intensity-spirited',
      intensityLabel: 'EXPRESS',
      accentColor: '#fb923c',
      intensityRatio: Math.max(0.75, ratio),
    };
  }

  if (absSpeed >= 50) {
    return {
      gearText: 'D',
      tier: 'cruise',
      cssClass: 'intensity-cruise',
      intensityLabel: 'CRUISE',
      accentColor: '#4ade80',
      intensityRatio: Math.max(0.45, ratio),
    };
  }

  return {
    gearText: 'D',
    tier: 'city',
    cssClass: 'intensity-city',
    intensityLabel: 'CITY',
    accentColor: '#86efac',
    intensityRatio: Math.max(0.22, ratio),
  };
}

export function shouldRefreshTripComputer(
  lastRefreshMs: number,
  nowMs: number,
  force = false
): boolean {
  if (force || !Number.isFinite(lastRefreshMs) || lastRefreshMs < 0) return true;
  return nowMs - lastRefreshMs >= TRIP_COMPUTER_REFRESH_MS;
}

export function computeCockpitTripComputer(
  input: CockpitTripComputerInput
): CockpitTripComputerData {
  const safeOdo = Math.max(0, input.odometerKm);
  const safeSec = Math.max(0, input.elapsedSeconds);
  const absSpeed = Math.abs(input.speedKmh);

  // Average speed in km/h (use live odometer over elapsed drive time once moving > 2s)
  let avgSpeedKmh = 0;
  if (safeSec >= 2 && safeOdo > 0.01) {
    avgSpeedKmh = Math.min(180, (safeOdo / safeSec) * 3600);
  } else {
    avgSpeedKmh = absSpeed;
  }
  const roundedAvg = Math.round(avgSpeedKmh);

  // Real-time fuel efficiency (km/L): optimal 18.6 km/L around 80 km/h, penalized at low idle, high speed drag, hills, and wet roads
  const altitudeM = Math.max(200, input.altitudeM ?? 240);
  const gradePenalty = Math.min(5.2, Math.max(0, (altitudeM - 280) / 260));
  const weatherPenalty =
    input.weatherMode === 'monsoon' || input.isRaining
      ? 1.4
      : input.weatherMode === 'winter' || input.isMisty
        ? 0.6
        : 0;
  let fuelEff = 0;
  if (absSpeed < 3) {
    fuelEff = 0;
  } else {
    const cruiseCurve =
      18.8 - Math.pow((absSpeed - 78) / 36, 2) * 3.8 - (absSpeed < 35 ? (35 - absSpeed) * 0.14 : 0);
    fuelEff = Math.max(5.8, Math.min(22.4, cruiseCurve - gradePenalty - weatherPenalty));
  }

  const selectedDest = input.destinationId
    ? SELECTABLE_DESTINATIONS.find((d) => d.id === input.destinationId)
    : undefined;
  const targetTotalKm = selectedDest ? selectedDest.targetKm : TOTAL_CORRIDOR_DISTANCE_KM;

  const effectiveTripKm = safeOdo % (targetTotalKm + 1);
  const remainingKm = Math.max(
    0,
    Number((targetTotalKm - effectiveTripKm).toFixed(1))
  );
  const remainingToDestKm =
    safeOdo >= targetTotalKm
      ? 0
      : Math.max(0, Number((targetTotalKm - safeOdo).toFixed(1)));
  const remainingToDestPct = Math.max(
    0,
    Math.min(100, Math.round((remainingToDestKm / Math.max(1, targetTotalKm)) * 100))
  );

  const hours = input.timeOfDayHours ?? 17;
  const normH = ((hours % 24) + 24) % 24;
  const totalMins = Math.floor(normH * 60 + 1e-6);
  const hh24 = Math.floor(totalMins / 60) % 24;
  const mm = totalMins % 60;
  const period = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;

  let gripPct = '100% Dry';
  if (input.weatherMode === 'monsoon' || input.isRaining) {
    const pct = Math.round((input.gripMultiplier ?? 0.82) * 100);
    gripPct = `${pct}% Wet`;
  } else if (input.weatherMode === 'winter' || input.isMisty) {
    const pct = Math.round((input.gripMultiplier ?? 0.9) * 100);
    gripPct = `${pct}% Mist`;
  }

  return {
    fuelEfficiencyKmPerL: Number(fuelEff.toFixed(1)),
    fuelEfficiencyLabel: absSpeed < 3 ? '--.- km/L' : `${fuelEff.toFixed(1)} km/L`,
    avgSpeedKmh: roundedAvg,
    avgSpeedLabel: `${roundedAvg} km/h`,
    remainingToKasauliKm: remainingKm,
    remainingDistLabel: `${remainingKm.toFixed(1)} km`,
    remainingToTataMystKm: remainingToDestKm,
    remainingToTataMystPct: remainingToDestPct,
    remainingToTataMystLabel: `${remainingToDestPct}% left`,
    destinationName:
      input.tripDirection === -1
        ? 'Gurugram'
        : selectedDest
          ? selectedDest.shortName
          : 'Kasauli',
    gripPctLabel: gripPct,
    clockAmPmLabel: `${hh12}:${mm.toString().padStart(2, '0')} ${period}`,
  };
}

export function formatCockpitTripComputer(
  input: CockpitTripComputerInput
): CockpitTripComputerData {
  return computeCockpitTripComputer(input);
}

export interface LiveWeatherIndicatorInput {
  weatherMode: WeatherMode;
  elevationM: number;
  biomeZone?: 'haryana_plains' | 'chandigarh_foothills' | 'kasauli_hills' | null;
  visibilityMeters?: number;
  outsideTempC?: number;
  isRaining?: boolean;
  mistBandStrength?: number;
  conditionLabel?: string;
}

export interface LiveWeatherIndicatorData {
  icon: string;
  zoneTag: string;
  detail: string;
  toneClass: 'is-sun' | 'is-rain' | 'is-mist' | 'is-golden';
  mistOverlayOpacity: number;
}

export function formatLiveWeatherIndicator(
  input: LiveWeatherIndicatorInput
): LiveWeatherIndicatorData {
  const mode = input.weatherMode;
  const elev = Math.round(input.elevationM);

  if (mode === 'monsoon') {
    return {
      icon: '🌧',
      zoneTag: 'MONSOON RAIN',
      detail: `${input.outsideTempC ?? 24}°C · Wet Asphalt · Vis 620m`,
      toneClass: 'is-rain',
      mistOverlayOpacity: 0.14,
    };
  }
  if (mode === 'winter') {
    return {
      icon: '🌫',
      zoneTag: 'KASAULI MIST',
      detail: `${input.outsideTempC ?? 12}°C · Dense Hill Fog · Vis 140m`,
      toneClass: 'is-mist',
      mistOverlayOpacity: 0.34,
    };
  }
  if (mode === 'golden') {
    return {
      icon: '🌅',
      zoneTag: 'GOLDEN SUNSET',
      detail: `${input.outsideTempC ?? 27}°C · Warm Amber Haze`,
      toneClass: 'is-golden',
      mistOverlayOpacity: 0,
    };
  }
  if (mode === 'summer') {
    return {
      icon: '☀',
      zoneTag: 'CLEAR SUN',
      detail: `${input.outsideTempC ?? 33}°C · Crisp Visibility · Dry Grip`,
      toneClass: 'is-sun',
      mistOverlayOpacity: 0,
    };
  }
  if (mode === 'live') {
    const isRain = Boolean(input.isRaining);
    const mist = input.mistBandStrength ?? 0;
    if (isRain) {
      return {
        icon: '🌧',
        zoneTag: 'LIVE SHIVALIK',
        detail: `${input.outsideTempC ?? 19}°C · ${input.conditionLabel ?? 'Live Showers'}`,
        toneClass: 'is-rain',
        mistOverlayOpacity: Math.min(0.24, mist * 0.25),
      };
    }
    if (mist > 0.45) {
      return {
        icon: '🌫',
        zoneTag: 'LIVE MIST',
        detail: `${input.outsideTempC ?? 15}°C · ${input.conditionLabel ?? 'Valley Mist'}`,
        toneClass: 'is-mist',
        mistOverlayOpacity: Math.min(0.32, mist * 0.32),
      };
    }
    return {
      icon: '☀',
      zoneTag: 'LIVE SHIVALIK',
      detail: `${input.outsideTempC ?? 22}°C · ${input.conditionLabel ?? 'Clear Foothills'}`,
      toneClass: 'is-sun',
      mistOverlayOpacity: 0,
    };
  }

  // Default: 'auto' geofenced terrain weather
  const zone =
    input.biomeZone ??
    (elev >= 800
      ? 'kasauli_hills'
      : elev >= 310
        ? 'chandigarh_foothills'
        : 'haryana_plains');
  const temp = input.outsideTempC ?? (zone === 'kasauli_hills' ? 13 : zone === 'chandigarh_foothills' ? 25 : 34);
  const vis = input.visibilityMeters ?? (zone === 'kasauli_hills' ? 220 : zone === 'chandigarh_foothills' ? 1050 : 2800);

  if (zone === 'kasauli_hills') {
    const mistStrength = input.mistBandStrength ?? Math.min(1, Math.max(0.45, (520 - vis) / 480));
    return {
      icon: '🌫',
      zoneTag: vis <= 110 ? 'BLIND FOG' : 'KASAULI MIST',
      detail: `${temp}°C · Mountain Mist · Vis ${vis}m`,
      toneClass: 'is-mist',
      mistOverlayOpacity: Number((0.18 + mistStrength * 0.2).toFixed(2)),
    };
  }
  if (zone === 'chandigarh_foothills') {
    return {
      icon: '🌧',
      zoneTag: 'FOOTHILL SHOWER',
      detail: `${temp}°C · Wet Sheen · Vis ${(vis / 1000).toFixed(1)}km`,
      toneClass: 'is-rain',
      mistOverlayOpacity: 0.08,
    };
  }
  return {
    icon: '☀',
    zoneTag: 'HARYANA SUN',
    detail: `${temp}°C · Golden Haze · Vis ${(vis / 1000).toFixed(1)}km`,
    toneClass: 'is-sun',
    mistOverlayOpacity: 0,
  };
}

export const SPEEDO_MAX_KMH = 160;
export const SPEEDO_MIN_DEG = -130;
export const SPEEDO_MAX_DEG = 130;

/**
 * Maps vehicle speed (0..160 km/h) to circular dial needle rotation angle (-130°..+130°).
 */
export function computeSpeedometerNeedleDeg(speedKmh: number): number {
  const clamped = Math.max(0, Math.min(SPEEDO_MAX_KMH, Math.abs(speedKmh)));
  return (
    SPEEDO_MIN_DEG +
    (clamped / SPEEDO_MAX_KMH) * (SPEEDO_MAX_DEG - SPEEDO_MIN_DEG)
  );
}

export interface SpeedoSpringState {
  angleDeg: number;
  velocityDegPerSec: number;
}

export function createSpeedoSpringState(initialSpeedKmh = 0): SpeedoSpringState {
  return {
    angleDeg: computeSpeedometerNeedleDeg(initialSpeedKmh),
    velocityDegPerSec: 0,
  };
}

export interface SpeedoNeedleDynamics {
  accelMps2?: number;
  throttle?: boolean;
  braking?: boolean;
  engineLoad?: number;
  timeSec?: number;
}

/**
 * Second-order spring-damper speedometer needle integrator delivering smooth analog sweep,
 * adaptive throttle/braking damping, transient torque lead, and high-load micro-flutter.
 */
export function stepSpeedometerNeedleSpring(
  state: SpeedoSpringState,
  targetSpeedKmh: number,
  rawDt: number,
  dynamics?: SpeedoNeedleDynamics
): number {
  const baseTargetDeg = computeSpeedometerNeedleDeg(targetSpeedKmh);
  const dtTotal = Math.min(Math.max(rawDt, 0), 0.05);
  if (dtTotal <= 0) return state.angleDeg;

  let targetDeg = baseTargetDeg;
  let omega = 11.5;
  let zeta = 0.68;

  if (dynamics) {
    if (dynamics.braking) {
      omega = 12.8;
      zeta = 0.78;
    } else if (dynamics.throttle) {
      omega = 11.8;
      zeta = 0.62;
    }
    const accelLead = Math.max(-3.5, Math.min(3.5, dynamics.accelMps2 ?? 0)) * 0.65;
    const flutter =
      targetSpeedKmh >= 110 || (dynamics.engineLoad ?? 0) >= 0.78
        ? Math.sin((dynamics.timeSec ?? 0) * 34) * 0.42
        : 0;
    targetDeg = Math.max(
      SPEEDO_MIN_DEG - 2,
      Math.min(SPEEDO_MAX_DEG + 2, baseTargetDeg + accelLead + flutter)
    );
  }

  const steps = Math.max(1, Math.ceil(dtTotal / 0.01));
  const subDt = dtTotal / steps;

  for (let i = 0; i < steps; i++) {
    const accel =
      omega * omega * (targetDeg - state.angleDeg) -
      2 * zeta * omega * state.velocityDegPerSec;
    state.velocityDegPerSec += accel * subDt;
    state.angleDeg = Math.max(
      SPEEDO_MIN_DEG - 4,
      Math.min(SPEEDO_MAX_DEG + 4, state.angleDeg + state.velocityDegPerSec * subDt)
    );
  }

  return state.angleDeg;
}

export type HudViewMode = 'driving' | 'planning' | 'photo';

export function getNextHudViewMode(current: HudViewMode): HudViewMode {
  if (current === 'driving') return 'planning';
  if (current === 'planning') return 'photo';
  return 'driving';
}

export function getHudViewModeLabel(mode: HudViewMode): string {
  if (mode === 'photo') return 'Photo';
  if (mode === 'planning') return 'Planning';
  return 'Driving';
}

/**
 * Determines whether the contextual minimap and navigation guidance banner should surface.
 * In Driving mode, straight highway stretches stay completely uncluttered; guidance fades in
 * only near intersections, cloverleaf interchanges, roundabouts, switchbacks, or speed cameras.
 */
export function shouldShowContextNavWidgets(params: {
  hudMode: HudViewMode;
  hasTurnAlert: boolean;
  nearJunctionOrRoundabout: boolean;
  nearSpeedCamera?: boolean;
}): boolean {
  if (params.hudMode === 'photo') return false;
  if (params.hudMode === 'planning') return true;
  return (
    params.hasTurnAlert ||
    params.nearJunctionOrRoundabout ||
    Boolean(params.nearSpeedCamera)
  );
}

export interface BottomStatusDestinationInput {
  label: string;
  roadKmRemaining: number;
  aerialKmRemaining: number;
  climbRemainingM: number;
  etaMin: number;
}

export interface BottomStatusBarSummary {
  telemetryText: string;
  aheadText: string;
  gradeTone: 'flat' | 'climb' | 'steep';
  curveAdvisoryLabel: string;
  dewLabel: string;
}

export function formatBottomStatusBar(params: {
  speedKmh: number;
  gradientPct: number;
  recommendedCurveSpeedKmh: number;
  dewIntensity: number;
  destinations: ReadonlyArray<BottomStatusDestinationInput>;
  mode: HudViewMode;
  aerialKmFromStart: number;
  roadKmFromStart: number;
}): BottomStatusBarSummary {
  const rawAbsSpeed = Math.abs(params.speedKmh);
  const speed = rawAbsSpeed <= 0.15 ? 0 : Math.max(1, Math.round(rawAbsSpeed));
  const grade = Number.isFinite(params.gradientPct) ? params.gradientPct : 0;
  const gradeSign = grade >= 0.2 ? '+' : '';
  const gradeArrow = grade >= 1.5 ? '↗' : grade <= -1.5 ? '↘' : '→';
  const gradeTone: 'flat' | 'climb' | 'steep' =
    Math.abs(grade) >= 5.2 ? 'steep' : Math.abs(grade) >= 1.8 ? 'climb' : 'flat';

  const curveAdv =
    params.recommendedCurveSpeedKmh < 95
      ? `Bend ≤${Math.round(params.recommendedCurveSpeedKmh)} km/h`
      : '';
  const dewPct = Math.round(Math.max(0, Math.min(1, params.dewIntensity)) * 100);
  const dewLabel = dewPct >= 8 ? `Dew ${dewPct}%` : '';

  const telemetryParts = [
    `${speed} km/h`,
    `${gradeSign}${grade.toFixed(1)}% ${gradeArrow}`,
  ];
  if (curveAdv) telemetryParts.push(curveAdv);
  if (dewLabel) telemetryParts.push(dewLabel);

  const count = params.mode === 'planning' ? 3 : params.mode === 'photo' ? 1 : 2;
  const picked = params.destinations.slice(0, count);
  const aheadChunks = picked.map((d) => {
    const climb = d.climbRemainingM >= 40 ? ` (+${d.climbRemainingM}m)` : '';
    if (params.mode === 'planning') {
      return `${d.label} ${d.roadKmRemaining.toFixed(1)}km (Air ${d.aerialKmRemaining.toFixed(1)}km)${climb}`;
    }
    return `${d.label} ${d.roadKmRemaining.toFixed(1)} km${climb}`;
  });

  if (aheadChunks.length === 0) {
    aheadChunks.push('Highland Crest Reached');
  }

  const telemetryText =
    params.mode === 'planning'
      ? `${telemetryParts.join(' · ')} · Road ${params.roadKmFromStart.toFixed(1)} vs Air ${params.aerialKmFromStart.toFixed(1)} km`
      : telemetryParts.join(' · ');

  return {
    telemetryText,
    aheadText: `Ahead: ${aheadChunks.join(' · ')}`,
    gradeTone,
    curveAdvisoryLabel: curveAdv,
    dewLabel,
  };
}

export interface GearShiftTransitionResult {
  changed: boolean;
  direction: 'up' | 'down' | 'mode';
  key: string;
}

const GEAR_TIER_ORDER: Record<GearIntensityTier, number> = {
  park: 0,
  reverse: 1,
  descent: 2,
  city: 3,
  cruise: 4,
  climb: 5,
  spirited: 6,
  steep_climb: 7,
};

export function evaluateGearShiftTransition(
  prev: CockpitGearPillState | null,
  next: CockpitGearPillState
): GearShiftTransitionResult {
  const key = `${next.gearText}|${next.tier}`;
  if (!prev) {
    return { changed: false, direction: 'mode', key };
  }
  const prevKey = `${prev.gearText}|${prev.tier}`;
  if (prevKey === key) {
    return { changed: false, direction: 'mode', key };
  }
  const prevRank = GEAR_TIER_ORDER[prev.tier] ?? 0;
  const nextRank = GEAR_TIER_ORDER[next.tier] ?? 0;
  const direction =
    prev.tier === 'park' || next.tier === 'park' || next.tier === 'reverse' || prev.tier === 'reverse'
      ? 'mode'
      : nextRank >= prevRank
        ? 'up'
        : 'down';
  return { changed: true, direction, key };
}

export interface SpeedCameraRadarInput {
  kind: string;
  distanceM: number;
  speedLimitKmh?: number;
  overspeeding?: boolean;
  cameraZoneName?: string;
  title?: string;
}

export interface SpeedCameraRadarState {
  active: boolean;
  overspeeding: boolean;
  limitKmh: number;
  speedKmh: number;
  deltaKmh: number;
  distanceM: number;
  zoneName: string;
  headline: string;
}

export function computeSpeedCameraRadarState(
  alert: SpeedCameraRadarInput | null,
  currentSpeedKmh: number
): SpeedCameraRadarState {
  const roundedSpeed = Math.round(Math.abs(currentSpeedKmh));
  if (!alert || alert.kind !== 'speed_camera') {
    return {
      active: false,
      overspeeding: false,
      limitKmh: 0,
      speedKmh: roundedSpeed,
      deltaKmh: 0,
      distanceM: 0,
      zoneName: '',
      headline: '',
    };
  }
  const limitKmh = alert.speedLimitKmh ?? 60;
  const overspeeding = Boolean(alert.overspeeding || roundedSpeed > limitKmh + 2);
  const deltaKmh = Math.max(0, roundedSpeed - limitKmh);
  const distanceM = Math.max(4, Math.round(alert.distanceM));
  const zoneName = alert.cameraZoneName || 'NH-5 ANPR Radar';
  const headline = overspeeding
    ? `SPEED CAMERA · SLOW -${deltaKmh} KM/H`
    : `SPEED CAMERA · LIMIT ${limitKmh}`;
  return {
    active: true,
    overspeeding,
    limitKmh,
    speedKmh: roundedSpeed,
    deltaKmh,
    distanceM,
    zoneName,
    headline,
  };
}

export type AtmosphereMilestoneId = 'kmp_escape' | 'foothills_cooling' | 'kasauli_lights';

export interface AtmosphereMilestoneBanner {
  id: AtmosphereMilestoneId;
  title: string;
  subtitle: string;
}

export function evaluateAtmosphereMilestone(
  segmentId: string,
  elevationM: number,
  odometerKm: number
): AtmosphereMilestoneBanner | null {
  if (
    elevationM >= 950 ||
    segmentId === 'kumarhatti_nahan_joharji' ||
    segmentId === 'joharji_tata_myst' ||
    segmentId === 'nh5_narkanda'
  ) {
    return {
      id: 'kasauli_lights',
      title: 'Kasauli Ridge · City Lights Fading Below',
      subtitle: 'Pine-scented switchbacks · Cool Himalayan air',
    };
  }
  if (
    elevationM >= 460 ||
    segmentId === 'pinjore_nh5' ||
    segmentId === 'himalayan_expy_dharampur'
  ) {
    return {
      id: 'foothills_cooling',
      title: 'Entering Shivalik Foothills — Air Cooling',
      subtitle: 'Shivalik incline ahead · Mist drifting through pines',
    };
  }
  if (
    odometerKm >= 5 ||
    segmentId === 'nh9_to_kmp' ||
    segmentId === 'delhi_katra_spur' ||
    segmentId === 'delhi_katra_trans_haryana'
  ) {
    return {
      id: 'kmp_escape',
      title: 'Escaping City Haze — KMP Expressway',
      subtitle: 'Open plains horizon · Horizon widening ahead',
    };
  }
  return null;
}

export type BrakeThermalTier = 'cool' | 'warm' | 'hot' | 'critical';

export interface BrakeThermalHudState {
  tempC: number;
  tempNorm: number;
  efficiencyPct: number;
  fadePct: number;
  tier: BrakeThermalTier;
  tierLabel: string;
  fadeWarningLabel: string;
  isCriticalOverheat: boolean;
  trend: 'heating' | 'cooling' | 'steady';
  colorHex: string;
  rotorGlowRgb: string;
  arcDashOffset: number;
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));
}

function mixRgbTuple(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): [number, number, number] {
  return [
    lerpChannel(c1[0], c2[0], t),
    lerpChannel(c1[1], c2[1], t),
    lerpChannel(c1[2], c2[2], t),
  ];
}

function rgbTupleToHex([r, g, b]: [number, number, number]): string {
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function computeBrakeThermalHudState(
  brakeTempC: number,
  prevBrakeTempC = brakeTempC
): BrakeThermalHudState {
  const safeTemp = Number.isFinite(brakeTempC) ? Math.max(35, Math.min(720, brakeTempC)) : 35;
  const roundedTemp = Math.round(safeTemp);
  const tempNorm = Math.max(0, Math.min(1, (safeTemp - 35) / 565));

  const efficiencyPct = Math.round(computeBrakeFadeFactor(safeTemp) * 100);
  const fadePct = Math.max(0, 100 - efficiencyPct);
  const isCriticalOverheat = safeTemp > 400;

  let tier: BrakeThermalTier = 'cool';
  let tierLabel = 'COOL';
  if (safeTemp > 400) {
    tier = 'critical';
    tierLabel = 'CRITICAL >400°C';
  } else if (safeTemp >= 320) {
    tier = 'hot';
    tierLabel = 'ROTOR GLOW';
  } else if (safeTemp >= 200) {
    tier = 'warm';
    tierLabel = 'WARMING';
  }

  // Smooth multi-stop thermal gradient: slate-cyan (#38bdf8) -> amber (#f59e0b) -> orange (#f97316) -> crimson (#ef4444)
  let rgb: [number, number, number];
  if (safeTemp <= 200) {
    rgb = mixRgbTuple([56, 189, 248], [245, 158, 11], (safeTemp - 35) / 165);
  } else if (safeTemp <= 330) {
    rgb = mixRgbTuple([245, 158, 11], [249, 115, 22], (safeTemp - 200) / 130);
  } else if (safeTemp <= 430) {
    rgb = mixRgbTuple([249, 115, 22], [239, 68, 68], (safeTemp - 330) / 100);
  } else {
    rgb = [239, 68, 68];
  }

  const delta = safeTemp - (Number.isFinite(prevBrakeTempC) ? prevBrakeTempC : safeTemp);
  const trend: 'heating' | 'cooling' | 'steady' =
    delta > 0.25 ? 'heating' : delta < -0.25 ? 'cooling' : 'steady';

  const fadeWarningLabel = isCriticalOverheat
    ? `FADE -${fadePct}% · OVERHEAT`
    : safeTemp > 360
      ? `FADE -${fadePct}% · WARN`
      : trend === 'cooling' && safeTemp > 140
        ? `COOLING · ${efficiencyPct}% BITE`
        : `${efficiencyPct}% BITE`;

  // Gauge arc circumference = 125.6 (r=20)
  const arcDashOffset = Number((125.6 * (1 - tempNorm)).toFixed(1));

  return {
    tempC: roundedTemp,
    tempNorm: Number(tempNorm.toFixed(3)),
    efficiencyPct,
    fadePct,
    tier,
    tierLabel,
    fadeWarningLabel,
    isCriticalOverheat,
    trend,
    colorHex: rgbTupleToHex(rgb),
    rotorGlowRgb: `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`,
    arcDashOffset,
  };
}


