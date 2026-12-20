/**
 * Proportional trip clock and the 12-hour "All Good Things End" return rule.
 *
 * One real minute is 15 in-game minutes on the open highway and slows
 * gracefully at scenic viewpoints, dhaba stops, resort check-ins and treks.
 * The trip window counts down 12 in-game hours, after which outward routes
 * lock until the player drives back to the configured home address. Parking
 * home unlocks a reflective memory postcard.
 */

export const TRIP_WINDOW_GAME_HOURS = 12;

export type TripContext =
  | 'highway'
  | 'hill'
  | 'scenic'
  | 'dhaba'
  | 'hotel'
  | 'trek'
  | 'stopped';

/** In-game minutes per real minute. Highway = 1 real min ≈ 15 in-game min. */
export const TIME_COMPRESSION: Record<TripContext, number> = {
  highway: 15,
  hill: 10,
  scenic: 6,
  dhaba: 4,
  trek: 3,
  hotel: 2,
  stopped: 1,
};

export interface TripContextInput {
  speedKmh: number;
  onFoot: boolean;
  dialogOpen: boolean;
  roadClass: string;
  atDhaba: boolean;
  atResort: boolean;
  atTrek: boolean;
}

export function resolveTripContext(input: TripContextInput): TripContext {
  if (input.dialogOpen || input.atResort) return 'hotel';
  if (input.onFoot || input.atTrek) return 'trek';
  if (input.atDhaba) return 'dhaba';
  const speed = Math.abs(input.speedKmh);
  if (speed < 2) return 'stopped';
  const isHill = input.roadClass.startsWith('hill');
  if (isHill) return speed < 38 ? 'scenic' : 'hill';
  return 'highway';
}

export interface TripClockState {
  active: boolean;
  startWorldHours: number;
  elapsedGameHours: number;
  context: TripContext;
}

export function startTripClock(startWorldHours: number): TripClockState {
  return {
    active: true,
    startWorldHours: normalizeHours(startWorldHours),
    elapsedGameHours: 0,
    context: 'highway',
  };
}

export function rebaseTripClock(state: TripClockState, worldHours: number): TripClockState {
  if (!state.active) return state;
  return {
    ...state,
    startWorldHours: normalizeHours(worldHours - state.elapsedGameHours),
  };
}

export function normalizeHours(hours: number): number {
  if (!Number.isFinite(hours)) return 12;
  const mod = hours % 24;
  return mod < 0 ? mod + 24 : mod;
}

export function tripWorldHours(state: TripClockState): number {
  return normalizeHours(state.startWorldHours + state.elapsedGameHours);
}

export interface TripClockStep {
  state: TripClockState;
  advancedGameMinutes: number;
  worldHours: number;
}

export function stepTripClock(
  state: TripClockState,
  realDtSeconds: number,
  context: TripContext
): TripClockStep {
  if (!state.active) {
    return {
      state,
      advancedGameMinutes: 0,
      worldHours: normalizeHours(state.startWorldHours),
    };
  }
  const dt = Math.max(0, Number.isFinite(realDtSeconds) ? realDtSeconds : 0);
  const advancedGameMinutes = (dt / 60) * TIME_COMPRESSION[context];
  const elapsedGameHours = state.elapsedGameHours + advancedGameMinutes / 60;
  const next: TripClockState = { ...state, elapsedGameHours, context };
  return {
    state: next,
    advancedGameMinutes,
    worldHours: tripWorldHours(next),
  };
}

