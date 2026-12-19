import type { HillVisibilityMode, WeatherMode } from './vehiclePhysics';
import type { SelectableDestinationId } from '../world/routeGraph';
import type { SeasonId } from '../world/weatherState';
import { ResilientStore, type StorageLike } from '../lib/resilientStorage';

export const WORLD_SAVE_STORAGE_KEY = 'ncr_kasauli_world_save_v1';
export const CHUNK_SIZE_METERS = 250;

/**
 * Journey saves run through the self-healing ResilientStore: corrupted JSON,
 * stale schema versions, private-mode restrictions and quota errors degrade to
 * "unsaved" instead of crashing the load path. `backend` is normally
 * window.localStorage; omit it in the browser and pass a fake in tests.
 */
export function createResilientJourneyStorage(
  backend?: StorageLike | null
): StorageLike {
  const store = new ResilientStore({
    namespace: 'ncr_journey',
    schemaVersion: 1,
    backend,
  });
  return {
    getItem: (key: string) => store.get<string | null>(key, null),
    setItem: (key: string, value: string) => {
      if (!store.set(key, value)) throw new Error('Storage quota exceeded');
    },
    removeItem: (key: string) => store.remove(key),
  };
}

export interface WorldCoordinateSnapshot {
  lat: number;
  lon: number;
  elevationM: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  chunkX: number;
  chunkZ: number;
}

export interface SavedPinMarker {
  id: string;
  label: string;
  segmentId: string;
  km: number;
  lat: number;
  lon: number;
  elevationM: number;
  createdIso: string;
}

export interface JournalEntry {
  id: string;
  title: string;
  note: string;
  km: number;
  lat: number;
  lon: number;
  elevationM: number;
  weatherLabel: string;
  createdIso: string;
  photoDataUrl?: string;
}

export interface JourneySaveState {
  version: 1;
  savedAtIso: string;
  segmentId: string;
  s: number;
  tripDirection: 1 | -1;
  lateralOffset: number;
  speedKmh: number;
  fuelPct: number;
  evBatteryPct: number;
  odometerKm: number;
  aerialKm: number;
  timeOfDayHours: number;
  weatherMode: WeatherMode;
  season?: SeasonId;
  weatherSeed?: number;
  destinationId?: SelectableDestinationId;
  hillVisibility: HillVisibilityMode;
  coords: WorldCoordinateSnapshot;
  discoveredWaypoints: string[];
  savedMarkers: SavedPinMarker[];
  journalEntries: JournalEntry[];
}

export function computeWorldChunk(worldX: number, worldZ: number): {
  chunkX: number;
  chunkZ: number;
} {
  return {
    chunkX: Math.floor(worldX / CHUNK_SIZE_METERS),
    chunkZ: Math.floor(worldZ / CHUNK_SIZE_METERS),
  };
}

export function formatMinecraftWorldTag(coords: WorldCoordinateSnapshot): string {
  return `X:${Math.round(coords.worldX)} Y:${Math.round(coords.worldY)} Z:${Math.round(coords.worldZ)} · Chunk (${coords.chunkX}, ${coords.chunkZ})`;
}

export function serializeJourneySave(state: JourneySaveState): string {
  return JSON.stringify(state);
}

export function parseJourneySave(raw: string | null): JourneySaveState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<JourneySaveState>;
    if (
      parsed.version !== 1 ||
      typeof parsed.segmentId !== 'string' ||
      typeof parsed.s !== 'number' ||
      !Number.isFinite(parsed.s) ||
      !parsed.coords ||
      typeof parsed.coords.lat !== 'number'
    ) {
      return null;
    }
    return {
      version: 1,
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : new Date().toISOString(),
      segmentId: parsed.segmentId,
      s: parsed.s,
      tripDirection: parsed.tripDirection === -1 ? -1 : 1,
      lateralOffset: Number.isFinite(parsed.lateralOffset) ? Number(parsed.lateralOffset) : 3.2,
      speedKmh: Number.isFinite(parsed.speedKmh) ? Number(parsed.speedKmh) : 0,
      fuelPct: Number.isFinite(parsed.fuelPct) ? Number(parsed.fuelPct) : 100,
      evBatteryPct: Number.isFinite(parsed.evBatteryPct) ? Number(parsed.evBatteryPct) : 100,
      odometerKm: Number.isFinite(parsed.odometerKm) ? Number(parsed.odometerKm) : 0,
      aerialKm: Number.isFinite(parsed.aerialKm) ? Number(parsed.aerialKm) : 0,
      timeOfDayHours: Number.isFinite(parsed.timeOfDayHours) ? Number(parsed.timeOfDayHours) : 14.5,
      weatherMode: (parsed.weatherMode as WeatherMode) ?? 'auto',
      season: (parsed.season as SeasonId | undefined) ?? 'auto',
      weatherSeed: Number.isFinite(parsed.weatherSeed) ? Number(parsed.weatherSeed) : 2026,
      destinationId: (parsed.destinationId as SelectableDestinationId | undefined) ?? 'kasauli_ridge',
      hillVisibility: (parsed.hillVisibility as HillVisibilityMode) ?? 'auto',
      coords: parsed.coords,
      discoveredWaypoints: Array.isArray(parsed.discoveredWaypoints) ? parsed.discoveredWaypoints : [],
      savedMarkers: Array.isArray(parsed.savedMarkers) ? parsed.savedMarkers : [],
      journalEntries: Array.isArray(parsed.journalEntries) ? parsed.journalEntries : [],
    };
  } catch {
    return null;
  }
}

export function loadJourneyFromStorage(storage: Pick<Storage, 'getItem'> | null): JourneySaveState | null {
  if (!storage) return null;
  try {
    return parseJourneySave(storage.getItem(WORLD_SAVE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeJourneyToStorage(
  storage: Pick<Storage, 'setItem'> | null,
  state: JourneySaveState
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(WORLD_SAVE_STORAGE_KEY, serializeJourneySave(state));
    return true;
  } catch {
    return false;
  }
}

export function clearJourneyStorage(storage: Pick<Storage, 'removeItem'> | null): void {
  if (!storage) return;
  try {
    storage.removeItem(WORLD_SAVE_STORAGE_KEY);
  } catch {
    // Ignore restricted storage mode
  }
}
