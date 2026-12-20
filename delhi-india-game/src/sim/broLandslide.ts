/**
 * BRO (Border Roads Organisation) single-lane landslide clearance zones.
 *
 * Rockfall and slip zones on NH-5 alternate one-way flow under a flagman.
 * Heavy oncoming convoy traffic - HRTC Volvo coaches and overloaded apple
 * trucks - holds the right of way, so the player must yield before entering
 * the controlled section. Pure deterministic logic for unit tests.
 */

export type BroDirection = 'up' | 'down';
export type BroHazard = 'rockfall' | 'slip' | 'boulder' | 'washout';
export type BroConvoyKind =
  | 'hrtc_volvo'
  | 'apple_truck'
  | 'hrtc_himsuta'
  | 'local_jeep'
  | 'bro_excavator';

export interface BroLandslideZone {
  id: string;
  name: string;
  segmentId: string;
  /** Fraction along the segment [0..1]. */
  t: number;
  kmMarker: number;
  singleLaneLengthM: number;
  /** Green window for one direction in minutes before the flagman flips. */
  clearanceMinutes: number;
  flagman: string;
  hazard: BroHazard;
}

export const BRO_LANDSLIDE_ZONES: readonly BroLandslideZone[] = [
  {
    id: 'bro_dharampur_rockfall',
    name: 'Dharampur–Kumarhatti Rockfall Gallery',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.74,
    kmMarker: 361,
    singleLaneLengthM: 140,
    clearanceMinutes: 5,
    flagman: 'BRO Flagman · Sanwara Post',
    hazard: 'rockfall',
  },
  {
    id: 'bro_solan_slip',
    name: 'Solan Brewery Ridge Slip Zone',
    segmentId: 'nh5_narkanda',
    t: 0.16,
    kmMarker: 377,
    singleLaneLengthM: 110,
    clearanceMinutes: 4,
    flagman: 'BRO Flagman · Solan Bypass',
    hazard: 'slip',
  },
  {
    id: 'bro_narkanda_boulder',
    name: 'Narkanda Apple Belt Boulder Clearance',
    segmentId: 'nh5_narkanda',
    t: 0.86,
    kmMarker: 431,
    singleLaneLengthM: 95,
    clearanceMinutes: 6,
    flagman: 'BRO Flagman · Hatu Road',
    hazard: 'boulder',
  },
  {
    id: 'bro_sutlej_washout',
    name: 'Sutlej Gorge Washout Bailey Detour',
    segmentId: 'nh5_rampur_bushahr',
    t: 0.42,
    kmMarker: 458,
    singleLaneLengthM: 160,
    clearanceMinutes: 7,
    flagman: 'BRO Flagman · Rampur Terrace',
    hazard: 'washout',
  },
];

export interface BroConvoyVehicle {
  id: string;
  kind: BroConvoyKind;
  direction: BroDirection;
  distanceToZoneM: number;
  speedKmh: number;
  lengthM: number;
  massTonnes: number;
}

export interface BroCyclePhase {
  openDirection: BroDirection;
  secondsRemaining: number;
  progress01: number;
  cycleIndex: number;
}

export interface BroPassageInput {
  zone: BroLandslideZone;
  playerDirection: BroDirection;
  playerDistanceToZoneM: number;
  playerSpeedKmh: number;
  oncoming: readonly BroConvoyVehicle[];
  elapsedInCycleS: number;
}

export type BroFlagSignal = 'green' | 'amber' | 'red';

export interface BroPassageDecision {
  action: 'proceed' | 'hold' | 'yield';
  waitSeconds: number;
  laneState: 'player_lane_open' | 'oncoming_convoy' | 'clearing';
  rightOfWay: BroConvoyKind | null;
  flagmanSignal: BroFlagSignal;
  priorityGap: number;
  reason: string;
}

const CONVOY_PRIORITY: Record<BroConvoyKind, number> = {
  bro_excavator: 5,
  apple_truck: 4,
  hrtc_volvo: 3,
  hrtc_himsuta: 2,
  local_jeep: 1,
};

export const PLAYER_VEHICLE_PRIORITY = 2;

export function broConvoyPriority(kind: BroConvoyKind): number {
  return CONVOY_PRIORITY[kind];
}

export function oppositeBroDirection(direction: BroDirection): BroDirection {
  return direction === 'up' ? 'down' : 'up';
}