export function formatTripDuration(gameHours: number): string {
  const totalMinutes = Math.max(0, Math.round(gameHours * 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

export function formatClock(hours: number): string {
  const h = normalizeHours(hours);
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
}

/** Rough return-drive ETA for hill traffic at an average of 34 km/h. */
export function estimateReturnEtaMinutes(distanceKm: number, avgSpeedKmh = 34): number {
  const d = Math.max(0, distanceKm);
  const v = Math.max(8, avgSpeedKmh);
  return Math.round((d / v) * 60);
}

export function formatEtaMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

export interface TripWindowState {
  curfewActive: boolean;
  curfewAnnounced: boolean;
  homeArrived: boolean;
  postcardUnlocked: boolean;
  returnLegStarted: boolean;
  maxDistanceFromHomeKm: number;
}

export function createTripWindowState(): TripWindowState {
  return {
    curfewActive: false,
    curfewAnnounced: false,
    homeArrived: false,
    postcardUnlocked: false,
    returnLegStarted: false,
    maxDistanceFromHomeKm: 0,
  };
}

export type TripWindowTone = 'calm' | 'reminder' | 'urgent' | 'curfew' | 'complete';

export interface TripWindowStatus {
  elapsedHours: number;
  remainingHours: number;
  progress01: number;
  curfewActive: boolean;
  returnRequired: boolean;
  returnLegStarted: boolean;
  homeArrived: boolean;
  postcardUnlocked: boolean;
  canStartNewTrip: boolean;
  returnEtaMinutes: number;
  homeDistanceKm: number;
  tone: TripWindowTone;
  reminder: string;
}

export function evaluateTripWindow(
  state: TripWindowState,
  elapsedGameHours: number,
  homeDistanceKm: number
): TripWindowStatus {
  const elapsedHours = Math.max(0, elapsedGameHours);
  const remainingHours = Math.max(0, TRIP_WINDOW_GAME_HOURS - elapsedHours);
  const returnEtaMinutes = estimateReturnEtaMinutes(homeDistanceKm);
  const curfewActive = elapsedHours >= TRIP_WINDOW_GAME_HOURS && !state.homeArrived;
  const progress01 = Number(Math.min(1, elapsedHours / TRIP_WINDOW_GAME_HOURS).toFixed(4));

  let tone: TripWindowTone = 'calm';
  let reminder = `Trip window ${formatTripDuration(remainingHours)} remaining`;
  if (state.postcardUnlocked) {
    tone = 'complete';
    reminder = 'Back home · trip postcard unlocked';
  } else if (curfewActive) {
    tone = 'curfew';
    reminder = `All Good Things End · ${formatEtaMinutes(returnEtaMinutes)} return drive to your driveway`;
  } else if (remainingHours <= 1) {
    tone = 'urgent';
    reminder = `Last hour · head home now (${formatEtaMinutes(returnEtaMinutes)} return)`;
  } else if (remainingHours <= 2.5) {
    tone = 'reminder';
    reminder = `Turn-back reminder · ${formatEtaMinutes(returnEtaMinutes)} to home`;
  }

  return {
    elapsedHours,
    remainingHours,
    progress01,
    curfewActive,
    returnRequired: curfewActive,
    returnLegStarted: state.returnLegStarted,
    homeArrived: state.homeArrived,
    postcardUnlocked: state.postcardUnlocked,
    canStartNewTrip: !curfewActive || state.homeArrived,
    returnEtaMinutes,
    homeDistanceKm: Number(homeDistanceKm.toFixed(1)),
    tone,
    reminder,
  };
}

export interface TripWindowFlags {
  driving: boolean;
  atHome: boolean;
}

export function stepTripWindow(
  state: TripWindowState,
  elapsedGameHours: number,
  homeDistanceKm: number,
  flags: TripWindowFlags
): { state: TripWindowState; status: TripWindowStatus } {
  const maxDistanceFromHomeKm = Math.max(state.maxDistanceFromHomeKm, homeDistanceKm);
  const curfewActive =
    elapsedGameHours >= TRIP_WINDOW_GAME_HOURS && !state.homeArrived;
  const returnLegStarted =
    state.returnLegStarted ||
    (curfewActive && flags.driving && homeDistanceKm < maxDistanceFromHomeKm - 0.5);
  const homeArrived =
    state.homeArrived || (curfewActive && returnLegStarted && flags.atHome);
  const postcardUnlocked = state.postcardUnlocked || homeArrived;
  const next: TripWindowState = {
    curfewActive: curfewActive && !homeArrived,
    curfewAnnounced: state.curfewAnnounced || curfewActive,
    homeArrived,
    postcardUnlocked,
    returnLegStarted,
    maxDistanceFromHomeKm,
  };
  return {
    state: next,
    status: evaluateTripWindow(next, elapsedGameHours, homeDistanceKm),
  };
}

export interface TripMemory {
  homeLabel: string;
  elapsedGameHours: number;
  distanceKm: number;
  dhabaStops: number;
  treksWalkedM: number;
  peaksVisited: number;
  destinations: string[];
}

export interface TripPostcard {
  title: string;
  subtitle: string;
  stamp: string;
  stats: Array<{ label: string; value: string }>;
  lines: string[];
}

/** Deterministic reflective postcard shown when the player parks back home. */
export function buildTripPostcard(memory: TripMemory): TripPostcard {
  const distance = Math.max(0, memory.distanceKm);
  const stops = Math.max(0, Math.round(memory.dhabaStops));
  const walked = Math.max(0, Math.round(memory.treksWalkedM));
  const peaks = Math.max(0, Math.round(memory.peaksVisited));
  const places = memory.destinations.filter(Boolean).slice(0, 4);
  return {
    title: 'All Good Things End',
    subtitle: `Back at ${memory.homeLabel} · NH-5 Shivalik circuit`,
    stamp: 'NH-5 · SHIVALIK · POSTED',
    stats: [
      { label: 'DISTANCE', value: `${distance.toFixed(0)} km` },
      { label: 'TRIP TIME', value: formatTripDuration(memory.elapsedGameHours) },
      { label: 'DHABA STOPS', value: String(stops) },
      { label: 'TREK WALKED', value: `${walked} m` },
      { label: 'PEAKS VISITED', value: String(peaks) },
    ],
    lines: [
      `You carried the day ${distance.toFixed(0)} km up into the pines and back.`,
      stops > 0
        ? `${stops} dhaba ${stops === 1 ? 'stop' : 'stops'}: hot chai, wet asphalt and the smell of pine.`
        : 'No dhaba stop this time · the thermos did the work.',
      walked > 0
        ? `${walked} m of forest trail walked, one stone step at a time.`
        : 'The trails stayed unexplored · the mountains will wait.',
      peaks > 0
        ? `${peaks} ${peaks === 1 ? 'peak' : 'peaks'} above 2,000 m slipped past your windshield.`
        : 'The high passes stayed hidden in the haze.',
      places.length > 0
        ? `Postcards from ${places.join(' · ')} are tucked into this memory.`
        : 'One long road, one full day, one quiet driveway at the end.',
    ],
  };
}
