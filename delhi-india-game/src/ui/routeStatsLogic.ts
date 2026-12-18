import type { WeatherMode } from '../sim/vehiclePhysics';
import { computeCockpitTripComputer, formatDurationCompact } from './hudLogic';
import type { SelectableDestinationId } from '../world/routeGraph';

export const FUEL_TANK_CAPACITY_LITERS = 55;

export interface RouteStatsInput {
  odometerKm: number;
  aerialKm: number;
  elapsedSeconds: number;
  movingSeconds: number;
  speedKmh: number;
  topSpeedKmh: number;
  currentElevationM: number;
  peakElevationM: number;
  totalElevationClimbedM: number;
  totalElevationDescendedM: number;
  gradientPct: number;
  fuelUsedLiters: number;
  instantFuelEffKmPerL: number;
  weatherMode: WeatherMode;
  destinationId?: SelectableDestinationId;
  tripDirection: 1 | -1;
}

export interface CorridorActProgress {
  title: string;
  rangeLabel: string;
  elevationBand: string;
  status: 'Completed' | 'Active' | 'Upcoming';
}

export interface DetailedRouteStatistics {
  overallAvgSpeedKmh: number;
  movingAvgSpeedKmh: number;
  peakSpeedKmh: number;
  drivenDistanceKm: number;
  aerialDistanceKm: number;
  tortuosityRatio: number;
  elapsedTimeLabel: string;
  movingTimeLabel: string;
  totalElevationClimbedM: number;
  totalElevationDescendedM: number;
  netElevationGainM: number;
  currentElevationM: number;
  peakElevationM: number;
  gradientPct: number;
  climbTargetM: number;
  climbProgressPct: number;
  tripAvgFuelEffKmPerL: number;
  tripLitersPer100Km: number;
  instantFuelEffKmPerL: number;
  fuelUsedLiters: number;
  fuelRemainingLiters: number;
  fuelRemainingPct: number;
  estimatedRangeKm: number;
  estimatedCo2Kg: number;
  economyRating: 'Eco Cruiser' | 'Balanced' | 'Hill Climb' | 'Spirited';
  actBreakdown: CorridorActProgress[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeFuelRemainingPct(fuelUsedLiters: number): number {
  const safeUsed = Math.max(0, Number(fuelUsedLiters.toFixed(2)));
  const remainingLiters = Number(
    clamp(FUEL_TANK_CAPACITY_LITERS - safeUsed, 2.5, FUEL_TANK_CAPACITY_LITERS).toFixed(1)
  );
  return Math.round((remainingLiters / FUEL_TANK_CAPACITY_LITERS) * 100);
}

/**
 * Computes instantaneous fuel economy (km/L) factoring highway aero drag,
 * Himalayan climb gradient penalty, and wet/mist rolling resistance.
 */
export function computeInstantFuelEfficiencyKmPerL(params: {
  speedKmh: number;
  gradientPct: number;
  altitudeM: number;
  weatherMode: WeatherMode;
  isRaining?: boolean;
  isMisty?: boolean;
}): number {
  const absSpeed = Math.abs(params.speedKmh);
  if (absSpeed < 3) return 0;

  const gradePenalty = Math.max(-2.2, Math.min(6.4, params.gradientPct * 0.72));
  const altPenalty = Math.min(2.2, Math.max(0, (params.altitudeM - 300) / 550));
  const weatherPenalty =
    params.weatherMode === 'monsoon' || params.isRaining
      ? 1.35
      : params.weatherMode === 'winter' || params.isMisty
        ? 0.6
        : 0;

  const cruiseCurve =
    19.2 -
    Math.pow((absSpeed - 76) / 35, 2) * 3.8 -
    (absSpeed < 35 ? (35 - absSpeed) * 0.14 : 0);

  return Number(
    clamp(cruiseCurve - gradePenalty - altPenalty - weatherPenalty, 5.2, 24.5).toFixed(1)
  );
}

/**
 * Aggregates complete trip speed, elevation climb, and fuel economy analytics
 * for the Route Statistics panel.
 */
export function computeDetailedRouteStats(
  input: RouteStatsInput
): DetailedRouteStatistics {
  const safeOdo = Math.max(0, input.odometerKm);
  const safeAerial = Math.max(0, input.aerialKm);
  const safeElapsed = Math.max(0, input.elapsedSeconds);
  const safeMoving = Math.max(0, Math.min(safeElapsed, input.movingSeconds));

  const overallAvgSpeedKmh =
    safeElapsed >= 2 && safeOdo > 0.01
      ? Math.round(Math.min(180, (safeOdo / safeElapsed) * 3600))
      : Math.round(Math.abs(input.speedKmh));

  const movingAvgSpeedKmh =
    safeMoving >= 2 && safeOdo > 0.01
      ? Math.round(Math.min(180, (safeOdo / safeMoving) * 3600))
      : overallAvgSpeedKmh;

  const totalElevationClimbedM = Math.max(0, Math.round(input.totalElevationClimbedM));
  const totalElevationDescendedM = Math.max(
    0,
    Math.round(input.totalElevationDescendedM)
  );
  const currentElevationM = Math.round(input.currentElevationM);
  const peakElevationM = Math.max(currentElevationM, Math.round(input.peakElevationM));
  const netElevationGainM = currentElevationM - 225;

  const climbTargetM =
    input.destinationId === 'nh5_narkanda'
      ? 2475
      : input.destinationId === 'kasauli_ridge'
        ? 1595
        : input.destinationId === 'kumarhatti'
          ? 1095
          : input.destinationId === 'dharampur'
            ? 993
            : input.destinationId === 'pinjore_nh5'
              ? 335
              : input.destinationId === 'chandigarh_s17'
                ? 109
                : 1335; // 225 m -> 1,560 m Tata Myst

  const climbProgressPct = clamp(
    Math.round((totalElevationClimbedM / Math.max(100, climbTargetM)) * 100),
    0,
    100
  );

  const fallbackTc = computeCockpitTripComputer({
    odometerKm: safeOdo,
    elapsedSeconds: safeElapsed,
    speedKmh: input.speedKmh,
    tripDirection: input.tripDirection,
    altitudeM: currentElevationM,
    weatherMode: input.weatherMode,
    destinationId: input.destinationId,
  });

  const fuelUsedLiters = Math.max(0, Number(input.fuelUsedLiters.toFixed(2)));
  const tripAvgFuelEffKmPerL =
    fuelUsedLiters >= 0.08 && safeOdo >= 0.5
      ? Number(clamp(safeOdo / fuelUsedLiters, 5.2, 24.5).toFixed(1))
      : fallbackTc.fuelEfficiencyKmPerL > 0
        ? fallbackTc.fuelEfficiencyKmPerL
        : 16.4;

  const tripLitersPer100Km = Number(
    (100 / Math.max(4.5, tripAvgFuelEffKmPerL)).toFixed(1)
  );

  const fuelRemainingLiters = Number(
    clamp(FUEL_TANK_CAPACITY_LITERS - fuelUsedLiters, 2.5, FUEL_TANK_CAPACITY_LITERS).toFixed(1)
  );
  const fuelRemainingPct = computeFuelRemainingPct(fuelUsedLiters);
  const estimatedRangeKm = Math.round(fuelRemainingLiters * tripAvgFuelEffKmPerL);
  const estimatedCo2Kg = Number((fuelUsedLiters * 2.31).toFixed(1));

  let economyRating: DetailedRouteStatistics['economyRating'] = 'Balanced';
  if (input.gradientPct >= 3.2 || totalElevationClimbedM >= 450 && tripAvgFuelEffKmPerL < 13.5) {
    economyRating = 'Hill Climb';
  } else if (tripAvgFuelEffKmPerL >= 16.8) {
    economyRating = 'Eco Cruiser';
  } else if (tripAvgFuelEffKmPerL < 12.2) {
    economyRating = 'Spirited';
  }

  const tortuosityRatio =
    safeAerial >= 1 ? Number((safeOdo / safeAerial).toFixed(2)) : 1.0;

  const actStatus = (startKm: number, endKm: number): CorridorActProgress['status'] => {
    if (safeOdo >= endKm) return 'Completed';
    if (safeOdo >= startKm) return 'Active';
    return 'Upcoming';
  };

  const actBreakdown: CorridorActProgress[] = [
    {
      title: 'Act I · NCR & KMP Orbital',
      rangeLabel: '0 – 101 km',
      elevationBand: '225 m',
      status: actStatus(0, 101),
    },
    {
      title: 'Act II · NE-5 & NH-152D Plains',
      rangeLabel: '101 – 310 km',
      elevationBand: '225 – 285 m',
      status: actStatus(101, 310),
    },
    {
      title: 'Act III · Chandigarh & Pinjore',
      rangeLabel: '310 – 364 km',
      elevationBand: '285 – 610 m',
      status: actStatus(310, 364),
    },
    {
      title: 'Act IV · NH-5 Kasauli Switchbacks',
      rangeLabel: '364 – 400+ km',
      elevationBand: '610 – 1,560+ m',
      status: actStatus(364, 400),
    },
  ];

  return {
    overallAvgSpeedKmh,
    movingAvgSpeedKmh,
    peakSpeedKmh: Math.round(input.topSpeedKmh),
    drivenDistanceKm: Number(safeOdo.toFixed(1)),
    aerialDistanceKm: Number(safeAerial.toFixed(1)),
    tortuosityRatio,
    elapsedTimeLabel: formatDurationCompact(safeElapsed),
    movingTimeLabel: formatDurationCompact(safeMoving),
    totalElevationClimbedM,
    totalElevationDescendedM,
    netElevationGainM,
    currentElevationM,
    peakElevationM,
    gradientPct: Number(input.gradientPct.toFixed(1)),
    climbTargetM,
    climbProgressPct,
    tripAvgFuelEffKmPerL,
    tripLitersPer100Km,
    instantFuelEffKmPerL: Number(input.instantFuelEffKmPerL.toFixed(1)),
    fuelUsedLiters,
    fuelRemainingLiters,
    fuelRemainingPct,
    estimatedRangeKm,
    estimatedCo2Kg,
    economyRating,
    actBreakdown,
  };
}
