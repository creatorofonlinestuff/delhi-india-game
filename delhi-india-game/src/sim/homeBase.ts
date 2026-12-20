/**
 * Home address + pre-trip departure routine for the unified Pan-North map.
 *
 * The home base pins the player to a real segment of the single world graph
 * (Gurugram SPR / Dwarka Expy, Delhi UER-II / NH-9 / NH-44, Chandigarh) and the
 * morning routine tracks which departure chores are complete. Pure and
 * serializable so the setup modal can persist to storage and tests can replay.
 */

export type HomeCityId = 'gurugram' | 'delhi' | 'chandigarh' | 'custom';

export interface HomeBasePreset {
  id: string;
  cityId: HomeCityId;
  cityLabel: string;
  locality: string;
  segmentId: string;
  /** Meter offset along the segment for the driveway. */
  drivewayS: number;
}

export const HOME_BASE_PRESETS: readonly HomeBasePreset[] = [
  {
    id: 'gurugram_golf_course',
    cityId: 'gurugram',
    cityLabel: 'Gurugram',
    locality: 'Golf Course Extension Road',
    segmentId: 'spr_gurugram',
    drivewayS: 120,
  },
  {
    id: 'gurugram_dwarka_expy',
    cityId: 'gurugram',
    cityLabel: 'Gurugram',
    locality: 'Dwarka Expressway',
    segmentId: 'dwarka_expy',
    drivewayS: 900,
  },
  {
    id: 'gurugram_cyber_hub',
    cityId: 'gurugram',
    cityLabel: 'Gurugram',
    locality: 'Cyber Hub / DLF Phase 2',
    segmentId: 'spr_gurugram',
    drivewayS: 2400,
  },
  {
    id: 'delhi_vasant_vihar',
    cityId: 'delhi',
    cityLabel: 'Delhi',
    locality: 'Vasant Vihar',
    segmentId: 'uer_ii',
    drivewayS: 1600,
  },
  {
    id: 'delhi_south_ex',
    cityId: 'delhi',
    cityLabel: 'Delhi',
    locality: 'South Extension',
    segmentId: 'uer_nh9_connector',
    drivewayS: 700,
  },
  {
    id: 'delhi_rohini',
    cityId: 'delhi',
    cityLabel: 'Delhi',
    locality: 'Rohini / Mukarba Chowk',
    segmentId: 'delhi_katra_trans_haryana',
    drivewayS: 900,
  },
  {
    id: 'delhi_dwarka',
    cityId: 'delhi',
    cityLabel: 'Delhi',
    locality: 'Dwarka Sector 21',
    segmentId: 'dwarka_expy',
    drivewayS: 2600,
  },
  {
    id: 'chandigarh_sector17',
    cityId: 'chandigarh',
    cityLabel: 'Chandigarh',
    locality: 'Sector 17 Piazza',
    segmentId: 'chandigarh_madhya_marg',
    drivewayS: 500,
  },
];

export interface HomeBaseConfig {
  presetId: string;
  cityId: HomeCityId;
  cityLabel: string;
  locality: string;
  societyName: string;
  houseNumber: string;
  segmentId: string;
  drivewayS: number;
}

export function createDefaultHomeBaseConfig(): HomeBaseConfig {
  const preset = HOME_BASE_PRESETS[0];
  return {
    presetId: preset.id,
    cityId: preset.cityId,
    cityLabel: preset.cityLabel,
    locality: preset.locality,
    societyName: 'The Palm Grove',
    houseNumber: 'B-402',
    segmentId: preset.segmentId,
    drivewayS: preset.drivewayS,
  };
}

export function getHomePreset(presetId: string): HomeBasePreset | undefined {
  return HOME_BASE_PRESETS.find((p) => p.id === presetId);
}

export function presetsForCity(cityId: HomeCityId): HomeBasePreset[] {
  return HOME_BASE_PRESETS.filter((p) => p.cityId === cityId);
}

export function formatHomeAddress(config: HomeBaseConfig): string {
  return `${config.houseNumber}, ${config.societyName}, ${config.locality}, ${config.cityLabel}`;
}

/** Applies a preset while preserving the player's society / house fields. */
export function applyHomePreset(
  config: HomeBaseConfig,
  presetId: string
): HomeBaseConfig {
  const preset = getHomePreset(presetId);
  if (!preset) return config;
  return {
    ...config,
    presetId: preset.id,
    cityId: preset.cityId,
    cityLabel: preset.cityLabel,
    locality: preset.locality,
    segmentId: preset.segmentId,
    drivewayS: preset.drivewayS,
  };
}