/** Alternating one-way flagman cycle for a zone at a given elapsed time. */
export function broCyclePhase(zone: BroLandslideZone, elapsedS: number): BroCyclePhase {
  const windowS = Math.max(60, zone.clearanceMinutes * 60);
  const elapsed = Math.max(0, Number.isFinite(elapsedS) ? elapsedS : 0);
  const cycleIndex = Math.floor(elapsed / (windowS * 2));
  const position = elapsed % (windowS * 2);
  const openDirection: BroDirection = position < windowS ? 'up' : 'down';
  const secondsRemaining = windowS - (position % windowS);
  return {
    openDirection,
    secondsRemaining,
    progress01: Number(((position % windowS) / windowS).toFixed(3)),
    cycleIndex,
  };
}

/** Seconds until every queued vehicle has cleared the single-lane section. */
export function estimateConvoyClearanceSeconds(
  vehicles: readonly BroConvoyVehicle[],
  zone: BroLandslideZone
): number {
  let longest = 0;
  for (const v of vehicles) {
    const speedMps = Math.max(2.5, v.speedKmh / 3.6);
    const travelM = Math.max(0, v.distanceToZoneM) + zone.singleLaneLengthM + v.lengthM;
    longest = Math.max(longest, travelM / speedMps + 6);
  }
  return Number(longest.toFixed(1));
}

/**
 * Right-of-way planner. Priority order: inside the zone > oncoming heavy
 * convoy > open flagman window > player.
 */
export function planBroPassage(input: BroPassageInput): BroPassageDecision {
  const { zone } = input;
  const cycle = broCyclePhase(zone, input.elapsedInCycleS);
  const playerWindowOpen = cycle.openDirection === input.playerDirection;
  const insideZone = input.playerDistanceToZoneM <= zone.singleLaneLengthM;

  const oncoming = input.oncoming.filter(
    (v) => v.direction !== input.playerDirection
  );
  const ranked = [...oncoming].sort(
    (a, b) => broConvoyPriority(b.kind) - broConvoyPriority(a.kind)
  );
  const leader = ranked[0] ?? null;
  const brakingEnvelopeM =
    Math.pow(Math.max(0, input.playerSpeedKmh) / 3.6, 2) / (2 * 4.2) +
    zone.singleLaneLengthM +
    55;
  const approachingLeader =
    leader && leader.distanceToZoneM <= brakingEnvelopeM ? leader : null;

  if (insideZone) {
    return {
      action: 'proceed',
      waitSeconds: 0,
      laneState: 'player_lane_open',
      rightOfWay: approachingLeader?.kind ?? null,
      flagmanSignal: cycle.secondsRemaining < 20 ? 'amber' : 'green',
      priorityGap: approachingLeader
        ? PLAYER_VEHICLE_PRIORITY - broConvoyPriority(approachingLeader.kind)
        : 0,
      reason: 'Already inside the single-lane section · clear the gallery without stopping',
    };
  }

  if (!playerWindowOpen) {
    return {
      action: 'hold',
      waitSeconds: Number(cycle.secondsRemaining.toFixed(1)),
      laneState: 'oncoming_convoy',
      rightOfWay: approachingLeader?.kind ?? null,
      flagmanSignal: 'red',
      priorityGap: 0,
      reason: `Flagman holds ${cycle.openDirection.toUpperCase()} flow · ${zone.flagman}`,
    };
  }

  if (approachingLeader) {
    const clearance = estimateConvoyClearanceSeconds(
      oncoming.filter((v) => v.distanceToZoneM <= brakingEnvelopeM),
      zone
    );
    const gap = PLAYER_VEHICLE_PRIORITY - broConvoyPriority(approachingLeader.kind);
    if (gap < 0) {
      return {
        action: 'yield',
        waitSeconds: Number(Math.min(clearance, cycle.secondsRemaining).toFixed(1)),
        laneState: approachingLeader.distanceToZoneM <= zone.singleLaneLengthM ? 'clearing' : 'oncoming_convoy',
        rightOfWay: approachingLeader.kind,
        flagmanSignal: 'amber',
        priorityGap: gap,
        reason: `${formatConvoyKind(approachingLeader.kind)} has right of way · hold before the cone line`,
      };
    }
  }

  return {
    action: 'proceed',
    waitSeconds: 0,
    laneState: 'player_lane_open',
    rightOfWay: null,
    flagmanSignal: 'green',
    priorityGap: 0,
    reason: 'Flagman waves you through · single-lane section clear',
  };
}

export function formatConvoyKind(kind: BroConvoyKind): string {
  switch (kind) {
    case 'hrtc_volvo':
      return 'HRTC Volvo coach';
    case 'apple_truck':
      return 'Overloaded apple truck';
    case 'hrtc_himsuta':
      return 'HRTC Himsuta bus';
    case 'local_jeep':
      return 'Local jeep';
    case 'bro_excavator':
      return 'BRO excavator';
  }
}