export function normalizeHomeBaseConfig(
  partial: Partial<HomeBaseConfig> | null | undefined
): HomeBaseConfig {
  const base = createDefaultHomeBaseConfig();
  if (!partial) return base;
  const preset = getHomePreset(partial.presetId ?? '');
  const merged: HomeBaseConfig = {
    ...base,
    ...partial,
    cityLabel: partial.cityLabel ?? preset?.cityLabel ?? base.cityLabel,
    locality: partial.locality ?? preset?.locality ?? base.locality,
    segmentId: partial.segmentId ?? preset?.segmentId ?? base.segmentId,
    drivewayS: Number.isFinite(partial.drivewayS)
      ? Math.max(0, partial.drivewayS as number)
      : preset?.drivewayS ?? base.drivewayS,
  };
  return {
    ...merged,
    societyName: merged.societyName.trim() || base.societyName,
    houseNumber: merged.houseNumber.trim() || base.houseNumber,
  };
}

export type PreTripTaskId =
  | 'pack_bags'
  | 'tire_pressure'
  | 'fuel_tank'
  | 'hot_chai'
  | 'hill_playlist';

export interface PreTripTask {
  id: PreTripTaskId;
  label: string;
  detail: string;
  durationMin: number;
  essential: boolean;
}

export const PRE_TRIP_ROUTINE: readonly PreTripTask[] = [
  {
    id: 'pack_bags',
    label: 'Pack bags',
    detail: 'Weekend duffel, trek shoes and a windcheater in the boot',
    durationMin: 12,
    essential: true,
  },
  {
    id: 'tire_pressure',
    label: 'Check tire pressure',
    detail: '32 psi cold · spare and puncture kit inspected',
    durationMin: 8,
    essential: false,
  },
  {
    id: 'fuel_tank',
    label: 'Fill fuel tank',
    detail: 'Full tank before the Shivalik climb',
    durationMin: 6,
    essential: true,
  },
  {
    id: 'hot_chai',
    label: 'Grab hot chai / espresso',
    detail: 'A thermos for the road and a cup for the driveway',
    durationMin: 5,
    essential: false,
  },
  {
    id: 'hill_playlist',
    label: 'Set hill-station playlist',
    detail: 'Pahadi folk, soft rock and a monsoon playlist queued',
    durationMin: 3,
    essential: false,
  },
];

export function getRoutineTask(id: PreTripTaskId): PreTripTask | undefined {
  return PRE_TRIP_ROUTINE.find((t) => t.id === id);
}

export interface HomeBaseState {
  config: HomeBaseConfig;
  completedTaskIds: PreTripTaskId[];
}

export function createDefaultHomeBaseState(): HomeBaseState {
  return { config: createDefaultHomeBaseConfig(), completedTaskIds: [] };
}

export function toggleRoutineTask(
  state: HomeBaseState,
  taskId: PreTripTaskId
): HomeBaseState {
  if (!getRoutineTask(taskId)) return state;
  const done = state.completedTaskIds.includes(taskId);
  return {
    ...state,
    completedTaskIds: done
      ? state.completedTaskIds.filter((id) => id !== taskId)
      : [...state.completedTaskIds, taskId],
  };
}

export function routineReadiness01(state: HomeBaseState): number {
  return Number((state.completedTaskIds.length / PRE_TRIP_ROUTINE.length).toFixed(3));
}

export function missingEssentialTasks(state: HomeBaseState): PreTripTask[] {
  return PRE_TRIP_ROUTINE.filter(
    (t) => t.essential && !state.completedTaskIds.includes(t.id)
  );
}

export interface DepartureReadiness {
  readiness01: number;
  canDepart: boolean;
  missingEssential: PreTripTask[];
  totalRoutineMinutes: number;
}

export function computeDepartureReadiness(state: HomeBaseState): DepartureReadiness {
  const missingEssential = missingEssentialTasks(state);
  return {
    readiness01: routineReadiness01(state),
    canDepart: missingEssential.length === 0,
    missingEssential,
    totalRoutineMinutes: state.completedTaskIds.reduce(
      (sum, id) => sum + (getRoutineTask(id)?.durationMin ?? 0),
      0
    ),
  };
}

export function homeDistanceKm(homeKm: number, currentKm: number): number {
  return Number(Math.abs(currentKm - homeKm).toFixed(1));
}

const HOME_SAVE_VERSION = 1;

export function serializeHomeBaseState(state: HomeBaseState): string {
  return JSON.stringify({
    version: HOME_SAVE_VERSION,
    config: state.config,
    completedTaskIds: state.completedTaskIds,
  });
}

export function deserializeHomeBaseState(raw: string | null | undefined): HomeBaseState {
  const fallback = createDefaultHomeBaseState();
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as {
      version?: number;
      config?: Partial<HomeBaseConfig>;
      completedTaskIds?: unknown;
    };
    if (!parsed || typeof parsed !== 'object') return fallback;
    const taskIds = Array.isArray(parsed.completedTaskIds)
      ? parsed.completedTaskIds.filter(
          (id): id is PreTripTaskId =>
            typeof id === 'string' && Boolean(getRoutineTask(id as PreTripTaskId))
        )
      : [];
    return {
      config: normalizeHomeBaseConfig(parsed.config),
      completedTaskIds: [...new Set(taskIds)],
    };
  } catch {
    return fallback;
  }
}
