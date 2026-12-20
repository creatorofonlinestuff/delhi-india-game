import * as THREE from 'three';
import {
  DRIVE_PACING_CONFIG,
  HUD_FEATURE_FLAGS,
  MINIMAP_JUNCTION_CONFIG,
} from '../config';
import {
  buildCorridorDirectory,
  computeRouteActScale,
  CorridorDirectoryEntry,
  CorridorDirectoryKind,
  DestinationEstimate,
  LANDMARK_JUMPS,
  RouteNetwork,
  SELECTABLE_DESTINATIONS,
  SelectableDestinationId,
} from '../world/routeGraph';
import {
  computePanRouteSummary,
  CustomPanRoutePlan,
  formatPanRouteId,
  getPanRouteCityPath,
  getRouteStateAtDistance,
  PAN_NORTH_INDIA_CITIES,
  PAN_NORTH_INDIA_PRESETS,
  PanBiomeKey,
} from '../world/panNorthIndiaRoute';
import {
  buildIntegratedRouteMap,
  projectElevationToProfile,
} from './routeMapPreview';
import { planOsmStaticMap } from './osmStaticMap';
import {
  CameraMode,
  computeVelocityDisplaySpeedKmh,
  HillVisibilityMode,
  LiveWeatherOverride,
  PlayerVehicleState,
  TimeOfDayMode,
  TrafficVehicleState,
  VehicleConfig,
  WeatherMode,
} from '../sim/vehiclePhysics';
import {
  RadioPlayerState,
  RadioStationId,
  createInitialRadioState,
  getRadioStation,
} from '../audio/radioPresets';
import {
  BottomLeftGoogleMiniMap,
  GoogleMapsCorridorController,
} from './googleMapPanel';
import {
  CockpitGearPillState,
  computeBrakeThermalHudState,
  computeCockpitGearPillState,
  computeSpeedCameraRadarState,
  computeSpeedometerNeedleDeg,
  computeTripSummary,
  createSpeedoSpringState,
  evaluateGearShiftTransition,
  formatBottomStatusBar,
  formatCockpitTripComputer,
  formatLiveWeatherIndicator,
  getDockWeatherLabel,
  getHudViewModeLabel,
  getNextDockWeatherState,
  shouldRefreshTripComputer,
  shouldShowContextNavWidgets,
  SPEEDO_MAX_DEG,
  SPEEDO_MAX_KMH,
  SPEEDO_MIN_DEG,
  stepSpeedometerNeedleSpring,
} from './hudLogic';
import type { HudViewMode } from './hudLogic';
import type { CarStereoState } from '../audio/carStereo';
import {
  hasExplicitTeleportIntent,
  resolveTeleportTarget,
  TELEPORT_DESTINATIONS,
  TeleportDestinationSpec,
  TeleportRegionGroup,
} from '../world/teleportTargets';
import type { WorldDiscoveryEvent } from '../sim/worldEvents';
import type { PersonalizedRecommendation, RoutePriorityPreset, AStarResult } from '../sim/mathModels';
import {
  HIGHWAY_TRAFFIC_CAMERAS,
  TrafficCameraPose,
} from '../sim/trafficCameras';
import {
  GeofencedMicroClimate,
  resolveEffectiveSeason,
  SeasonId,
} from '../world/weatherState';
import { formatClockAmPm } from '../sim/timeOfDay';
import {
  findUpcomingSpeedCamera,
  NextTurnNotification,
} from '../sim/turnNotifications';
import type { CommandResult } from '../game/commandConsole';
import {
  buildElevationCorridorMetrics,
  ElevationProfilePanel,
} from './elevationProfile';
import type { GpsExitAlert } from '../sim/gpsEventEmitter';
import { CockpitVoiceCommandController } from '../audio/voiceCommandController';
import type { ParsedVoiceCommand } from '../audio/voiceCommandParser';
import {
  LIVE_TRANSLATE_LANGUAGES,
  LiveTranslateClient,
  LiveTranslateState,
} from '../audio/liveTranslateClient';
import {
  CORRIDOR_WAYPOINT_CATALOG,
  findNearestCatalogWaypoint,
  LandmarkWaypointMeta,
} from './landmarkThumbnails';
import { resolveWaypointImageSrc } from './landmarkImages';
import {
  computeChandigarhToKmpVista,
  EXPERIMENT_SCENARIOS,
  ExperimentId,
  ROUTE_COMPARISON_OPTIONS,
  RouteComparisonId,
  simulateEvCorridorJourney,
} from '../sim/experimentLab';
import {
  formatMinecraftWorldTag,
  JournalEntry,
  JourneySaveState,
  SavedPinMarker,
  WorldCoordinateSnapshot,
} from '../sim/saveSystem';
import {
  UPCOMING_MINIMAP_HEIGHT,
  UPCOMING_MINIMAP_WIDTH,
  UpcomingJunctionFeature,
  computeMinimapZoomProfile,
  detectComplexFeatureAhead,
  extractUpcomingRoutePreview,
  findUpcomingJunctionFeature,
  renderUpcomingMinimapSvg,
} from './upcomingMinimap';
import type { TurnSignalMode } from '../audio/engineAndIndicatorLogic';
import {
  computeDetailedRouteStats,
  computeFuelRemainingPct,
} from './routeStatsLogic';
import type { CabinClimateAction, CabinClimateState } from '../sim/cabinClimate';
import {
  buildTelemetryMarkdownDebrief,
  createInitialRouteMathState,
  RouteMathInspectorState,
} from '../sim/routeMathEngine';
import { renderMathTelemetrySection } from './mathTelemetryInspector';
import type { AutonomyModeLabel } from '../sim/autoCalibrationMode';
import { VEHICLE_CATALOG, VEHICLE_IDS, type PlayerVehicleId } from '../sim/vehicleCatalog';
import type { GeographicRoute } from '../world/geographicRoute';
import { GarageRouteDrawer } from './garageDrawer';
import { MotorsportTelemetryHud } from './motorsportTelemetryHud';
import { iconSvg } from './lucideIcons';
import { Activity, Car, Gauge } from 'lucide';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
export type { CameraMode };

export interface SaveSystemViewSnapshot {
  discoveredWaypoints: string[];
  savedMarkers: SavedPinMarker[];
  journalEntries: JournalEntry[];
  evBatteryPct: number;
  activeExperimentId: ExperimentId | null;
}

export interface HudCallbacks {
  onSelectVehicle?: (id: PlayerVehicleId) => void;
  onStartDrive: () => void;
  onContinueSaved?: () => void;
  onResume: () => void;
  onPause: () => void;
  onRestart: () => void;
  onReturnToTitle: () => void;
  onKeepExploring: () => void;
  onReverseDirection: () => void;
  onSpawnCar: () => void;
  onClearCars: () => void;
  onToggleSpeedLimit: () => void;
  onMaxSpeedChange: (kmh: number) => void;
  onWeatherChange: (weather: WeatherMode) => void;
  onTimeOfDayChange: (timeOfDay: TimeOfDayMode) => void;
  onHillVisibilityChange: (mode: HillVisibilityMode) => void;
  onCycleCamera: () => void;
  onToggleExplore: () => void;
  onToggleMute: () => void;
  onToggleAmbient: () => void;
  onToggleVoiceAlerts: () => void;
  onToggleRadio: () => void;
  onSelectRadioStation: (stationId: RadioStationId) => void;
  onRadioVolumeChange: (volume: number) => void;
  onJumpToLandmark: (segmentId: string, t: number, odometerKmHint: number) => void;
  onTeleportByQuery?: (query: string) => {
    ok: boolean;
    label?: string;
    message: string;
    km?: number;
    elevationM?: number;
  };
  onAskAiCopilot: (question?: string) => Promise<AiCopilotReply>;
  onExecuteCommand: (raw: string) => CommandResult;
  onGetCoordsSnapshot: () => WorldCoordinateSnapshot;
  onGetSaveSnapshot: () => SaveSystemViewSnapshot;
  onSaveCheckpoint: () => JourneySaveState | null;
  onLoadSavedCheckpoint: () => boolean;
  onClearSavedCheckpoint: () => void;
  onSavePinMarker: (
    label: string,
    overrideTarget?: {
      segmentId: string;
      km: number;
      lat: number;
      lon: number;
      elevationM: number;
    }
  ) => SavedPinMarker | null;
  onDeletePinMarker: (id: string) => void;
  onAddJournalEntry: (
    title: string,
    note: string,
    capturePhoto: boolean
  ) => JournalEntry | null;
  onApplyExperiment: (id: ExperimentId) => void;
  onRevertExperiment: () => void;
  onGetHudViewMode?: () => HudViewMode;
  onSetHudViewMode?: (mode: HudViewMode) => void;
  onCycleHudMode?: () => HudViewMode;
  onSelectDestination?: (destId: SelectableDestinationId) => void;
  onSelectAndJumpDestination?: (destId: SelectableDestinationId) => void;
  onToggleAutopilot?: () => boolean;
  onGetDestinationId?: () => SelectableDestinationId;
  onSelectSeason?: (season: SeasonId) => void;
  onGetSeason?: () => SeasonId;
  onSetTimeHours?: (hours: number) => void;
  onGetUpcomingDestinations?: () => DestinationEstimate[];
  onRateDiscoveryEvent?: (eventId: string, liked: boolean) => PersonalizedRecommendation;
  onDismissDiscoveryEvent?: (eventId: string) => void;
  onExploreDiscoveryEvent?: (eventId: string) => void;
  onCaptureDiscoveryPhoto?: (eventId: string) => JournalEntry | null;
  onSolveAStarRoute?: (priority: RoutePriorityPreset) => AStarResult | null;
  onGetBayesianRecommendation?: () => PersonalizedRecommendation;
  onEvaluateDriveDecision?: () => Promise<{
    ok: boolean;
    answers?: Record<string, unknown>;
    error?: string;
  }>;
  onToggleTrafficCamera?: () => void;
  onSelectTrafficCamera?: (index: number) => void;
  onStepTrafficCamera?: (delta: number) => void;
  onToggleTurnSignal?: (requested: Exclude<TurnSignalMode, 'off'>) => void;
  onToggleStereo?: () => CarStereoState;
  onLoadStereoFile?: (file: File) => Promise<CarStereoState>;
  onToggleWindowsDown?: () => CarStereoState;
  onToggleNightShield?: () => boolean;
  onSetNightShield?: (enabled: boolean) => boolean;
  onGetNightShield?: () => boolean;
  onApplyClimateAction?: (action: CabinClimateAction) => CabinClimateState;
  onGetCabinClimate?: () => CabinClimateState;
  onGetMathInspectorState?: () => RouteMathInspectorState;
  onToggleRampAlign?: () => RouteMathInspectorState;
  onTriggerHornDipper?: () => void;
  onTriggerPitStopRecover?: () => RouteMathInspectorState;
  onSetPanRoute?: (
    startId: string,
    endId: string,
    targetMinutes?: number,
    autoStart?: boolean,
    geographicRoute?: GeographicRoute
  ) => CustomPanRoutePlan;
  onGetPanRouteInfo?: () => {
    startId: string;
    endId: string;
    targetMinutes: number;
    isCustom: boolean;
    plan: CustomPanRoutePlan | null;
  };
  onScrubRouteProgress?: (u01: number) => void;
}

export interface AiCopilotReply {
  ok: boolean;
  headline?: string;
  commentary?: string;
  routeTip?: string;
  provider?: string;
  diagnostics?: {
    progress: { percent: number | null; nextMilestonePct: number | null };
    clashes: { count: number; weightedSeverity: number };
    fallacies: { claimsEvaluated: number; taggedClaims: number; ratePct: number | null };
    driving: { riskScore: number };
    source: 'python' | 'fallback';
  };
  climateApplied?: string;
  nightShieldApplied?: boolean;
  teleportedTo?: {
    id: string;
    label: string;
    km: number;
    elevationM: number;
  };
  error?: string;
}

export {
  computeSpeedometerNeedleDeg,
  SPEEDO_MAX_DEG,
  SPEEDO_MAX_KMH,
  SPEEDO_MIN_DEG,
};

function buildSpeedometerSvgMarkup(): string {
  const cx = 87;
  const cy = 87;
  const rOuter = 74;
  const rTickMajor = 63;
  const rTickMinor = 68;
  const rLabel = 51;

  // Polar helper where 0 deg is straight UP (-Y in SVG)
  const polar = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return {
      x: cx + Math.cos(rad) * r,
      y: cy + Math.sin(rad) * r,
    };
  };

  const ticks: string[] = [];
  for (let kmh = 0; kmh <= SPEEDO_MAX_KMH; kmh += 10) {
    const deg =
      SPEEDO_MIN_DEG +
      (kmh / SPEEDO_MAX_KMH) * (SPEEDO_MAX_DEG - SPEEDO_MIN_DEG);
    const isMajor = kmh % 20 === 0;
    const isRed = kmh >= 120;
    const p1 = polar(deg, rOuter);
    const p2 = polar(deg, isMajor ? rTickMajor : rTickMinor);
    ticks.push(
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${
        isRed ? '#f87171' : isMajor ? '#f8fafc' : '#64748b'
      }" stroke-width="${isMajor ? '2.4' : '1.4'}" stroke-linecap="round" />`
    );

    if (isMajor) {
      const lp = polar(deg, rLabel);
      ticks.push(
        `<text x="${lp.x.toFixed(1)}" y="${(lp.y + 3.5).toFixed(1)}" text-anchor="middle" fill="${
          isRed ? '#fca5a5' : '#cbd5e1'
        }" font-size="10.5" font-weight="700" font-family="sans-serif">${kmh}</text>`
      );
    }
  }

  // Arc helper for background track & redline zone
  const arcPath = (startDeg: number, endDeg: number, r: number) => {
    const start = polar(startDeg, r);
    const end = polar(endDeg, r);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  };

  const trackArc = arcPath(SPEEDO_MIN_DEG, SPEEDO_MAX_DEG, 74);
  const redStartDeg = computeSpeedometerNeedleDeg(125);
  const redArc = arcPath(redStartDeg, SPEEDO_MAX_DEG, 74);

  return `
    <svg viewBox="0 0 174 174" width="174" height="174" style="display:block;" aria-label="Circular Speedometer Gauge">
      <defs>
        <linearGradient id="speedoArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="65%" stop-color="#f59e0b" />
          <stop offset="100%" stop-color="#ef4444" />
        </linearGradient>
      </defs>
      <path d="${trackArc}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="5" stroke-linecap="round" />
      <path d="${redArc}" fill="none" stroke="rgba(239,68,68,0.55)" stroke-width="5" stroke-linecap="round" />
      <path id="speedo-progress-arc" d="${trackArc}" fill="none" stroke="url(#speedoArcGrad)" stroke-width="5" stroke-linecap="round" stroke-dasharray="336" stroke-dashoffset="336" />
      ${ticks.join('')}
      <!-- Rotating Needle via CSS transform -->
      <g id="speedo-needle" class="speedo-needle" style="transform: rotate(${SPEEDO_MIN_DEG}deg);">
        <polygon points="84.5,92 87,24 89.5,92" fill="#f97316" />
        <polygon points="85.8,92 87,26 88.2,92" fill="#fef3c7" opacity="0.85" />
      </g>
      <circle cx="87" cy="87" r="9" fill="#1e293b" stroke="#94a3b8" stroke-width="2" />
      <circle cx="87" cy="87" r="4" fill="#f97316" />
    </svg>
  `;
}

function buildCockpitSpeedoSvgMarkup(): string {
  const cx = 66;
  const cy = 66;
  const rOuter = 57;
  const rMajor = 48;
  const rMinor = 52;
  const rLabel = 38;
  const polar = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r };
  };
  const arcPath = (startDeg: number, endDeg: number, r: number) => {
    const s = polar(startDeg, r);
    const e = polar(endDeg, r);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
  };
  const ticks: string[] = [];
  for (let kmh = 0; kmh <= SPEEDO_MAX_KMH; kmh += 10) {
    const deg = computeSpeedometerNeedleDeg(kmh);
    const isMajor = kmh % 20 === 0;
    const isRed = kmh >= 120;
    const p1 = polar(deg, rOuter);
    const p2 = polar(deg, isMajor ? rMajor : rMinor);
    ticks.push(
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${
        isRed ? '#f87171' : isMajor ? '#f8fafc' : '#64748b'
      }" stroke-width="${isMajor ? '2' : '1.2'}" stroke-linecap="round" />`
    );
    if (isMajor && kmh % 40 === 0) {
      const lp = polar(deg, rLabel);
      ticks.push(
        `<text x="${lp.x.toFixed(1)}" y="${(lp.y + 3).toFixed(1)}" text-anchor="middle" fill="${
          isRed ? '#fca5a5' : '#cbd5e1'
        }" font-size="9" font-weight="800" font-family="sans-serif">${kmh}</text>`
      );
    }
  }
  const trackArc = arcPath(SPEEDO_MIN_DEG, SPEEDO_MAX_DEG, 57);
  const redArc = arcPath(computeSpeedometerNeedleDeg(120), SPEEDO_MAX_DEG, 57);
  return `
    <svg viewBox="0 0 132 132" width="122" height="122" style="display:block;" aria-label="Cockpit Speedometer Gauge">
      <defs>
        <linearGradient id="cockpitArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="68%" stop-color="#f59e0b" />
          <stop offset="100%" stop-color="#ef4444" />
        </linearGradient>
      </defs>
      <path d="${trackArc}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="4.2" stroke-linecap="round" />
      <path d="${redArc}" fill="none" stroke="rgba(239,68,68,0.55)" stroke-width="4.2" stroke-linecap="round" />
      <path id="dash-speedo-arc" d="${trackArc}" fill="none" stroke="url(#cockpitArcGrad)" stroke-width="4.2" stroke-linecap="round" stroke-dasharray="258" stroke-dashoffset="258" />
      ${ticks.join('')}
      <g id="dash-speedo-needle" class="dash-speedo-needle" style="transform: rotate(${SPEEDO_MIN_DEG}deg);">
        <polygon points="64.2,70 66,18 67.8,70" fill="#f97316" />
        <polygon points="65.2,70 66,20 66.8,70" fill="#fef3c7" opacity="0.88" />
      </g>
      <circle cx="66" cy="66" r="7.5" fill="#0f172a" stroke="#94a3b8" stroke-width="1.6" />
      <circle cx="66" cy="66" r="3.2" fill="#f97316" />
    </svg>
  `;
}

function buildCockpitFuelSvgMarkup(): string {
  const cx = 52;
  const cy = 54;
  const rOuter = 40;
  const polar = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r };
  };
  const arcPath = (startDeg: number, endDeg: number, r: number) => {
    const s = polar(startDeg, r);
    const e = polar(endDeg, r);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
  };
  const minDeg = -112;
  const maxDeg = 112;
  const ticks: string[] = [];
  for (let i = 0; i <= 8; i++) {
    const frac = i / 8;
    const deg = minDeg + frac * (maxDeg - minDeg);
    const isMajor = i % 2 === 0;
    const isReserve = i <= 1;
    const p1 = polar(deg, rOuter);
    const p2 = polar(deg, isMajor ? rOuter - 8 : rOuter - 5);
    ticks.push(
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${
        isReserve ? '#f87171' : isMajor ? '#f8fafc' : '#64748b'
      }" stroke-width="${isMajor ? '2' : '1.2'}" stroke-linecap="round" />`
    );
  }
  const ePos = polar(minDeg, rOuter - 15);
  const halfPos = polar(0, rOuter - 14);
  const fPos = polar(maxDeg, rOuter - 15);

  return `
    <svg viewBox="0 0 104 104" width="96" height="96" style="display:block;" aria-label="Cockpit Fuel Gauge">
      <path d="${arcPath(minDeg, maxDeg, rOuter)}" fill="none" stroke="rgba(148,163,184,0.24)" stroke-width="3.6" stroke-linecap="round" />
      <path d="${arcPath(minDeg, -62, rOuter)}" fill="none" stroke="rgba(239,68,68,0.75)" stroke-width="4" stroke-linecap="round" />
      ${ticks.join('')}
      <text x="${ePos.x.toFixed(1)}" y="${(ePos.y + 3).toFixed(1)}" text-anchor="middle" fill="#f87171" font-size="9" font-weight="900" font-family="sans-serif">E</text>
      <text x="${halfPos.x.toFixed(1)}" y="${(halfPos.y + 3).toFixed(1)}" text-anchor="middle" fill="#94a3b8" font-size="8" font-weight="700" font-family="sans-serif">1/2</text>
      <text x="${fPos.x.toFixed(1)}" y="${(fPos.y + 3).toFixed(1)}" text-anchor="middle" fill="#4ade80" font-size="9" font-weight="900" font-family="sans-serif">F</text>
      <g id="dash-fuel-needle" class="dash-fuel-needle" style="transform: rotate(${maxDeg}deg);">
        <polygon points="50.5,58 52,19 53.5,58" fill="#fbbf24" />
      </g>
      <circle cx="52" cy="54" r="6" fill="#0f172a" stroke="#94a3b8" stroke-width="1.5" />
      <circle cx="52" cy="54" r="2.6" fill="#fbbf24" />
    </svg>
  `;
}

function buildCockpitBrakeRotorSvgMarkup(arcId: string, discId: string): string {
  return `
    <svg class="brake-rotor-svg" viewBox="0 0 52 52" width="44" height="44" aria-hidden="true">
      <circle cx="26" cy="26" r="20" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="4" />
      <circle id="${arcId}" cx="26" cy="26" r="20" fill="none" stroke="#38bdf8" stroke-width="4" stroke-linecap="round" stroke-dasharray="125.6" stroke-dashoffset="125.6" transform="rotate(-90 26 26)" style="transition: stroke 240ms ease, stroke-dashoffset 140ms linear;" />
      <g id="${discId}" class="brake-rotor-disc" style="color: #38bdf8;">
        <circle cx="26" cy="26" r="13.5" fill="rgba(148,163,184,0.16)" stroke="currentColor" stroke-width="1.8" />
        <circle cx="26" cy="26" r="5.5" fill="#0f172a" stroke="rgba(226,232,240,0.45)" stroke-width="1.2" />
        <line x1="26" y1="14.2" x2="29.5" y2="18.2" stroke="rgba(248,250,252,0.55)" stroke-width="1.2" stroke-linecap="round" />
        <line x1="37.8" y1="26" x2="33.8" y2="29.5" stroke="rgba(248,250,252,0.55)" stroke-width="1.2" stroke-linecap="round" />
        <line x1="26" y1="37.8" x2="22.5" y2="33.8" stroke="rgba(248,250,252,0.55)" stroke-width="1.2" stroke-linecap="round" />
        <line x1="14.2" y1="26" x2="18.2" y2="22.5" stroke="rgba(248,250,252,0.55)" stroke-width="1.2" stroke-linecap="round" />
      </g>
      <path d="M 38.5 14.5 A 17 17 0 0 1 43 27" fill="none" stroke="#f97316" stroke-width="3.2" stroke-linecap="round" opacity="0.88" />
    </svg>
  `;
}

export class GameHud {
  private root: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private playingEl: HTMLDivElement;
  private pauseEl: HTMLDivElement;
  private arrivalEl: HTMLDivElement;

  // Live HUD refs
  private roadNameEl: HTMLElement;
  private regionNameEl: HTMLElement;
  private gpsEl: HTMLElement;
  private odometerEl: HTMLElement;
  private aerialEl: HTMLElement;
  private timerEl: HTMLElement;
  private weatherIndicatorEl: HTMLElement;
  private weatherIndIconEl: HTMLElement;
  private weatherIndTagEl: HTMLElement;
  private weatherIndDetailEl: HTMLElement;
  private mistVignetteEl: HTMLElement;
  private nextTurnBannerEl: HTMLElement;
  private ntArrowEl: HTMLElement;
  private ntTitleEl: HTMLElement;
  private ntDistEl: HTMLElement;
  private ntLanesEl: HTMLElement;
  private ntKeyEl: HTMLElement;
  private ntSubEl: HTMLElement;
  private gpsExitAlertEl: HTMLElement;
  private gpsExitBadgeEl: HTMLElement;
  private gpsExitTitleEl: HTMLElement;
  private gpsExitDistEl: HTMLElement;
  private gpsExitSubEl: HTMLElement;
  private eventToastEl: HTMLElement;
  private speedNumEl: HTMLElement;
  private speedNeedleEl: SVGGElement;
  private speedArcEl: SVGPathElement;
  private limitBadgeEl: HTMLElement;
  private limitStatusEl: HTMLElement;

  // Dock controls
  private dockWrapperEl: HTMLElement;
  private dockToggleBtn: HTMLButtonElement;
  private spawnCarBtn: HTMLButtonElement;
  private clearCarsBtn: HTMLButtonElement;
  private limitToggleBtn: HTMLButtonElement;
  private maxSpeedInput: HTMLInputElement;
  private maxSpeedLabel: HTMLElement;
  private weatherCycleBtn: HTMLButtonElement;
  private weatherHudBtn: HTMLButtonElement;
  private weatherSelect: HTMLSelectElement;
  private timeOfDaySelect: HTMLSelectElement;
  private hillVisSelect: HTMLSelectElement;
  private cameraBtn: HTMLButtonElement;
  private tripSummaryBtn: HTMLButtonElement;
  private liveMapBtn: HTMLButtonElement;
  private elevationToggleBtn: HTMLButtonElement;
  private aiToggleBtn: HTMLButtonElement;
  private nightToggleBtn: HTMLButtonElement;
  private reverseDirBtn: HTMLButtonElement;
  private exploreToggleBtn: HTMLButtonElement;
  private exploreBannerEl: HTMLElement;
  private voiceToggleBtn: HTMLButtonElement;
  private ambientToggleBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private autopilotBtn: HTMLButtonElement;
  private quickDestSelect: HTMLSelectElement;
  private jumpSelect: HTMLSelectElement;

  // Cockpit In-Car Radio + Voice & Photo Capture refs
  private radioPanelEl: HTMLElement;
  private radioFreqEl: HTMLElement;
  private radioTitleEl: HTMLElement;
  private radioSubEl: HTMLElement;
  private radioPwrBtn: HTMLButtonElement;
  private radioNatureBtn: HTMLButtonElement;
  private radioTrafficBtn: HTMLButtonElement;
  private radioVolInput: HTMLInputElement;
  private currentRadioState: RadioPlayerState = createInitialRadioState();
  private cockpitPhotoBtn!: HTMLButtonElement;
  private cockpitVoiceBtn!: HTMLButtonElement;
  private cockpitVoiceStatusEl!: HTMLElement;
  private voiceController!: CockpitVoiceCommandController;

  // Unobstructed Bottom Status Bar & Discovery Card
  private hudBottomBarEl!: HTMLElement;
  private bottomBarTelemetryEl!: HTMLElement;
  private bottomBarAheadEl!: HTMLElement;
  private bottomBarBadgesEl!: HTMLElement;
  private bottomHudModeBtn!: HTMLButtonElement;
  private discoveryCardEl!: HTMLElement;
  private discoveryIconEl!: HTMLElement;
  private discoveryTitleEl!: HTMLElement;
  private discoverySubEl!: HTMLElement;
  private activeDiscoveryEvent: WorldDiscoveryEvent | null = null;
  private hudViewMode: HudViewMode = 'driving';

  // Trip Summary, Elevation Profile & Google Maps Modals + Quota Banner
  private continueSavedBtn!: HTMLButtonElement;
  private coordsChunkEl!: HTMLElement;
  private quotaBannerEl: HTMLDivElement;
  private tripSummaryEl: HTMLDivElement;
  private tripSummaryContentEl: HTMLElement;
  private tripSummaryCloseBtn: HTMLButtonElement;
  private gmapModalEl: HTMLDivElement;
  private gmapCloseBtn: HTMLButtonElement;
  private gmapController: GoogleMapsCorridorController;
  private elevationModalEl: HTMLDivElement;
  private elevationCloseBtn: HTMLButtonElement;
  private elevationStatsEl: HTMLElement;
  private elevationChartHostEl: HTMLElement;
  private elevationRouteSummaryEl!: HTMLElement;
  private elevBayesianBannerEl!: HTMLElement;
  private elevAStarMetricsEl!: HTMLElement;
  private elevationWaypointHostEl!: HTMLElement;
  private elevationPanel: ElevationProfilePanel;
  private activeComparisonRoute: RouteComparisonId = 'kmp_direct';
  private activeAStarPriority: RoutePriorityPreset = 'fastest';
  private selectedWaypoint: LandmarkWaypointMeta = CORRIDOR_WAYPOINT_CATALOG[2];

  // What-If Experiment Lab, World Save/Journal, Fast Travel, Planning Hub & Route Directory Modals
  private labToggleBtn!: HTMLButtonElement;
  private saveToggleBtn!: HTMLButtonElement;
  private teleportToggleBtn!: HTMLButtonElement;
  private planHubBtn!: HTMLButtonElement;
  private trafficCamToggleBtn!: HTMLButtonElement;
  private trafficCamHudEl!: HTMLDivElement;
  private trafficCamBadgeEl!: HTMLElement;
  private trafficCamTitleEl!: HTMLElement;
  private trafficCamTelemetryEl!: HTMLElement;
  private trafficCamPrevBtn!: HTMLButtonElement;
  private trafficCamNextBtn!: HTMLButtonElement;
  private trafficCamCloseBtn!: HTMLButtonElement;
  private photoRestoreBtn!: HTMLButtonElement;
  private routeStatsBtn!: HTMLButtonElement;
  private routeStatsModalEl!: HTMLDivElement;
  private routeStatsCloseBtn!: HTMLButtonElement;
  private routeStatsContentEl!: HTMLElement;
  private signalLeftBtn!: HTMLButtonElement;
  private signalHazardBtn!: HTMLButtonElement;
  private signalRightBtn!: HTMLButtonElement;
  private dashTurnLeftEl: HTMLElement | null = null;
  private dashTurnRightEl: HTMLElement | null = null;
  private stereoToggleBtn!: HTMLButtonElement;
  private stereoMp3Btn!: HTMLButtonElement;
  private stereoMp3Input!: HTMLInputElement;
  private windowToggleBtn!: HTMLButtonElement;
  private nightShieldBtn!: HTMLButtonElement;
  private nightShieldActive = false;
  private latestCabinClimate: CabinClimateState | null = null;
  private speedCamRadarEl!: HTMLElement;
  private radarIconEl!: HTMLElement;
  private radarHeadlineEl!: HTMLElement;
  private radarSubEl!: HTMLElement;
  private radarDistEl!: HTMLElement;
  private cockpitOverlayEl: HTMLElement | null = null;
  private lastGearPillState: CockpitGearPillState | null = null;
  private gearShiftTimer: number | null = null;
  private prevBrakeTempC = 35;
  private hudBrakePillEl!: HTMLElement;
  private hudBrakeArcEl!: SVGCircleElement;
  private hudBrakeDiscEl!: SVGGElement;
  private hudBrakeTempValEl!: HTMLElement;
  private hudBrakeFadeBarEl!: HTMLElement;
  private hudBrakeFadeLblEl!: HTMLElement;
  private cockpitBrakePodEl: HTMLElement | null = null;
  private dashBrakeArcEl: SVGCircleElement | null = null;
  private dashBrakeDiscEl: SVGGElement | null = null;
  private dashBrakeTempEl: HTMLElement | null = null;
  private dashBrakeFadeBarEl: HTMLElement | null = null;
  private dashBrakeFadeTextEl: HTMLElement | null = null;
  private labModalEl!: HTMLDivElement;
  private labCloseBtn!: HTMLButtonElement;
  private labContentEl!: HTMLElement;
  private saveModalEl!: HTMLDivElement;
  private saveCloseBtn!: HTMLButtonElement;
  private saveContentEl!: HTMLElement;
  private teleportModalEl!: HTMLDivElement;
  private teleportCloseBtn!: HTMLButtonElement;
  private teleportContentEl!: HTMLElement;
  private planningHubModalEl!: HTMLDivElement;
  private planningHubCloseBtn!: HTMLButtonElement;
  private planningHubContentEl!: HTMLElement;
  private routeDirModalEl!: HTMLDivElement;
  private routeDirCloseBtn!: HTMLButtonElement;
  private routeDirContentEl!: HTMLElement;
  private routeDirSearchQuery = '';
  private routeDirFilter: 'all' | 'junctions' | 'towns' | 'tolls' = 'all';

  // Pan-North India Route Planner & Dock Progress Scrubber
  private panStartSelect!: HTMLSelectElement;
  private panEndSelect!: HTMLSelectElement;
  private panSwapBtn!: HTMLButtonElement;
  private panPreviewMetaEl!: HTMLElement;
  private panRouteChainEl!: HTMLElement;
  private panBiomeStripEl!: HTMLElement;
  private selectedPanStartId = 'gurugram';
  private selectedPanEndId = 'kasauli';
  private selectedPanMinutes = 7;
  private garageDrawer!: GarageRouteDrawer;
  private telemetryHud!: MotorsportTelemetryHud;
  private telemetryToggleBtn!: HTMLButtonElement;
  private loadedRoadRoute?: { startId: string; endId: string; route: GeographicRoute };
  private roadRouteRequest = 0;
  private routeScrubInput!: HTMLInputElement;
  private routeScrubPctEl!: HTMLElement;
  private isScrubbingProgress = false;
  private lastCommittedScrubVal: number | null = null;

  private gpsAlertTimer: number | null = null;
  private currentWeatherMode: WeatherMode = 'auto';
  private currentMicroClimate: GeofencedMicroClimate | null = null;
  private currentLiveWeatherOverride: LiveWeatherOverride | null = null;
  private liveWeatherTempC: number | null = null;
  private liveWeatherCondition: string | null = null;
  private latestPlayerSnapshot: PlayerVehicleState | null = null;
  private onQuotaExceeded = () => {
    this.quotaBannerEl.classList.remove('hidden');
  };

  // AI Co-Pilot Drawer + Live Translation & Decisions Risk Check
  private aiDrawerEl: HTMLElement;
  private aiCloseBtn: HTMLButtonElement;
  private aiStatusEl: HTMLElement;
  private aiTeleportBadgeEl!: HTMLElement;
  private aiClimateBadgeEl!: HTMLElement;
  private aiHeadlineEl: HTMLElement;
  private aiCommentaryEl: HTMLElement;
  private aiTipEl: HTMLElement;
  private aiDiagnosticsEl: HTMLElement;
  private aiErrorEl: HTMLElement;
  private aiInputEl: HTMLInputElement;
  private aiSendBtn: HTMLButtonElement;
  private aiDecisionBtn!: HTMLButtonElement;
  private aiDecisionResultEl!: HTMLElement;
  private liveTranslateClient!: LiveTranslateClient;
  private liveTranslateLangSelect!: HTMLSelectElement;
  private liveTranslateToggleBtn!: HTMLButtonElement;
  private liveTranslateStatusEl!: HTMLElement;
  private liveTranslateInputEl!: HTMLElement;
  private liveTranslateOutputEl!: HTMLElement;
  private liveTranslateErrorEl!: HTMLElement;
  private aiOpen = false;
  private aiBusy = false;

  // Pause & Arrival stats
  private pauseStatsEl: HTMLElement;
  private arrivalKickerEl: HTMLElement;
  private arrivalTitleEl: HTMLElement;
  private arrivalDescEl: HTMLElement;
  private arrivalStatsEl: HTMLElement;
  private exploreBtn: HTMLButtonElement;
  private returnDriveBtn: HTMLButtonElement;

  // Command Console Bar ("/")
  private cmdBarEl: HTMLElement;
  private cmdToggleBtn: HTMLButtonElement;
  private cmdInputEl: HTMLInputElement;
  private cmdRunBtn: HTMLButtonElement;
  private cmdCloseBtn: HTMLButtonElement;

  // Bottom-Left Toggleable Corner Minimap Chip + Flat Drawer
  private bottomLeftMiniMapEl!: HTMLElement;
  private minimapChipBtn!: HTMLButtonElement;
  private minimapChipDistEl!: HTMLElement;
  private minimapDrawerEl!: HTMLElement;
  private minimapExpanded: boolean = HUD_FEATURE_FLAGS.minimapExpandedByDefault;
  private bottomLeftGoogleMiniMap: BottomLeftGoogleMiniMap;
  private upcomingMiniMapKickerEl: HTMLElement;
  private upcomingMiniMapSvg: SVGSVGElement;
  private upcomingMiniMapLabelEl: HTMLElement;
  private upcomingMiniMapSubEl: HTMLElement;

  private dockCollapsed = false;
  private lastSyncedCameraMode: CameraMode | null = null;
  private toastTimer: number | null = null;
  private lastHudUpdateMs = 0;
  private lastTripComputerUpdateMs = -1;
  private speedoSpring = createSpeedoSpringState(0);
  private lastNeedleStepMs = -1;
  private lastNeedleSpeedKmh = 0;
  private actPillEl!: HTMLElement;
  private autoCalPillEl!: HTMLElement;
  private nearJunctionOrRoundabout = false;
  private hasTurnAlert = false;
  private nearSpeedCamera = false;
  private latestTurnAlert: NextTurnNotification | null = null;
  private latestSpeedCameraAlert: NextTurnNotification | null = null;
  private latestJunctionFallback: UpcomingJunctionFeature | null = null;

  // Cockpit Trip Computer refs (refreshes every 5 seconds)
  private tcFuelEffEl!: HTMLElement;
  private tcAvgSpdEl!: HTMLElement;
  private tcDistLabelEl!: HTMLElement;
  private tcDistKasauliEl!: HTMLElement;
  private tcProgressLabelEl!: HTMLElement;
  private tcProgressPctEl!: HTMLElement;
  private tcProgressBarEl!: HTMLElement;
  private tcProgressFillEl!: HTMLElement;
  private tcGripEl!: HTMLElement;
  private tcClockEl!: HTMLElement;

  constructor(private network: RouteNetwork, private callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'game-ui';

    this.root.innerHTML = `
      <!-- GOOGLE MAPS QUOTA BANNER (CASE A) -->
      <div id="gmp-quota-banner" class="gmp-quota-banner hidden" role="status">
        <span>
          Google Maps Platform quota reached. If you are the app owner, visit
          <a
            href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
            target="_blank"
            rel="noopener noreferrer"
          >maps developer site</a>
          for instructions to update your account.
        </span>
      </div>

      <!-- ULTRA-LOW-LIGHT OLED NIGHT SHIELD VIGNETTE -->
      <div id="night-shield-vignette" class="night-shield-vignette" aria-hidden="true"></div>

      <!-- TITLE SCREEN -->
      <div id="screen-title" class="title-screen">
        <div class="title-main" style="max-width: 600px; margin-top: 12px;">
          <svg viewBox="0 0 540 132" width="430" height="106" style="display:block; max-width: 100%; height: auto;" aria-label="NH-Zero Pan-North India Open-Road and Mountain Simulator">
            <defs>
              <linearGradient id="shieldGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#0f766e" />
                <stop offset="100%" stop-color="#064e3b" />
              </linearGradient>
            </defs>
            <path d="M16 48 L66 14 L108 36 L152 6 L204 40 L246 20 L298 48 Z" fill="#1e293b" stroke="#94a3b8" stroke-width="2" />
            <path d="M138 18 L152 6 L166 18 L156 22 L152 17 L147 22 Z" fill="#f8fafc" />
            <rect x="16" y="42" width="146" height="28" rx="6" fill="url(#shieldGrad)" stroke="#fbbf24" stroke-width="2" />
            <text x="89" y="61" text-anchor="middle" fill="#fef3c7" font-size="12" font-weight="800" font-family="sans-serif" letter-spacing="0.8">NH-ZERO · NORTH INDIA</text>
            <text x="16" y="102" fill="#f8fafc" font-size="31" font-weight="900" font-family="sans-serif" letter-spacing="-0.4">PAN-NORTH INDIA DRIVE</text>
            <text x="16" y="124" fill="#fbbf24" font-size="12.5" font-weight="700" font-family="sans-serif" letter-spacing="1.0">26 CITIES · FRENET-SERRET BANKING · 5-AXIS BIOMES</text>
          </svg>

          <!-- PAN-NORTH INDIA ROUTE PLANNER -->
          <div id="pan-route-planner" class="pan-planner-card" role="region" aria-label="Pan-North India Route Planner">
            <label class="pan-select-field"><span>VEHICLE</span><select id="select-player-vehicle" class="hud-select">${VEHICLE_IDS.map((id) => `<option value="${id}">${VEHICLE_CATALOG[id].label}</option>`).join('')}</select></label>
            <div class="pan-preset-row" role="group" aria-label="Featured North India Corridors">
              ${PAN_NORTH_INDIA_PRESETS.map(
                (p, idx) =>
                  `<button class="pan-preset-chip${idx === 0 ? ' active' : ''}" type="button" data-start-id="${p.startId}" data-end-id="${p.endId}" title="${escapeHtml(p.subtitle)}">${escapeHtml(p.label)}</button>`
              ).join('')}
            </div>

            <div class="pan-select-row">
              <label class="pan-select-field">
                <span>ORIGIN</span>
                <select id="select-pan-start" class="hud-select" aria-label="Start City">
                  ${PAN_NORTH_INDIA_CITIES.map(
                    (c) =>
                      `<option value="${c.id}"${c.id === 'gurugram' ? ' selected' : ''}>${escapeHtml(c.name)} (${c.elevation_m}m)</option>`
                  ).join('')}
                </select>
              </label>
              <button id="btn-pan-swap" class="hud-pill-btn pan-swap-btn" type="button" title="Swap Origin &amp; Destination" aria-label="Swap Origin and Destination">⇄</button>
              <label class="pan-select-field">
                <span>DESTINATION</span>
                <select id="select-pan-end" class="hud-select" aria-label="Destination City">
                  ${PAN_NORTH_INDIA_CITIES.map(
                    (c) =>
                      `<option value="${c.id}"${c.id === 'kasauli' ? ' selected' : ''}>${escapeHtml(c.name)} (${c.elevation_m}m)</option>`
                  ).join('')}
                </select>
              </label>
              <div class="pan-pace-group" role="group" aria-label="Target Drive Duration">
                <button class="pan-pace-btn" type="button" data-minutes="5">5m</button>
                <button class="pan-pace-btn active" type="button" data-minutes="7">7m</button>
                <button class="pan-pace-btn" type="button" data-minutes="12">12m</button>
              </div>
            </div>

            <div class="pan-preview-row">
              <div id="pan-preview-meta" class="pan-preview-meta">Gurugram → Kasauli · 397.5 km · +1,335 m climb · ~7m drive</div>
              <div id="pan-route-chain" class="pan-route-chain" role="list" aria-label="Route Waypoint Progression"></div>
              <div id="pan-biome-strip" class="pan-biome-strip" aria-label="Corridor Biome Progression"></div>
              <svg id="pan-route-map" class="pan-route-map" viewBox="0 0 320 126" role="img" aria-label="Selected route map and elevation profile"></svg>
              <label class="pan-preview-scrub">Inspect route <input id="pan-preview-position" type="range" min="0" max="100" value="0" aria-label="Inspect route progress" /><output id="pan-preview-detail"></output></label>
              <button id="btn-map-route" class="hud-pill-btn" type="button">Load real road route · OpenStreetMap</button>
              <output id="map-route-status" class="pan-preview-meta" aria-live="polite">Offline route selected</output>
              <button id="btn-google-route-preview" class="hud-pill-btn" type="button">Destination map preview · Google / OpenStreetMap</button>
              <div id="google-route-preview" class="google-route-preview"></div>
              <div class="pan-media-controls"><button id="btn-place-images" class="hud-pill-btn" type="button">Destination photos</button><button id="btn-place-videos" class="hud-pill-btn" type="button">Destination videos</button></div>
              <div id="pan-place-media" class="pan-place-media" aria-live="polite"></div>
              <small>© OpenStreetMap contributors · Routing: OSRM · Elevation: Open-Meteo</small>
            </div>
          </div>
        </div>

        <div class="title-footer">
          <div class="title-cta-row">
            <button id="btn-start-drive" data-start="true" class="primary-cta" type="button">
              Start Drive
            </button>
            <button id="btn-continue-saved" class="hud-pill-btn ai-active hidden" type="button" style="padding: 13px 18px; font-size: 13.5px; font-weight: 800;">
              Continue Saved Journey
            </button>
            <button id="btn-garage-open" class="hud-pill-btn garage-open-cta" type="button" style="padding: 13px 18px; font-size: 13.5px; font-weight: 800;">
              ${iconSvg(Car, { size: 15 })} Garage &amp; Route
            </button>
          </div>
          <div class="title-hint">
            W / S Drive · A / D Steer · M / Tab Plan Hub · L Route Directory · / Cmd · U Elevation · I What-If · J Save · E Explore · V Cam · \` Telemetry · ⇧G Garage
          </div>
        </div>
      </div>

      <!-- PLAYING HUD -->
      <div id="screen-playing" class="hidden" style="position: fixed; inset: 0; pointer-events: none;">
        <!-- Top-Left Navigation, GPS Coordinates & Distance Cluster -->
        <div class="top-left-telemetry">
          <div style="font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; color: #fbbf24; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" id="hud-region">Gurugram, Haryana · NORTH → KASAULI</div>
          <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" id="hud-road">SPR (Southern Peripheral Rd)</div>
          <div style="font-size: 11px; font-weight: 600; color: #94a3b8; margin-top: 3px;" id="hud-gps">28.4065° N, 77.0319° E · 225 m ASL</div>
          <div id="hud-coords-chunk" class="hud-coord-tag">X:0 Y:225 Z:0 · Chunk (0, 0)</div>
          <div id="hud-act-pill" class="hud-act-pill" title="Variable route time scale">Act 1 · 1.2×</div>
          <div id="hud-autocal-pill" class="hud-autocal-pill hidden" title="Silent 25s driving-style auto-calibration">MODE: SCENIC CRUISE</div>
          <div style="display: flex; gap: 14px; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.1);">
            <div>
              <div style="font-size: 9.5px; color: #94a3b8; letter-spacing: 0.08em;">ROAD KM</div>
              <div style="font-size: 15px; font-weight: 800; color: #f8fafc;" id="hud-odo">0.0 km</div>
            </div>
            <div>
              <div style="font-size: 9.5px; color: #94a3b8; letter-spacing: 0.08em;">AERIAL KM</div>
              <div style="font-size: 15px; font-weight: 800; color: #38bdf8;" id="hud-aerial">0.0 km</div>
            </div>
            <div>
              <div style="font-size: 9.5px; color: #94a3b8; letter-spacing: 0.08em;">CLOCK</div>
              <div style="font-size: 15px; font-weight: 800; color: #fde68a;" id="hud-time">2:30 PM</div>
            </div>
          </div>
          <div id="hud-weather-indicator" class="weather-indicator-pill is-sun" role="status" aria-live="polite">
            <span id="weather-ind-icon" class="weather-ind-icon" aria-hidden="true">☀</span>
            <div class="weather-ind-body">
              <div id="weather-ind-tag" class="weather-ind-tag">HARYANA SUN</div>
              <div id="weather-ind-detail" class="weather-ind-detail">34°C · Golden Haze · Vis 2.8km</div>
            </div>
          </div>
        </div>

        <!-- Peripheral Atmospheric Mist Overlay (Kasauli Hills / Dense Fog) -->
        <div id="hud-mist-vignette" class="hud-mist-vignette" aria-hidden="true"></div>

        <!-- Top-Edge Directional Pill Banner with Lane-Assist Indicators -->
        <div id="hud-next-turn" class="next-turn-banner hidden" role="status" aria-live="polite">
          <div class="nt-arrow-box" id="nt-arrow">↱</div>
          <div class="nt-main">
            <div class="nt-top-row">
              <span class="nt-title" id="nt-title">Next Turn Ahead</span>
              <span class="nt-dist" id="nt-dist">180 m</span>
            </div>
            <div class="nt-bottom-row">
              <span class="nt-sub" id="nt-sub">Prepare to merge</span>
              <div class="nt-lanes" id="nt-lanes" aria-label="Lane assist indicators"></div>
              <span class="nt-key" id="nt-key">Press [D] Right</span>
            </div>
          </div>
        </div>

        <!-- Dedicated Speed Camera Radar Alert Pill -->
        <div id="hud-speed-camera-radar" class="speed-camera-radar hidden" role="alert" aria-live="assertive">
          <span class="radar-cam-icon" id="radar-cam-icon" aria-hidden="true">📷</span>
          <div class="radar-cam-body">
            <div class="radar-cam-headline" id="radar-cam-headline">SPEED CAMERA · LIMIT 60</div>
            <div class="radar-cam-sub" id="radar-cam-sub">NH-5 ANPR Enforcement</div>
          </div>
          <span class="radar-cam-dist" id="radar-cam-dist">160 m</span>
        </div>

        <!-- Top-Edge GPS Voice Maneuver Pill -->
        <div id="hud-gps-exit-alert" class="gps-exit-alert hidden" role="status" aria-live="polite">
          <div class="gps-exit-badge" id="gps-exit-badge">GPS EXIT</div>
          <div class="gps-exit-body">
            <div class="gps-exit-row">
              <span class="gps-exit-title" id="gps-exit-title">Upcoming Highway Exit</span>
              <span class="gps-exit-dist" id="gps-exit-dist">800 m</span>
            </div>
            <div class="gps-exit-sub" id="gps-exit-sub">Stay in exit lane</div>
          </div>
        </div>

        <!-- Event Toast (compact upper edge, clears junction & GPS exit alerts) -->
        <div id="hud-toast" class="hud-toast hidden" role="status" aria-live="polite"></div>

        <!-- Free-Explore On-Foot Banner -->
        <div id="hud-explore-banner" class="explore-banner hidden"></div>

        <!-- Minecraft-style "/" Command Console -->
        <div id="cmd-console-bar" class="cmd-console-bar hidden" role="search" aria-label="Road Trip Command Console">
          <input id="cmd-console-input" class="cmd-console-input" type="text" placeholder="/tp narkanda · /tp uttarakhand · /time set 2200 · /weather monsoon" maxlength="120" autocomplete="off" spellcheck="false" />
          <button id="btn-cmd-run" class="hud-pill-btn ai-active" type="button">Run</button>
          <button id="btn-cmd-close" class="hud-pill-btn" type="button" aria-label="Close Command Console">✕</button>
        </div>

        <!-- Live AI Traffic Simulation Cameras Feed Bar ([Q]) -->
        <div id="traffic-cam-hud" class="traffic-cam-hud hidden" role="region" aria-label="Live AI Highway Traffic Simulation Cameras">
          <div class="traffic-cam-header">
            <div class="traffic-cam-title-group">
              <span id="traffic-cam-live-badge" class="traffic-cam-live-badge">● LIVE CCTV · CAM-01</span>
              <span id="traffic-cam-title" class="traffic-cam-title">Gurugram SPR Interchange</span>
            </div>
            <span id="traffic-cam-telemetry" class="traffic-cam-telemetry">4 vehicles · 78 km/h avg</span>
          </div>
          <div class="traffic-cam-controls">
            <div class="traffic-cam-selector-row" role="group" aria-label="Highway Camera Checkpoints">
              ${HIGHWAY_TRAFFIC_CAMERAS.map(
                (cam, idx) =>
                  `<button class="traffic-cam-chip${idx === 0 ? ' active' : ''}" type="button" data-cam-index="${idx}" title="${escapeHtml(cam.label)} (${cam.kmMark} km)">${cam.code}</button>`
              ).join('')}
            </div>
            <div class="traffic-cam-nav-row">
              <button id="btn-traffic-cam-prev" class="hud-pill-btn" type="button" tabindex="-1">◀ Prev</button>
              <button id="btn-traffic-cam-next" class="hud-pill-btn" type="button" tabindex="-1">Next ▶</button>
              <button id="btn-traffic-cam-close" class="hud-pill-btn active" type="button" tabindex="-1">Return to Car [Q] ✕</button>
            </div>
          </div>
        </div>

        <!-- FIRST-PERSON DRIVER'S PERSPECTIVE 2D DASHBOARD OVERLAY -->
        <div id="cockpit-2d-overlay" class="cockpit-overlay hidden" aria-label="First-Person Driver Dashboard">
          <div class="cockpit-dash-cowl">
            <div class="cockpit-vent left${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}"></div>
            <div class="cockpit-cluster-pod">
              <div class="cockpit-gauge-ring" aria-label="Dashboard Speedometer">
                ${buildCockpitSpeedoSvgMarkup()}
                <div class="cockpit-dial-readout">
                  <div class="cockpit-gauge-val" id="dash-speed-num">0</div>
                  <div class="cockpit-gauge-unit">KM/H</div>
                </div>
              </div>
              <div class="cockpit-center-display">
                <div style="display:flex; align-items:center; gap:5px;">
                  <span id="dash-turn-left" class="cockpit-turn-lamp" aria-label="Left Turn Indicator">◀</span>
                  <div class="cockpit-gear-pill intensity-park" id="dash-gear" data-gear="P" data-intensity="park"><span class="gear-glyph">P</span></div>
                  <div class="cockpit-road-pill${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" id="dash-road-badge">SPR</div>
                  <span id="dash-turn-right" class="cockpit-turn-lamp" aria-label="Right Turn Indicator">▶</span>
                </div>
                <div class="cockpit-info-row"><span id="dash-temp">22°C</span> · <span id="dash-odometer">0.0 km</span></div>
                <div class="cockpit-sub-row" id="dash-elev">225 m ASL</div>
                <div id="cockpit-brake-pod" class="cockpit-brake-pod" aria-label="Brake Rotor Thermal and Fade Meter">
                  ${buildCockpitBrakeRotorSvgMarkup('dash-brake-arc', 'dash-brake-disc')}
                  <div class="cockpit-brake-meta">
                    <div class="cockpit-brake-head">
                      <span class="cockpit-brake-lbl">ROTOR</span>
                      <span id="dash-brake-temp" class="cockpit-brake-temp">35°C</span>
                    </div>
                    <div class="cockpit-brake-fade-track" role="meter" aria-label="Brake Efficiency Meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
                      <div id="dash-brake-fade-bar" class="cockpit-brake-fade-bar" style="width: 100%;"></div>
                    </div>
                    <div id="dash-brake-fade-text" class="cockpit-brake-fade-text">100% BITE</div>
                  </div>
                </div>
              </div>
              <div class="cockpit-gauge-ring small" aria-label="Dashboard Fuel Gauge">
                ${buildCockpitFuelSvgMarkup()}
                <div class="cockpit-dial-readout small">
                  <div class="cockpit-gauge-val small" id="dash-fuel-pct">100%</div>
                  <div class="cockpit-gauge-unit">FUEL</div>
                </div>
              </div>
            </div>

            <!-- Cockpit Trip Computer Overlay (refreshes every 5 seconds) -->
            <div id="cockpit-trip-computer" class="cockpit-trip-computer${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" aria-label="Cockpit Trip Computer">
              <div class="cockpit-tc-header">
                <span class="cockpit-tc-title">TRIP COMPUTER</span>
                <span class="cockpit-tc-badge" id="tc-clock">2:30 PM · 5s</span>
              </div>
              <div class="cockpit-tc-grid">
                <div class="cockpit-tc-cell">
                  <div class="cockpit-tc-lbl">FUEL EFF</div>
                  <div class="cockpit-tc-val eff" id="tc-fuel-eff">--.- km/L</div>
                </div>
                <div class="cockpit-tc-cell">
                  <div class="cockpit-tc-lbl">AVG SPD</div>
                  <div class="cockpit-tc-val" id="tc-avg-spd">0 km/h</div>
                </div>
                <div class="cockpit-tc-cell">
                  <div class="cockpit-tc-lbl" id="tc-dist-label">TO KASAULI</div>
                  <div class="cockpit-tc-val dist" id="tc-dist-kasauli">400.0 km</div>
                </div>
              </div>
              <div class="cockpit-tc-progress-wrap">
                <div class="cockpit-tc-progress-head">
                  <span id="tc-progress-label">REM TO KASAULI</span>
                  <span class="cockpit-tc-progress-pct" id="tc-progress-pct">100% left</span>
                </div>
                <div id="tc-progress-bar" class="cockpit-tc-progress-track" role="progressbar" aria-label="Distance remaining to destination percentage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
                  <div id="tc-progress-fill" class="cockpit-tc-progress-fill" style="width: 100%;"></div>
                </div>
              </div>
              <div class="cockpit-tc-footer">
                <span>ROAD FRICTION</span>
                <span class="cockpit-tc-grip" id="tc-grip">100% Dry</span>
              </div>
            </div>

            <!-- Cockpit Photo Capture & Voice Command Utility Pod -->
            <div id="cockpit-utility-pod" class="cockpit-utility-pod${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" aria-label="Cockpit Photo Capture and Voice Commands">
              <button id="btn-cockpit-photo" class="cockpit-action-btn photo" type="button" aria-label="Capture Road Photo to Journal" tabindex="-1">📸 Snap</button>
              <button id="btn-cockpit-voice" class="cockpit-action-btn voice" type="button" aria-label="Toggle Cockpit Voice Commands" tabindex="-1">🎙 Voice Cmd</button>
              <div id="cockpit-voice-status" class="cockpit-voice-status" role="status" aria-live="polite">Voice Ready</div>
            </div>

            <!-- In-Car Audio Radio Player Overlay -->
            <div id="cockpit-radio-panel" class="cockpit-radio-panel is-off${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" aria-label="In-Car Radio Player">
              <div class="cockpit-radio-header">
                <div class="cockpit-radio-freq-wrap">
                  <span id="radio-freq" class="cockpit-radio-freq">98.3 FM</span>
                  <span class="cockpit-radio-eq" aria-hidden="true">
                    <span class="eq-bar"></span>
                    <span class="eq-bar"></span>
                    <span class="eq-bar"></span>
                    <span class="eq-bar"></span>
                  </span>
                </div>
                <button id="btn-radio-pwr" class="cockpit-radio-pwr" type="button" aria-label="Toggle In-Car Radio (B)" tabindex="-1">PWR OFF [B]</button>
              </div>
              <div class="cockpit-radio-screen">
                <div id="radio-title" class="cockpit-radio-title">Radio Standby · Tap Station</div>
                <div id="radio-sub" class="cockpit-radio-sub">98.3 Himachal Nature · 104.2 Highway Traffic</div>
              </div>
              <div class="cockpit-radio-controls">
                <button id="btn-radio-nature" class="cockpit-radio-station-btn active" type="button" aria-label="Tune Himachal Nature Sounds" tabindex="-1">🌿 Nature</button>
                <button id="btn-radio-traffic" class="cockpit-radio-station-btn traffic" type="button" aria-label="Tune Highway Traffic Sounds" tabindex="-1">🛣 Traffic</button>
                <input id="input-radio-vol" class="cockpit-radio-vol" type="range" min="0" max="100" step="2" value="68" aria-label="Radio Volume" tabindex="-1" />
              </div>
            </div>

            <div class="cockpit-vent right${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}"></div>
          </div>
          <div class="cockpit-steering-rim${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" id="dash-steering-rim"></div>
        </div>

        <!-- Translucent Unobstructed Bottom Navigation Strip -->
        <div id="hud-bottom-bar" class="hud-bottom-bar" role="status" aria-label="Live Corridor Navigation Strip">
          <div class="bottom-bar-left">
            <span id="bottom-bar-telemetry" class="bottom-bar-telemetry">0 km/h · +0.0% →</span>
            <span id="bottom-bar-badges" class="bottom-bar-badges"></span>
            <div id="hud-turn-signals" class="turn-signal-strip" role="group" aria-label="Turn Signals and Hazards">
              <button id="btn-signal-left" class="turn-signal-btn" type="button" title="Left Indicator ([)" aria-label="Toggle Left Turn Signal" tabindex="-1">◀</button>
              <button id="btn-signal-hazard" class="turn-signal-btn hazard" type="button" title="Hazard Lights (\)" aria-label="Toggle Hazard Flashers" tabindex="-1">⚠</button>
              <button id="btn-signal-right" class="turn-signal-btn" type="button" title="Right Indicator (])" aria-label="Toggle Right Turn Signal" tabindex="-1">▶</button>
            </div>
          </div>
          <div id="bottom-bar-ahead" class="bottom-bar-ahead">Ahead: Chandigarh · Kasauli 400.0 km</div>
          <button id="btn-bottom-hud-mode" class="hud-pill-btn bottom-hud-mode-btn${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" type="button" aria-label="Cycle HUD View Mode" tabindex="-1">HUD: Driving ▾</button>
        </div>

        <!-- Non-Blocking World Discovery Card (Bottom-Right) -->
        <div id="hud-discovery-card" class="hud-discovery-card hidden" role="region" aria-label="World Discovery Event">
          <div class="discovery-card-head">
            <span id="discovery-card-icon" class="discovery-card-icon" aria-hidden="true">🍎</span>
            <div class="discovery-card-titles">
              <div id="discovery-card-title" class="discovery-card-title">Apple Orchard</div>
              <div id="discovery-card-sub" class="discovery-card-sub">Terraced mountain orchards</div>
            </div>
            <button id="btn-discovery-dismiss" class="discovery-mini-btn" type="button" aria-label="Dismiss Discovery Card" tabindex="-1">✕</button>
          </div>
          <div class="discovery-card-actions">
            <button id="btn-discovery-explore" class="hud-pill-btn active" type="button" tabindex="-1">Explore</button>
            <button id="btn-discovery-photo" class="hud-pill-btn" type="button" aria-label="Capture Discovery Photo" tabindex="-1">📸</button>
            <button id="btn-discovery-ai" class="hud-pill-btn ai-active" type="button" aria-label="Ask AI about discovery" tabindex="-1">✨ AI</button>
            <button id="btn-discovery-like" class="discovery-mini-btn" type="button" aria-label="Like Discovery" tabindex="-1">👍</button>
            <button id="btn-discovery-dislike" class="discovery-mini-btn" type="button" aria-label="Dislike Discovery" tabindex="-1">👎</button>
          </div>
        </div>

        <!-- Top-Right Compact Utility Controls (Unobstructed Windshield) -->
        <div class="top-right-controls">
          <select id="select-dest-quick" class="hud-select hud-interactive" aria-label="Select North India Destination" tabindex="-1">
            ${SELECTABLE_DESTINATIONS.map(
              (d) => `<option value="${d.id}">${escapeHtml(d.label)}</option>`
            ).join('')}
          </select>
          <button id="btn-night-shield" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Ultra-Low-Light OLED Night Shield Mode (L)" aria-pressed="false" tabindex="-1">
            <span>🛡️ OLED</span>
          </button>
          <button id="btn-autopilot" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Autopilot Cruise Mode (.)" tabindex="-1">
            <span>🤖 Auto [.]</span>
          </button>
          <button id="btn-route-stats" class="hud-pill-btn hud-interactive" type="button" aria-label="Open Route Statistics Panel (Z)" tabindex="-1">
            <span>📊 Stats [Z]</span>
          </button>
          <button id="btn-telemetry-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Motorsport Telemetry HUD (Backquote)" tabindex="-1">
            <span>${iconSvg(Activity, { size: 12 })} Telemetry [\`]</span>
          </button>
          <button id="btn-garage-dock" class="hud-pill-btn hud-interactive" type="button" aria-label="Open Garage and Route Selector (Shift+G)" tabindex="-1">
            <span>${iconSvg(Car, { size: 12 })} Garage [⇧G]</span>
          </button>
          <button id="btn-traffic-cam-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Live AI Traffic Simulation Cameras (Q)" tabindex="-1">
            <span>📹 Cams [Q]</span>
          </button>
          <button id="btn-planning-hub" class="hud-pill-btn hud-interactive active${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" type="button" aria-label="Open Route Planning Hub (M / Tab)" tabindex="-1">
            <span>⚙ Plan [M]</span>
          </button>
          <button id="btn-photo-restore" class="hud-pill-btn hud-interactive photo-restore-btn" type="button" aria-label="Exit Photo HUD Mode (M)" tabindex="-1">
            <span>👁 Show HUD [M]</span>
          </button>
          <button id="btn-teleport-modal" class="hud-pill-btn hud-interactive active" type="button" aria-label="Open Journey Map and Fast Travel (Y)" tabindex="-1">
            <span>🗺 Fast Travel [Y]</span>
          </button>
          <button id="btn-cmd-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Open Command Console (/)" tabindex="-1">
            <span>&gt;_ Cmd [/]</span>
          </button>
          <button id="btn-explore-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Step Out to Explore On Foot (E)" tabindex="-1">
            <span>🚶 Explore [E]</span>
          </button>
          <button id="btn-reverse-dir" class="hud-pill-btn hud-interactive" type="button" aria-label="Turn Around 180 Degrees (R)" tabindex="-1">
            <span>↻ Return [R]</span>
          </button>
          <button id="btn-weather-hud" class="hud-pill-btn hud-interactive" type="button" aria-label="Cycle Weather Clear, Rain, Fog" tabindex="-1">
            <span>🧭 Auto</span>
          </button>
          <button id="btn-night-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Night Drive (N)" tabindex="-1">
            <span>🌙 Night [N]</span>
          </button>
          <button id="btn-lab-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Open What-If Experiment Lab (I)" tabindex="-1">
            <span>🧪 Lab [I]</span>
          </button>
          <button id="btn-save-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Open World Save &amp; Photo Journal (J)" tabindex="-1">
            <span>💾 Save [J]</span>
          </button>
          <button id="btn-ai-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle AI Co-Pilot (G)" tabindex="-1">
            <span>AI [G]</span>
          </button>
          <button id="btn-voice-toggle" class="hud-pill-btn hud-interactive active" type="button" aria-label="Toggle GPS Exit Voice Alerts (X)" tabindex="-1">
            <span>🔊 Voice [X]</span>
          </button>
          <button id="btn-stereo-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Punjabi Escape Car Stereo (B)" tabindex="-1">
            <span>🎵 Stereo [B]</span>
          </button>
          <button id="btn-stereo-mp3" class="hud-pill-btn hud-interactive" type="button" aria-label="Load Local MP3 Into Car Stereo" tabindex="-1">
            <span>📂 MP3</span>
          </button>
          <input id="input-stereo-mp3" type="file" accept="audio/*" class="hidden" aria-hidden="true" />
          <button id="btn-window-toggle" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Cabin Windows Up or Down (O)" tabindex="-1">
            <span>🪟 Win: UP [O]</span>
          </button>
          <button id="btn-ambient-toggle" class="hud-pill-btn hud-interactive active${HUD_FEATURE_FLAGS.showExperimentalWidgets ? '' : ' hud-flagged-hidden'}" type="button" aria-label="Toggle Spatial Ambient Audio (O)" tabindex="-1">
            <span>🌬 Ambient [O]</span>
          </button>
          <button id="btn-mute" class="hud-pill-btn hud-interactive" type="button" aria-label="Toggle Mute (M)" tabindex="-1">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
            <span>Sound</span>
          </button>
          <button id="btn-pause" class="hud-pill-btn hud-interactive" type="button" aria-label="Pause Drive (Esc)" tabindex="-1">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
            <span>Pause</span>
          </button>
        </div>

        <!-- Bottom-Left Circular SVG/CSS Speedometer + Zone Limit Sign -->
        <div class="speedo-cluster">
          <div class="speedo-dial">
            ${buildSpeedometerSvgMarkup()}
            <div class="speedo-center-readout">
              <div style="font-size: 27px; line-height: 1; font-weight: 900; color: #f8fafc;" id="hud-speed">0</div>
              <div style="font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; color: #94a3b8; margin-top: 2px;">KM/H · <span id="hud-limit-status">LIMIT ON</span></div>
            </div>
          </div>
          <div class="speedo-side-stack" style="display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-bottom: 4px;">
            <div style="width: 46px; height: 46px; border-radius: 50%; background: #ffffff; border: 5px solid #dc2626; display: flex; align-items: center; justify-content: center; color: #0f172a; font-size: 16px; font-weight: 900; box-shadow: 0 6px 16px rgba(0,0,0,0.45);" id="hud-limit-badge" title="Zone Speed Limit">75</div>
            <div id="hud-brake-thermal-pill" class="hud-brake-thermal-pill" title="Brake Rotor Thermal &amp; Fade Meter" aria-label="Brake Rotor Temperature and Fade Meter">
              ${buildCockpitBrakeRotorSvgMarkup('hud-brake-arc', 'hud-brake-disc')}
              <div class="hud-brake-meta">
                <div class="hud-brake-top">
                  <span class="hud-brake-tag">BRAKE</span>
                  <span id="hud-brake-temp-val" class="hud-brake-temp-val">35°C</span>
                </div>
                <div class="hud-brake-track">
                  <div id="hud-brake-fade-fill" class="hud-brake-fill" style="width: 100%;"></div>
                </div>
                <div id="hud-brake-fade-lbl" class="hud-brake-fade-lbl">100% BITE</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Bottom-Left Toggleable Corner Minimap Chip + Flat Drawer -->
        <div id="bottom-left-minimap" class="bottom-left-minimap" aria-label="Route Mini-Map Control">
          <div id="minimap-drawer" class="minimap-drawer hidden">
            <div class="upcoming-minimap-header">
              <div id="upcoming-minimap-kicker" class="upcoming-minimap-kicker">CORRIDOR NAV · 760 M</div>
              <div id="upcoming-minimap-label" class="upcoming-minimap-label">SPR Corridor</div>
              <div id="upcoming-minimap-sub" class="upcoming-minimap-sub">Loading path…</div>
            </div>
            <div class="bottom-left-minimap-viewport">
              <div id="bottom-left-gmap" class="bottom-left-gmap-layer${HUD_FEATURE_FLAGS.embedGoogleTileInCornerMinimap ? '' : ' hidden'}"></div>
              <svg id="upcoming-minimap-svg" class="upcoming-minimap-svg" viewBox="0 0 ${UPCOMING_MINIMAP_WIDTH} ${UPCOMING_MINIMAP_HEIGHT}" width="${UPCOMING_MINIMAP_WIDTH}" height="${UPCOMING_MINIMAP_HEIGHT}" aria-label="Heading-up upcoming path visualizer"></svg>
            </div>
          </div>
          <button id="btn-minimap-chip" class="minimap-chip-btn" type="button" aria-expanded="false" aria-controls="minimap-drawer" aria-label="Toggle route minimap">
            <span class="minimap-chip-icon" aria-hidden="true">🗺</span>
            <span class="minimap-chip-text">Map</span>
            <span id="minimap-chip-dist" class="minimap-chip-dist hidden"></span>
          </button>
        </div>

        <!-- Collapsible Bottom-Center Control Dock -->
        <div id="dock-wrapper" class="dock-wrapper">
          <button id="btn-dock-toggle" class="dock-toggle" type="button" aria-label="Toggle Controls Dock (H)" tabindex="-1">▾ Hide Controls [H]</button>
          <div class="dock-panel">
            <button id="btn-spawn-car" class="hud-pill-btn" type="button" aria-label="Spawn Traffic Car (C)" tabindex="-1">+ Spawn Car (0)</button>
            <button id="btn-clear-cars" class="hud-pill-btn" type="button" aria-label="Clear Traffic Cars" tabindex="-1">Clear</button>
            <button id="btn-limit-toggle" class="hud-pill-btn active" type="button" aria-label="Toggle Speed Limit Enforcement" tabindex="-1">Limit: ON</button>
            <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700; color: #cbd5e1; padding: 0 3px;">
              <span>Max</span>
              <input id="input-max-speed" type="range" min="60" max="160" step="5" value="125" aria-label="Max Speed Control" style="width: 72px; cursor: pointer;" />
              <span id="label-max-speed" style="min-width: 50px;">125 km/h</span>
            </label>
            <button id="btn-weather-cycle" class="hud-pill-btn" type="button" aria-label="Cycle Weather Clear, Rain, Fog" tabindex="-1">Weather: Auto</button>
            <select id="select-weather" class="hud-select" aria-label="Weather and Season Mode" tabindex="-1">
              <option value="auto">Auto (Terrain)</option>
              <option value="summer">Clear</option>
              <option value="monsoon">Monsoon Rain</option>
              <option value="winter">Thick Mist</option>
              <option value="golden">Golden Sunset</option>
              <option value="live">Live Shivalik API</option>
            </select>
            <select id="select-time-of-day" class="hud-select" aria-label="Time of Day Lighting" tabindex="-1">
              <option value="day">Time: Day</option>
              <option value="dawn">Time: Dawn</option>
              <option value="golden">Time: Golden Hour</option>
              <option value="dusk">Time: Dusk</option>
              <option value="night">Time: Night</option>
            </select>
            <select id="select-hill-vis" class="hud-select" aria-label="Hill Visibility Range" tabindex="-1">
              <option value="auto">Hills: Auto</option>
              <option value="far">Hills: Far Horizon</option>
              <option value="near">Hills: Near Foothills</option>
            </select>
            <button id="btn-camera" class="hud-pill-btn" type="button" aria-label="Switch Camera View (V)" tabindex="-1">Cam: Chase</button>
            <button id="btn-trip-summary" class="hud-pill-btn" type="button" aria-label="Open 400 km Trip Summary" tabindex="-1">Trip Summary</button>
            <button id="btn-live-map" class="hud-pill-btn" type="button" aria-label="Open Google Maps Corridor View" tabindex="-1">Google Map</button>
            <button id="btn-elevation-toggle" class="hud-pill-btn" type="button" aria-label="Open Elevation Profile Chart (U)" tabindex="-1">📈 Elevation [U]</button>
            <select id="select-jump" class="hud-select" aria-label="Jump to Route Landmark" tabindex="-1">
              <option value="">Jump to Landmark…</option>
            </select>
            <label class="dock-scrubber-pill" title="Scrub 0–100% along active route">
              <span>Route</span>
              <input id="input-route-scrub" class="dock-scrub-input" type="range" min="0" max="99" step="1" value="0" aria-label="Scrub Route Progress 0 to 99 percent" tabindex="-1" />
              <span id="label-scrub-pct" class="dock-scrub-pct">0%</span>
            </label>
          </div>
        </div>

        <!-- Multi-provider AI Co-Pilot Drawer -->
        <div id="ai-copilot-drawer" class="ai-drawer hidden">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <div>
              <div style="font-size: 10.5px; font-weight: 800; letter-spacing: 0.1em; color: #60a5fa; text-transform: uppercase;">North India Highway Co-Pilot</div>
              <div style="font-size: 13.5px; font-weight: 700; color: #f8fafc;" id="ai-status">Ready for route briefing</div>
            </div>
            <button id="btn-ai-close" class="hud-pill-btn" type="button" style="padding: 4px 9px;" tabindex="-1">✕</button>
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 6px;">
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="" tabindex="-1">Briefing Here</button>
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="What landmarks, dhabas, or flyovers are ahead on this stretch?" tabindex="-1">Ahead &amp; Dhabas</button>
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="How does the current weather affect driving conditions through Chandigarh and Kasauli hills?" tabindex="-1">Weather &amp; Hills</button>
            <button id="btn-ai-decision-check" class="hud-pill-btn warn" type="button" tabindex="-1">⚡ AI Risk Check</button>
          </div>

          <div class="ai-teleport-chips" aria-label="AI Quick Teleport & Climate Actions">
            <button class="hud-pill-btn active ai-quick-btn" type="button" data-prompt="Take me to Chandigarh Sector 17" tabindex="-1">✈ Go: Sector 17</button>
            <button class="hud-pill-btn active ai-quick-btn" type="button" data-prompt="Teleport to Dharampur NH-5" tabindex="-1">✈ Go: Dharampur</button>
            <button class="hud-pill-btn active ai-quick-btn" type="button" data-prompt="Take me to Tata Myst Kasauli" tabindex="-1">✈ Go: Tata Myst</button>
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="Turn on windshield defroster" tabindex="-1">💨 Defrost Glass</button>
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="Set AC to 19" tabindex="-1">❄️ AC 19°C</button>
            <button class="hud-pill-btn ai-quick-btn" type="button" data-prompt="Turn on Night Shield OLED mode" tabindex="-1">🛡️ Night Shield</button>
          </div>

          <div id="ai-decision-result" class="ai-decision-result hidden" role="status"></div>

          <div class="ai-input-row">
            <input id="ai-question-input" class="ai-text-input" type="text" placeholder="Ask route, “Set AC to 19”, “Turn on defroster”, or “Take me to Kasauli”…" maxlength="220" />
            <button id="btn-ai-send" class="hud-pill-btn ai-active" type="button">Ask / Go</button>
          </div>

          <div id="ai-error" class="hidden" style="padding: 8px 10px; border-radius: 8px; background: rgba(153, 27, 27, 0.35); border: 1px solid rgba(248, 113, 113, 0.45); color: #fecaca; font-size: 12px; line-height: 1.4;"></div>

          <div id="ai-reply-box" style="padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08);">
            <div id="ai-teleport-badge" class="ai-teleport-badge hidden" role="status"></div>
            <div id="ai-climate-badge" class="ai-climate-badge hidden" role="status"></div>
            <div id="ai-headline" style="font-size: 14px; font-weight: 800; color: #fbbf24; margin-bottom: 4px;">NCR → Kasauli Navigator</div>
            <div id="ai-commentary" style="font-size: 12.5px; line-height: 1.48; color: #e2e8f0;">Click “Briefing Here”, tap a climate/defroster chip, or jump anywhere along Gurugram ↔ Chandigarh ↔ Tata Myst Kasauli.</div>
            <div id="ai-diagnostics" class="ai-diagnostics hidden" role="status" aria-live="polite"></div>
            <div id="ai-tip" style="margin-top: 8px; padding-top: 7px; border-top: 1px solid rgba(255,255,255,0.1); font-size: 12px; font-weight: 600; color: #93c5fd;">Tip: Try “Turn on windshield defroster”, “Set AC to 19”, or “Teleport to Kumarhatti”.</div>
          </div>

          <!-- Gemini Live Road Translator (gemini-4-live-translate) -->
          <div id="live-translate-box" class="live-translate-box">
            <div class="live-translate-head">
              <div>
                <div style="font-size: 10px; font-weight: 800; letter-spacing: 0.08em; color: #34d399; text-transform: uppercase;">Live Road Translator</div>
                <div id="live-translate-status" style="font-size: 11px; color: #cbd5e1;">Standby</div>
              </div>
              <div style="display: flex; align-items: center; gap: 5px;">
                <select id="select-live-translate-lang" class="hud-select" aria-label="Target Translation Language" style="padding: 4px 7px; font-size: 11px;">
                  ${LIVE_TRANSLATE_LANGUAGES.map(
                    (l) => `<option value="${l.code}">${l.label}</option>`
                  ).join('')}
                </select>
                <button id="btn-live-translate-toggle" class="hud-pill-btn active" type="button" style="padding: 5px 9px; font-size: 11px;">🎙 Start</button>
              </div>
            </div>
            <div id="live-translate-error" class="hidden" style="padding: 6px 8px; border-radius: 6px; background: rgba(153, 27, 27, 0.35); border: 1px solid rgba(248, 113, 113, 0.45); color: #fecaca; font-size: 11px;"></div>
            <div class="live-translate-transcripts">
              <div><strong style="color:#94a3b8;">Heard:</strong> <span id="live-translate-input">—</span></div>
              <div><strong style="color:#34d399;">Translated:</strong> <span id="live-translate-output">—</span></div>
            </div>
          </div>
        </div>
      </div>

      <!-- PAUSE MODAL -->
      <div id="screen-paused" class="modal-backdrop hidden">
        <div class="modal-card">
          <div style="font-size: 12px; font-weight: 700; letter-spacing: 0.1em; color: #fbbf24; text-transform: uppercase;">Drive Paused</div>
          <h2 style="margin: 6px 0 14px; font-size: 26px; font-weight: 800; color: #f8fafc;">Route Check-In</h2>
          <div id="pause-stats" style="font-size: 14px; line-height: 1.65; color: #cbd5e1; margin-bottom: 22px; padding: 12px 14px; border-radius: 10px; background: rgba(255,255,255,0.05);"></div>
          <div style="display: flex; flex-wrap: wrap; gap: 10px;">
            <button id="btn-resume" class="primary-cta" type="button">Resume</button>
            <button id="btn-pause-stats" class="hud-pill-btn active" type="button" style="padding: 12px 18px;">📊 Route Stats [Z]</button>
            <button id="btn-restart" class="hud-pill-btn" type="button" style="padding: 12px 18px;">Restart Tata Primanti</button>
            <button id="btn-title" class="hud-pill-btn" type="button" style="padding: 12px 18px;">Title</button>
          </div>
        </div>
      </div>

      <!-- ARRIVAL / VICTORY MODAL -->
      <div id="screen-arrival" class="modal-backdrop hidden">
        <div class="modal-card">
          <div id="arrival-kicker" style="font-size: 12px; font-weight: 700; letter-spacing: 0.1em; color: #4ade80; text-transform: uppercase;">Destination Reached</div>
          <h2 id="arrival-title" style="margin: 6px 0 10px; font-size: 28px; font-weight: 900; color: #f8fafc;">Tata Myst, Kasauli</h2>
          <p id="arrival-desc" style="margin: 0 0 16px; font-size: 14px; color: #cbd5e1; line-height: 1.5;">
            Welcome to the Tata Myst ultra-luxury cantilevered hillside villas, dry-stone cypress avenues, Valley Clubhouse deck &amp; orchards (30.8443° N, 77.0444° E · 1,560 m ASL).
          </p>
          <div id="arrival-stats" style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 22px;"></div>
          <div style="display: flex; flex-wrap: wrap; gap: 10px;">
            <button id="btn-return-drive" class="primary-cta" type="button">↻ Drive Back to Gurugram</button>
            <button id="btn-arrival-stats" class="hud-pill-btn active" type="button" style="padding: 12px 18px;">📊 Route Stats [Z]</button>
            <button id="btn-explore" class="hud-pill-btn" type="button" style="padding: 12px 18px;">Explore Tata Myst</button>
            <button id="btn-drive-again" data-start="true" class="hud-pill-btn" type="button" style="padding: 12px 18px;">Drive Again</button>
          </div>
        </div>
      </div>

      <!-- TRIP SUMMARY MODAL -->
      <div id="screen-trip-summary" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="trip-summary-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #fbbf24; text-transform: uppercase;">Tata Primanti Gurugram ↔ Tata Myst Kasauli</div>
              <h2 id="trip-summary-title" style="margin: 4px 0 0; font-size: 26px; font-weight: 900; color: #f8fafc;">Trip Summary</h2>
            </div>
            <button id="btn-trip-summary-close" class="hud-pill-btn" type="button" aria-label="Close Trip Summary" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="trip-summary-content"></div>
        </div>
      </div>

      <!-- DETAILED ROUTE STATISTICS MODAL ([Z]) -->
      <div id="screen-route-stats" class="modal-backdrop route-stats-modal hidden" role="dialog" aria-modal="true" aria-labelledby="route-stats-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #38bdf8; text-transform: uppercase;">Speed, Elevation Climb &amp; Fuel Efficiency Telemetry · [Z]</div>
              <h2 id="route-stats-title" style="margin: 4px 0 0; font-size: 24px; font-weight: 900; color: #f8fafc;">Route Statistics</h2>
            </div>
            <button id="btn-route-stats-close" class="hud-pill-btn" type="button" aria-label="Close Route Statistics" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="route-stats-content"></div>
        </div>
      </div>

      <!-- GOOGLE MAPS CORRIDOR MODAL -->
      <div id="screen-gmap" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="gmap-modal-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 10px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #38bdf8; text-transform: uppercase;">Google Maps Platform · Live GPS Corridor</div>
              <h2 id="gmap-modal-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">NCR → Chandigarh → Kasauli Route Map</h2>
            </div>
            <button id="btn-gmap-close" class="hud-pill-btn" type="button" aria-label="Close Google Map" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="gmap-status" style="font-size: 12px; color: #cbd5e1; margin-bottom: 8px;">Preparing live route map…</div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; align-items: center;">
            <button class="hud-pill-btn gmap-type-btn active" type="button" data-map-type="terrain">Terrain</button>
            <button class="hud-pill-btn gmap-type-btn" type="button" data-map-type="hybrid">Satellite</button>
            <button class="hud-pill-btn gmap-type-btn" type="button" data-map-type="roadmap">Roadmap</button>
            <button id="btn-gmap-center" class="hud-pill-btn" type="button">⌖ Center on Car</button>
            <span id="gmap-telemetry" style="margin-left: auto; font-size: 11.5px; font-weight: 700; color: #fbbf24;"></span>
          </div>
          <div id="gmap-canvas" style="width: 100%; height: 360px; border-radius: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.16); background: #0f172a;"></div>
        </div>
      </div>

      <!-- D3 ELEVATION PROFILE MODAL -->
      <div id="screen-elevation" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="elevation-modal-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 10px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #fbbf24; text-transform: uppercase;">D3 Topographic Dashboard · 0–465 km Profile</div>
              <h2 id="elevation-modal-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">Gurugram → Kasauli &amp; Narkanda Elevation</h2>
            </div>
            <button id="btn-elevation-close" class="hud-pill-btn" type="button" aria-label="Close Elevation Profile" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div class="elev-route-bar" role="group" aria-label="Route Comparison Overlay">
            <span style="font-size: 11px; font-weight: 800; color: #94a3b8; letter-spacing: 0.06em;">COMPARE:</span>
            ${ROUTE_COMPARISON_OPTIONS.map(
              (r, idx) =>
                `<button class="hud-pill-btn elev-route-btn${idx === 0 ? ' active' : ''}" type="button" data-route-id="${r.id}">${r.label}</button>`
            ).join('')}
          </div>
          <div class="elev-route-bar" role="group" aria-label="A* Route Priority">
            <span style="font-size: 11px; font-weight: 800; color: #38bdf8; letter-spacing: 0.06em;">A* ROUTE:</span>
            <button class="hud-pill-btn elev-astar-btn active" type="button" data-priority="fastest">Fastest</button>
            <button class="hud-pill-btn elev-astar-btn" type="button" data-priority="scenic">Scenic</button>
            <button class="hud-pill-btn elev-astar-btn" type="button" data-priority="least_climb">Least Climb</button>
            <button class="hud-pill-btn elev-astar-btn" type="button" data-priority="peaceful">Peaceful</button>
          </div>
          <div id="elev-bayesian-banner" class="elev-bayesian-banner"></div>
          <div id="elev-astar-metrics" class="elev-route-summary"></div>
          <div id="elev-route-summary" class="elev-route-summary"></div>
          <div class="elevation-legend">
            <span class="elevation-legend-item"><span class="elevation-swatch" style="background: #38bdf8;"></span>Corridor Altitude (m ASL)</span>
            <span class="elevation-legend-item"><span class="elevation-swatch" style="background: #f59e0b;"></span>Dharampur Incline (359–381.5 km · +6.4%)</span>
            <span class="elevation-legend-item"><span class="elevation-swatch" style="background: #f97316;"></span>Kumarhatti → Kasauli (+7.4%)</span>
            <span class="elevation-legend-item"><span class="elevation-swatch" style="background: rgba(56,189,248,0.45); border: 1px solid #38bdf8;"></span>Narkanda Crest (400–465 km)</span>
          </div>
          <div id="elevation-stats-bar" class="elevation-stats-bar">
            <span><strong>Current Position:</strong> 0.0 km · 225 m ASL</span>
            <span><strong>Dharampur Climb:</strong> 359–381.5 km (+6.4%) · <strong>Peak Switchbacks:</strong> +7.4%</span>
          </div>
          <div id="elevation-chart-host" class="elevation-chart-host"></div>
          <div id="elevation-waypoint-host"></div>
        </div>
      </div>

      <!-- WHAT-IF EXPERIMENT LAB MODAL -->
      <div id="screen-experiment-lab" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="lab-modal-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #38bdf8; text-transform: uppercase;">Reversible Simulation Scenarios · EV &amp; Horizon Lab</div>
              <h2 id="lab-modal-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">What-If Experiment Lab</h2>
            </div>
            <button id="btn-lab-close" class="hud-pill-btn" type="button" aria-label="Close Experiment Lab" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="lab-content"></div>
        </div>
      </div>

      <!-- WORLD SAVE, CHUNK PINS & PHOTO JOURNAL MODAL -->
      <div id="screen-save-journal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="save-modal-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #4ade80; text-transform: uppercase;">Minecraft-Inspired Chunk Persistence · Road Trip Logbook</div>
              <h2 id="save-modal-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">World Save, Waypoint Pins &amp; Photo Journal</h2>
            </div>
            <button id="btn-save-close" class="hud-pill-btn" type="button" aria-label="Close World Save Modal" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="save-journal-content"></div>
        </div>
      </div>

      <!-- JOURNEY MAP & FAST TRAVEL MODAL -->
      <div id="screen-teleport" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="teleport-modal-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #38bdf8; text-transform: uppercase;">Instant Corridor Jump · Gurugram ↔ Chandigarh ↔ Kasauli</div>
              <h2 id="teleport-modal-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">Journey Map &amp; Fast Travel</h2>
            </div>
            <button id="btn-teleport-close" class="hud-pill-btn" type="button" aria-label="Close Fast Travel Modal" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="teleport-modal-content"></div>
        </div>
      </div>

      <!-- PLANNING HUB MODAL ([M] / [Tab]) -->
      <div id="screen-planning-hub" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="planning-hub-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #fbbf24; text-transform: uppercase;">Navigation, Season, Time &amp; Corridor Tools · [M] or [Tab]</div>
              <h2 id="planning-hub-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">Route Planning &amp; Trip Controls</h2>
            </div>
            <button id="btn-planning-hub-close" class="hud-pill-btn active" type="button" aria-label="Resume Driving" style="padding: 6px 14px;">▶ Resume Drive [M]</button>
          </div>
          <div id="planning-hub-content"></div>
        </div>
      </div>

      <!-- FULL SCROLLABLE ROUTE DIRECTORY MODAL ([L]) -->
      <div id="screen-route-directory" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="route-dir-title">
        <div class="modal-card modal-card-wide">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #38bdf8; text-transform: uppercase;">Gurugram → KMP → NE-5 → NH-152D → Chandigarh → NH-5 → Kasauli</div>
              <h2 id="route-dir-title" style="margin: 4px 0 0; font-size: 22px; font-weight: 900; color: #f8fafc;">Corridor Junctions, Highways &amp; Towns Directory</h2>
            </div>
            <button id="btn-route-dir-close" class="hud-pill-btn" type="button" aria-label="Close Route Directory" style="padding: 6px 12px;">✕ Close</button>
          </div>
          <div id="route-dir-content"></div>
        </div>
      </div>
    `;

    document.body.appendChild(this.root);

    this.titleEl = this.root.querySelector('#screen-title')!;
    this.playingEl = this.root.querySelector('#screen-playing')!;
    this.pauseEl = this.root.querySelector('#screen-paused')!;
    this.arrivalEl = this.root.querySelector('#screen-arrival')!;

    this.roadNameEl = this.root.querySelector('#hud-road')!;
    this.regionNameEl = this.root.querySelector('#hud-region')!;
    this.gpsEl = this.root.querySelector('#hud-gps')!;
    this.odometerEl = this.root.querySelector('#hud-odo')!;
    this.aerialEl = this.root.querySelector('#hud-aerial')!;
    this.timerEl = this.root.querySelector('#hud-time')!;
    this.actPillEl = this.root.querySelector('#hud-act-pill')!;
    this.autoCalPillEl = this.root.querySelector('#hud-autocal-pill')!;
    this.weatherIndicatorEl = this.root.querySelector('#hud-weather-indicator')!;
    this.weatherIndIconEl = this.root.querySelector('#weather-ind-icon')!;
    this.weatherIndTagEl = this.root.querySelector('#weather-ind-tag')!;
    this.weatherIndDetailEl = this.root.querySelector('#weather-ind-detail')!;
    this.mistVignetteEl = this.root.querySelector('#hud-mist-vignette')!;
    this.nextTurnBannerEl = this.root.querySelector('#hud-next-turn')!;
    this.ntArrowEl = this.root.querySelector('#nt-arrow')!;
    this.ntTitleEl = this.root.querySelector('#nt-title')!;
    this.ntDistEl = this.root.querySelector('#nt-dist')!;
    this.ntLanesEl = this.root.querySelector('#nt-lanes')!;
    this.ntKeyEl = this.root.querySelector('#nt-key')!;
    this.ntSubEl = this.root.querySelector('#nt-sub')!;
    this.gpsExitAlertEl = this.root.querySelector('#hud-gps-exit-alert')!;
    this.gpsExitBadgeEl = this.root.querySelector('#gps-exit-badge')!;
    this.gpsExitTitleEl = this.root.querySelector('#gps-exit-title')!;
    this.gpsExitDistEl = this.root.querySelector('#gps-exit-dist')!;
    this.gpsExitSubEl = this.root.querySelector('#gps-exit-sub')!;
    this.eventToastEl = this.root.querySelector('#hud-toast')!;
    this.speedNumEl = this.root.querySelector('#hud-speed')!;
    this.speedNeedleEl = this.root.querySelector('#speedo-needle')!;
    this.speedArcEl = this.root.querySelector('#speedo-progress-arc')!;
    this.limitBadgeEl = this.root.querySelector('#hud-limit-badge')!;
    this.limitStatusEl = this.root.querySelector('#hud-limit-status')!;

    this.dockWrapperEl = this.root.querySelector('#dock-wrapper')!;
    this.dockToggleBtn = this.root.querySelector('#btn-dock-toggle')!;
    this.spawnCarBtn = this.root.querySelector('#btn-spawn-car')!;
    this.clearCarsBtn = this.root.querySelector('#btn-clear-cars')!;
    this.limitToggleBtn = this.root.querySelector('#btn-limit-toggle')!;
    this.maxSpeedInput = this.root.querySelector('#input-max-speed')!;
    this.maxSpeedLabel = this.root.querySelector('#label-max-speed')!;
    this.weatherCycleBtn = this.root.querySelector('#btn-weather-cycle')!;
    this.weatherHudBtn = this.root.querySelector('#btn-weather-hud')!;
    this.weatherSelect = this.root.querySelector('#select-weather')!;
    this.timeOfDaySelect = this.root.querySelector('#select-time-of-day')!;
    this.hillVisSelect = this.root.querySelector('#select-hill-vis')!;
    this.cameraBtn = this.root.querySelector('#btn-camera')!;
    this.tripSummaryBtn = this.root.querySelector('#btn-trip-summary')!;
    this.liveMapBtn = this.root.querySelector('#btn-live-map')!;
    this.elevationToggleBtn = this.root.querySelector('#btn-elevation-toggle')!;
    this.aiToggleBtn = this.root.querySelector('#btn-ai-toggle')!;
    this.nightToggleBtn = this.root.querySelector('#btn-night-toggle')!;
    this.reverseDirBtn = this.root.querySelector('#btn-reverse-dir')!;
    this.exploreToggleBtn = this.root.querySelector('#btn-explore-toggle')!;
    this.exploreBannerEl = this.root.querySelector('#hud-explore-banner')!;
    this.voiceToggleBtn = this.root.querySelector('#btn-voice-toggle')!;
    this.ambientToggleBtn = this.root.querySelector('#btn-ambient-toggle')!;
    this.muteBtn = this.root.querySelector('#btn-mute')!;
    this.autopilotBtn = this.root.querySelector('#btn-autopilot')!;
    this.quickDestSelect = this.root.querySelector('#select-dest-quick')!;
    this.jumpSelect = this.root.querySelector('#select-jump')!;

    this.radioPanelEl = this.root.querySelector('#cockpit-radio-panel')!;
    this.radioFreqEl = this.root.querySelector('#radio-freq')!;
    this.radioTitleEl = this.root.querySelector('#radio-title')!;
    this.radioSubEl = this.root.querySelector('#radio-sub')!;
    this.radioPwrBtn = this.root.querySelector('#btn-radio-pwr')!;
    this.radioNatureBtn = this.root.querySelector('#btn-radio-nature')!;
    this.radioTrafficBtn = this.root.querySelector('#btn-radio-traffic')!;
    this.radioVolInput = this.root.querySelector('#input-radio-vol')!;
    this.cockpitPhotoBtn = this.root.querySelector('#btn-cockpit-photo')!;
    this.cockpitVoiceBtn = this.root.querySelector('#btn-cockpit-voice')!;
    this.cockpitVoiceStatusEl = this.root.querySelector('#cockpit-voice-status')!;

    this.hudBottomBarEl = this.root.querySelector('#hud-bottom-bar')!;
    this.bottomBarTelemetryEl = this.root.querySelector('#bottom-bar-telemetry')!;
    this.bottomBarAheadEl = this.root.querySelector('#bottom-bar-ahead')!;
    this.bottomBarBadgesEl = this.root.querySelector('#bottom-bar-badges')!;
    this.bottomHudModeBtn = this.root.querySelector('#btn-bottom-hud-mode')!;

    this.discoveryCardEl = this.root.querySelector('#hud-discovery-card')!;
    this.discoveryIconEl = this.root.querySelector('#discovery-card-icon')!;
    this.discoveryTitleEl = this.root.querySelector('#discovery-card-title')!;
    this.discoverySubEl = this.root.querySelector('#discovery-card-sub')!;

    this.tcFuelEffEl = this.root.querySelector('#tc-fuel-eff')!;
    this.tcAvgSpdEl = this.root.querySelector('#tc-avg-spd')!;
    this.tcDistLabelEl = this.root.querySelector('#tc-dist-label')!;
    this.tcDistKasauliEl = this.root.querySelector('#tc-dist-kasauli')!;
    this.tcProgressLabelEl = this.root.querySelector('#tc-progress-label')!;
    this.tcProgressPctEl = this.root.querySelector('#tc-progress-pct')!;
    this.tcProgressBarEl = this.root.querySelector('#tc-progress-bar')!;
    this.tcProgressFillEl = this.root.querySelector('#tc-progress-fill')!;
    this.tcGripEl = this.root.querySelector('#tc-grip')!;
    this.tcClockEl = this.root.querySelector('#tc-clock')!;

    this.continueSavedBtn = this.root.querySelector('#btn-continue-saved')!;
    this.coordsChunkEl = this.root.querySelector('#hud-coords-chunk')!;
    this.quotaBannerEl = this.root.querySelector('#gmp-quota-banner')!;
    this.tripSummaryEl = this.root.querySelector('#screen-trip-summary')!;
    this.tripSummaryContentEl = this.root.querySelector('#trip-summary-content')!;
    this.tripSummaryCloseBtn = this.root.querySelector('#btn-trip-summary-close')!;
    this.gmapModalEl = this.root.querySelector('#screen-gmap')!;
    this.gmapCloseBtn = this.root.querySelector('#btn-gmap-close')!;
    this.gmapController = new GoogleMapsCorridorController(
      this.root.querySelector('#gmap-canvas')!,
      this.root.querySelector('#gmap-status')!,
      this.root.querySelector('#gmap-telemetry')!
    );
    this.elevationModalEl = this.root.querySelector('#screen-elevation')!;
    this.elevationCloseBtn = this.root.querySelector('#btn-elevation-close')!;
    this.elevationStatsEl = this.root.querySelector('#elevation-stats-bar')!;
    this.elevationChartHostEl = this.root.querySelector('#elevation-chart-host')!;
    this.elevationRouteSummaryEl = this.root.querySelector('#elev-route-summary')!;
    this.elevBayesianBannerEl = this.root.querySelector('#elev-bayesian-banner')!;
    this.elevAStarMetricsEl = this.root.querySelector('#elev-astar-metrics')!;
    this.elevationWaypointHostEl = this.root.querySelector('#elevation-waypoint-host')!;
    this.elevationPanel = new ElevationProfilePanel(
      this.elevationChartHostEl,
      this.elevationStatsEl,
      this.network,
      (wp) => {
        this.selectedWaypoint = wp;
        this.renderElevationWaypointCard();
      }
    );

    this.labToggleBtn = this.root.querySelector('#btn-lab-toggle')!;
    this.saveToggleBtn = this.root.querySelector('#btn-save-toggle')!;
    this.teleportToggleBtn = this.root.querySelector('#btn-teleport-modal')!;
    this.planHubBtn = this.root.querySelector('#btn-planning-hub')!;
    this.trafficCamToggleBtn = this.root.querySelector('#btn-traffic-cam-toggle')!;
    this.trafficCamHudEl = this.root.querySelector('#traffic-cam-hud')!;
    this.trafficCamBadgeEl = this.root.querySelector('#traffic-cam-live-badge')!;
    this.trafficCamTitleEl = this.root.querySelector('#traffic-cam-title')!;
    this.trafficCamTelemetryEl = this.root.querySelector('#traffic-cam-telemetry')!;
    this.trafficCamPrevBtn = this.root.querySelector('#btn-traffic-cam-prev')!;
    this.trafficCamNextBtn = this.root.querySelector('#btn-traffic-cam-next')!;
    this.trafficCamCloseBtn = this.root.querySelector('#btn-traffic-cam-close')!;
    this.photoRestoreBtn = this.root.querySelector('#btn-photo-restore')!;
    this.routeStatsBtn = this.root.querySelector('#btn-route-stats')!;
    this.routeStatsModalEl = this.root.querySelector('#screen-route-stats')!;
    this.routeStatsCloseBtn = this.root.querySelector('#btn-route-stats-close')!;
    this.routeStatsContentEl = this.root.querySelector('#route-stats-content')!;
    this.signalLeftBtn = this.root.querySelector('#btn-signal-left')!;
    this.signalHazardBtn = this.root.querySelector('#btn-signal-hazard')!;
    this.signalRightBtn = this.root.querySelector('#btn-signal-right')!;
    this.dashTurnLeftEl = this.root.querySelector('#dash-turn-left');
    this.dashTurnRightEl = this.root.querySelector('#dash-turn-right');
    this.stereoToggleBtn = this.root.querySelector('#btn-stereo-toggle')!;
    this.stereoMp3Btn = this.root.querySelector('#btn-stereo-mp3')!;
    this.stereoMp3Input = this.root.querySelector('#input-stereo-mp3')!;
    this.windowToggleBtn = this.root.querySelector('#btn-window-toggle')!;
    this.nightShieldBtn = this.root.querySelector('#btn-night-shield')!;
    this.speedCamRadarEl = this.root.querySelector('#hud-speed-camera-radar')!;
    this.radarIconEl = this.root.querySelector('#radar-cam-icon')!;
    this.radarHeadlineEl = this.root.querySelector('#radar-cam-headline')!;
    this.radarSubEl = this.root.querySelector('#radar-cam-sub')!;
    this.radarDistEl = this.root.querySelector('#radar-cam-dist')!;
    this.cockpitOverlayEl = this.root.querySelector('#cockpit-2d-overlay');
    this.hudBrakePillEl = this.root.querySelector('#hud-brake-thermal-pill')!;
    this.hudBrakeArcEl = this.root.querySelector('#hud-brake-arc') as unknown as SVGCircleElement;
    this.hudBrakeDiscEl = this.root.querySelector('#hud-brake-disc') as unknown as SVGGElement;
    this.hudBrakeTempValEl = this.root.querySelector('#hud-brake-temp-val')!;
    this.hudBrakeFadeBarEl = this.root.querySelector('#hud-brake-fade-fill')!;
    this.hudBrakeFadeLblEl = this.root.querySelector('#hud-brake-fade-lbl')!;
    this.cockpitBrakePodEl = this.root.querySelector('#cockpit-brake-pod');
    this.dashBrakeArcEl = this.root.querySelector('#dash-brake-arc') as SVGCircleElement | null;
    this.dashBrakeDiscEl = this.root.querySelector('#dash-brake-disc') as SVGGElement | null;
    this.dashBrakeTempEl = this.root.querySelector('#dash-brake-temp');
    this.dashBrakeFadeBarEl = this.root.querySelector('#dash-brake-fade-bar');
    this.dashBrakeFadeTextEl = this.root.querySelector('#dash-brake-fade-text');
    this.labModalEl = this.root.querySelector('#screen-experiment-lab')!;
    this.labCloseBtn = this.root.querySelector('#btn-lab-close')!;
    this.labContentEl = this.root.querySelector('#lab-content')!;
    this.saveModalEl = this.root.querySelector('#screen-save-journal')!;
    this.saveCloseBtn = this.root.querySelector('#btn-save-close')!;
    this.saveContentEl = this.root.querySelector('#save-journal-content')!;
    this.teleportModalEl = this.root.querySelector('#screen-teleport')!;
    this.teleportCloseBtn = this.root.querySelector('#btn-teleport-close')!;
    this.teleportContentEl = this.root.querySelector('#teleport-modal-content')!;
    this.planningHubModalEl = this.root.querySelector('#screen-planning-hub')!;
    this.planningHubCloseBtn = this.root.querySelector('#btn-planning-hub-close')!;
    this.planningHubContentEl = this.root.querySelector('#planning-hub-content')!;
    this.routeDirModalEl = this.root.querySelector('#screen-route-directory')!;
    this.routeDirCloseBtn = this.root.querySelector('#btn-route-dir-close')!;
    this.routeDirContentEl = this.root.querySelector('#route-dir-content')!;

    window.addEventListener('gmp-quota-exceeded', this.onQuotaExceeded);

    this.aiDrawerEl = this.root.querySelector('#ai-copilot-drawer')!;
    this.aiCloseBtn = this.root.querySelector('#btn-ai-close')!;
    this.aiStatusEl = this.root.querySelector('#ai-status')!;
    this.aiTeleportBadgeEl = this.root.querySelector('#ai-teleport-badge')!;
    this.aiClimateBadgeEl = this.root.querySelector('#ai-climate-badge')!;
    this.aiHeadlineEl = this.root.querySelector('#ai-headline')!;
    this.aiCommentaryEl = this.root.querySelector('#ai-commentary')!;
    this.aiTipEl = this.root.querySelector('#ai-tip')!;
    this.aiDiagnosticsEl = this.root.querySelector('#ai-diagnostics')!;
    this.aiErrorEl = this.root.querySelector('#ai-error')!;
    this.aiInputEl = this.root.querySelector('#ai-question-input')!;
    this.aiSendBtn = this.root.querySelector('#btn-ai-send')!;
    this.aiDecisionBtn = this.root.querySelector('#btn-ai-decision-check')!;
    this.aiDecisionResultEl = this.root.querySelector('#ai-decision-result')!;
    this.liveTranslateLangSelect = this.root.querySelector('#select-live-translate-lang')!;
    this.liveTranslateToggleBtn = this.root.querySelector('#btn-live-translate-toggle')!;
    this.liveTranslateStatusEl = this.root.querySelector('#live-translate-status')!;
    this.liveTranslateInputEl = this.root.querySelector('#live-translate-input')!;
    this.liveTranslateOutputEl = this.root.querySelector('#live-translate-output')!;
    this.liveTranslateErrorEl = this.root.querySelector('#live-translate-error')!;

    this.voiceController = new CockpitVoiceCommandController({
      onStateChange: (listening, statusText) => {
        this.cockpitVoiceBtn.classList.toggle('is-listening', listening);
        this.cockpitVoiceBtn.textContent = listening ? '🎙 Listening' : '🎙 Voice Cmd';
        this.cockpitVoiceStatusEl.textContent = statusText;
      },
      onCommand: (transcript, parsed) => {
        this.handleCockpitVoiceCommand(transcript, parsed);
      },
    });
    this.cockpitVoiceStatusEl.textContent = this.voiceController.isSupported()
      ? 'Voice Ready'
      : 'Voice N/A';

    this.liveTranslateClient = new LiveTranslateClient((st) => {
      this.syncLiveTranslateUi(st);
    });

    this.pauseStatsEl = this.root.querySelector('#pause-stats')!;
    this.arrivalKickerEl = this.root.querySelector('#arrival-kicker')!;
    this.arrivalTitleEl = this.root.querySelector('#arrival-title')!;
    this.arrivalDescEl = this.root.querySelector('#arrival-desc')!;
    this.arrivalStatsEl = this.root.querySelector('#arrival-stats')!;
    this.exploreBtn = this.root.querySelector('#btn-explore')!;
    this.returnDriveBtn = this.root.querySelector('#btn-return-drive')!;

    this.cmdBarEl = this.root.querySelector('#cmd-console-bar')!;
    this.cmdToggleBtn = this.root.querySelector('#btn-cmd-toggle')!;
    this.cmdInputEl = this.root.querySelector('#cmd-console-input')!;
    this.cmdRunBtn = this.root.querySelector('#btn-cmd-run')!;
    this.cmdCloseBtn = this.root.querySelector('#btn-cmd-close')!;

    this.bottomLeftMiniMapEl = this.root.querySelector('#bottom-left-minimap')!;
    this.minimapChipBtn = this.root.querySelector('#btn-minimap-chip')!;
    this.minimapChipDistEl = this.root.querySelector('#minimap-chip-dist')!;
    this.minimapDrawerEl = this.root.querySelector('#minimap-drawer')!;
    this.bottomLeftGoogleMiniMap = new BottomLeftGoogleMiniMap(
      this.root.querySelector('#bottom-left-gmap')!
    );
    this.upcomingMiniMapKickerEl = this.root.querySelector('#upcoming-minimap-kicker')!;
    this.upcomingMiniMapSvg = this.root.querySelector('#upcoming-minimap-svg')!;
    this.upcomingMiniMapLabelEl = this.root.querySelector('#upcoming-minimap-label')!;
    this.upcomingMiniMapSubEl = this.root.querySelector('#upcoming-minimap-sub')!;

    this.panStartSelect = this.root.querySelector('#select-pan-start')!;
    this.panEndSelect = this.root.querySelector('#select-pan-end')!;
    this.panSwapBtn = this.root.querySelector('#btn-pan-swap')!;
    this.panPreviewMetaEl = this.root.querySelector('#pan-preview-meta')!;
    this.panRouteChainEl = this.root.querySelector('#pan-route-chain')!;
    this.panBiomeStripEl = this.root.querySelector('#pan-biome-strip')!;
    this.routeScrubInput = this.root.querySelector('#input-route-scrub')!;
    this.routeScrubPctEl = this.root.querySelector('#label-scrub-pct')!;

    this.populateJumpSelectOptions();
    this.updatePanPlannerPreview();

    this.setMinimapExpanded(HUD_FEATURE_FLAGS.minimapExpandedByDefault);
    this.setHudViewMode(this.callbacks.onGetHudViewMode?.() ?? 'driving');
    this.telemetryToggleBtn = this.root.querySelector('#btn-telemetry-toggle')!;
    this.telemetryHud = new MotorsportTelemetryHud(this.root);
    this.garageDrawer = new GarageRouteDrawer({
      host: this.root,
      getSelectedVehicle: () =>
        (this.root.querySelector<HTMLSelectElement>('#select-player-vehicle')?.value as PlayerVehicleId) ?? 'suv',
      onSelectVehicle: (id) => {
        const select = this.root.querySelector<HTMLSelectElement>('#select-player-vehicle');
        if (select) select.value = id;
        this.callbacks.onSelectVehicle?.(id);
      },
      getRouteSelection: () => ({
        startId: this.selectedPanStartId,
        endId: this.selectedPanEndId,
        targetMinutes: this.selectedPanMinutes,
      }),
      onApplyRoute: (selection) => {
        this.selectedPanStartId = selection.startId;
        this.selectedPanEndId = selection.endId;
        this.selectedPanMinutes = selection.targetMinutes;
        this.applySelectedPanRoute(false);
        void this.loadSelectedRoadRoute();
      },
    });
    this.bindEvents();
  }

  private populateJumpSelectOptions(): void {
    this.jumpSelect.innerHTML = '<option value="">Jump to Landmark…</option>';
    if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      const plan = this.network.customPanPlan;
      const legs = [
        { id: 'pan_leg_1', label: `Leg 1: ${plan.start.name} Departure` },
        { id: 'pan_leg_2', label: 'Leg 2: Corridor Plains / Foothills' },
        { id: 'pan_leg_3', label: 'Leg 3: Mid-Corridor Ascent' },
        { id: 'pan_leg_4', label: `Leg 4: Approaching ${plan.end.name}` },
      ];
      if (plan.alternateEnd) {
        legs.push({
          id: 'pan_leg_4_alt',
          label: `Leg 4 Alt (Y-Ramp): ${plan.alternateEnd.name}`,
        });
      }
      for (const leg of legs) {
        const opt = document.createElement('option');
        opt.value = leg.id;
        opt.textContent = leg.label;
        this.jumpSelect.appendChild(opt);
      }
      return;
    }
    for (const jump of LANDMARK_JUMPS) {
      const opt = document.createElement('option');
      opt.value = jump.id;
      opt.textContent = jump.label;
      this.jumpSelect.appendChild(opt);
    }
  }

  setRouteNetwork(network: RouteNetwork): void {
    this.network = network;
    this.elevationPanel.setRouteNetwork(network);
    this.populateJumpSelectOptions();
    this.quickDestSelect.classList.toggle('hidden', network.isCustomPanRoute);
    if (network.customPanPlan) {
      this.selectedPanStartId = network.customPanPlan.start.id;
      this.selectedPanEndId = network.customPanPlan.end.id;
      this.selectedPanMinutes = network.customPanPlan.targetMinutes;
      this.syncPanPlannerControls();
    } else {
      this.updatePanPlannerPreview();
    }
  }

  private syncPanPlannerControls(): void {
    if (this.panStartSelect) this.panStartSelect.value = this.selectedPanStartId;
    if (this.panEndSelect) this.panEndSelect.value = this.selectedPanEndId;
    this.root.querySelectorAll<HTMLButtonElement>('.pan-preset-chip').forEach((btn) => {
      const match =
        btn.dataset.startId === this.selectedPanStartId &&
        btn.dataset.endId === this.selectedPanEndId;
      btn.classList.toggle('active', match);
    });
    this.root.querySelectorAll<HTMLButtonElement>('.pan-pace-btn').forEach((btn) => {
      const m = Number(btn.dataset.minutes ?? '7');
      btn.classList.toggle('active', m === this.selectedPanMinutes);
    });
    this.updatePanPlannerPreview();
  }

  private updatePanPlannerPreview(): void {
    if (!this.panPreviewMetaEl || !this.panBiomeStripEl) return;
    const plan = computePanRouteSummary(
      this.selectedPanStartId,
      this.selectedPanEndId,
      this.selectedPanMinutes
    );
    const routeState = getRouteStateAtDistance(
      formatPanRouteId(this.selectedPanStartId, this.selectedPanEndId),
      0
    );
    const climbStr = plan.elevationGainM > 0 ? `+${plan.elevationGainM}m climb` : `Peak ${plan.peakElevationM}m`;
    const displayKm = plan.isCanonicalGurugramKasauli ? plan.roadKm : routeState.totalKm;
    this.panPreviewMetaEl.textContent = `${routeState.start.name} → ${routeState.end.name} · ${displayKm} km · ${climbStr} · ~${plan.targetMinutes}m`;

    if (this.panRouteChainEl) {
      const cityPath = routeState.path;
      this.panRouteChainEl.dataset.routeId = routeState.routeId;
      this.panRouteChainEl.innerHTML = cityPath
        .map((city, idx) => {
          const endpoint = idx === 0 || idx === cityPath.length - 1;
          const arrow =
            idx < cityPath.length - 1
              ? '<span class="pan-chain-arrow" aria-hidden="true">→</span>'
              : '';
          return `<span class="pan-chain-city${endpoint ? ' is-endpoint' : ''}" role="listitem">${escapeHtml(city.name)}</span>${arrow}`;
        })
        .join('');
    }

    const colorForBiome = (b: PanBiomeKey): string => {
      switch (b) {
        case 'urban':
          return '#64748b';
        case 'plains':
          return '#eab308';
        case 'aravalli_desert':
          return '#d97706';
        case 'shivalik_foothills':
          return '#22c55e';
        case 'high_himalaya':
          return '#38bdf8';
      }
    };
    const stops = [0, 0.25, 0.5, 0.75, 1.0].map((u) => {
      const idx = Math.min(plan.samples.length - 1, Math.round(u * (plan.samples.length - 1)));
      const b = plan.samples[idx]?.dominantBiome ?? 'plains';
      return `${colorForBiome(b)} ${Math.round(u * 100)}%`;
    });
    this.panBiomeStripEl.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
    const map = this.root.querySelector<SVGElement>('#pan-route-map');
    const scrub = this.root.querySelector<HTMLInputElement>('#pan-preview-position');
    const detail = this.root.querySelector<HTMLOutputElement>('#pan-preview-detail');
    if (map && scrub && detail) {
      const road =
        this.loadedRoadRoute?.startId === this.selectedPanStartId &&
        this.loadedRoadRoute.endId === this.selectedPanEndId
          ? this.loadedRoadRoute.route
          : undefined;
      const model = buildIntegratedRouteMap({
        startId: this.selectedPanStartId,
        endId: this.selectedPanEndId,
        roadPoints: road?.points,
      });
      map.innerHTML = model.svg;
      map.setAttribute('viewBox', `0 0 ${model.width} ${model.height}`);
      const updateMarker = () => {
        const u = Number(scrub.value) / 100;
        const state = getRouteStateAtDistance(routeState.routeId, routeState.totalKm * u);
        const marker = map.querySelector('#pan-profile-marker');
        const pt = projectElevationToProfile(model.profile, u, state.sample.elevationM);
        marker?.setAttribute('cx', pt.x.toFixed(1));
        marker?.setAttribute('cy', pt.y.toFixed(1));
        detail.textContent = `${Math.round(u * 100)}% · ${Math.round(state.sample.elevationM)} m · ${state.sample.dominantBiome.replaceAll('_', ' ')}`;
      };
      scrub.oninput = updateMarker;
      map.onclick = (event) => {
        const target = (event.target as Element).closest('[data-city-id]') as SVGElement | null;
        const cityId = target?.dataset.cityId;
        if (!cityId) return;
        if (event.shiftKey) {
          if (cityId === this.selectedPanEndId) this.selectedPanEndId = this.selectedPanStartId;
          this.selectedPanStartId = cityId;
        } else {
          if (cityId === this.selectedPanStartId) this.selectedPanStartId = this.selectedPanEndId;
          this.selectedPanEndId = cityId;
        }
        this.applySelectedPanRoute(false);
        void this.loadSelectedRoadRoute();
      };
      updateMarker();
    }
  }

  private applySelectedPanRoute(autoStart = false): void {
    this.root.querySelector('#google-route-preview')?.replaceChildren();
    this.root.querySelector('#pan-place-media')?.replaceChildren();
    this.syncPanPlannerControls();
    if (
      this.selectedPanStartId === 'gurugram' &&
      this.selectedPanEndId === 'kasauli' &&
      !this.network.isCustomPanRoute &&
      !autoStart
    ) {
      return;
    }
    this.callbacks.onSetPanRoute?.(
      this.selectedPanStartId,
      this.selectedPanEndId,
      this.selectedPanMinutes,
      autoStart,
      this.loadedRoadRoute?.startId === this.selectedPanStartId && this.loadedRoadRoute.endId === this.selectedPanEndId ? this.loadedRoadRoute.route : undefined
    );
  }

  private async loadSelectedRoadRoute(): Promise<void> {
    const status = this.root.querySelector<HTMLOutputElement>('#map-route-status');
    const start = PAN_NORTH_INDIA_CITIES.find(c => c.id === this.selectedPanStartId);
    const end = PAN_NORTH_INDIA_CITIES.find(c => c.id === this.selectedPanEndId);
    if (!status || !start || !end || start.id === end.id) return;
    const request = ++this.roadRouteRequest;
    this.loadedRoadRoute = undefined;
    status.textContent = 'Loading road geometry and elevation…';
    try {
      const response = await fetch('/api/maps/drivable-route', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: { lat: start.lat, lon: start.lon }, destination: { lat: end.lat, lon: end.lon } }) });
      if (!response.ok) throw new Error('Routing unavailable');
      const route = await response.json() as GeographicRoute;
      if (request !== this.roadRouteRequest || this.selectedPanStartId !== start.id || this.selectedPanEndId !== end.id) return;
      this.loadedRoadRoute = { startId: start.id, endId: end.id, route };
      this.callbacks.onSetPanRoute?.(start.id, end.id, this.selectedPanMinutes, false, route);
      this.updatePanPlannerPreview();
      status.textContent = `OSM road route · ${(route.distanceM / 1000).toFixed(1)} km · compressed driving view`;
    } catch {
      if (request === this.roadRouteRequest) status.textContent = 'Map service unavailable. Offline route remains selected.';
    }
  }

  private async loadPlaceMedia(kind: 'image' | 'video'): Promise<void> {
    const panel = this.root.querySelector<HTMLElement>('#pan-place-media');
    const city = PAN_NORTH_INDIA_CITIES.find(c => c.id === this.selectedPanEndId);
    if (!panel || !city) return;
    panel.textContent = 'Loading Wikimedia Commons…';
    try {
      const response = await fetch(`/api/places/media?city=${encodeURIComponent(city.name)}&kind=${kind}`);
      if (!response.ok) throw new Error('Media unavailable');
      const { media } = await response.json() as { media: Array<{ title: string; url: string; source: string; license: string; author: string }> };
      if (city.id !== this.selectedPanEndId) return;
      panel.replaceChildren();
      if (!media.length) { panel.textContent = 'No matching openly licensed media found.'; return; }
      for (const item of media) {
        const figure = document.createElement('figure');
        const visual = document.createElement(kind === 'video' ? 'video' : 'img');
        visual.src = item.url;
        if (visual instanceof HTMLVideoElement) { visual.controls = true; visual.preload = 'none'; }
        else if (visual instanceof HTMLImageElement) { visual.alt = item.title; visual.loading = 'lazy'; }
        const caption = document.createElement('figcaption');
        const link = document.createElement('a');
        link.href = item.source; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = `${item.title} · ${item.author} · ${item.license} · Wikimedia Commons`;
        caption.append(link); figure.append(visual, caption); panel.append(figure);
      }
    } catch { panel.textContent = 'Destination media is unavailable.'; }
  }

  private showGoogleRoutePreview(): void {
    const host = this.root.querySelector<HTMLElement>('#google-route-preview');
    const start = PAN_NORTH_INDIA_CITIES.find(c => c.id === this.selectedPanStartId);
    const end = PAN_NORTH_INDIA_CITIES.find(c => c.id === this.selectedPanEndId);
    if (!host || !start || !end) return;
    const origin = `${start.lat},${start.lon}`, destination = `${end.lat},${end.lon}`;
    const key = (import.meta.env as Record<string, string | undefined>).VITE_GOOGLE_MAPS_API_KEY?.trim();
    host.replaceChildren();
    if (key) {
      const frame = document.createElement('iframe');
      frame.title = `Google Maps directions: ${start.name} to ${end.name}`;
      frame.loading = 'lazy';
      frame.src = `https://www.google.com/maps/embed/v1/directions?${new URLSearchParams({ key, origin, destination, mode: 'driving' })}`;
      host.append(frame);
    } else {
      // No Google Maps key: render a real OpenStreetMap tile map of the route
      // corridor with the waypoint polyline overlaid, fully client-side.
      const waypoints = getPanRouteCityPath(start, end).map((c) => ({
        lat: c.lat,
        lon: c.lon,
      }));
      const plan = planOsmStaticMap(waypoints, 420, 200);
      const map = document.createElement('div');
      map.style.cssText = `position:relative;width:100%;max-width:${plan.width}px;height:${plan.height}px;overflow:hidden;border-radius:10px;border:1px solid rgba(56,189,248,0.25);background:#0b1622;`;
      for (const tile of plan.tiles) {
        const img = document.createElement('img');
        img.src = tile.url;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.style.cssText = `position:absolute;left:${tile.left}px;top:${tile.top}px;width:${tile.size}px;height:${tile.size}px;pointer-events:none;`;
        img.addEventListener('error', () => img.remove());
        map.append(img);
      }
      const svgNs = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('viewBox', `0 0 ${plan.width} ${plan.height}`);
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
      const poly = document.createElementNS(svgNs, 'polyline');
      poly.setAttribute(
        'points',
        plan.route.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      );
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#f59e0b');
      poly.setAttribute('stroke-width', '3');
      poly.setAttribute('stroke-linejoin', 'round');
      poly.setAttribute('stroke-linecap', 'round');
      svg.append(poly);
      const endpoints = [plan.route[0], plan.route[plan.route.length - 1]];
      endpoints.forEach((p, i) => {
        const dot = document.createElementNS(svgNs, 'circle');
        dot.setAttribute('cx', p.x.toFixed(1));
        dot.setAttribute('cy', p.y.toFixed(1));
        dot.setAttribute('r', '5');
        dot.setAttribute('fill', i === 0 ? '#fbbf24' : '#4ade80');
        dot.setAttribute('stroke', '#0b1220');
        dot.setAttribute('stroke-width', '1.5');
        svg.append(dot);
      });
      map.append(svg);
      const credit = document.createElement('a');
      credit.href = 'https://www.openstreetmap.org/copyright';
      credit.target = '_blank';
      credit.rel = 'noopener noreferrer';
      credit.textContent = plan.attribution;
      credit.style.cssText =
        'position:absolute;right:4px;bottom:2px;font-size:9px;color:#cbd5e1;background:rgba(2,6,23,0.6);padding:1px 4px;border-radius:4px;';
      map.append(credit);

      const link = document.createElement('a');
      link.href = `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', origin, destination, travelmode: 'driving' })}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open selected directions in Google Maps';
      host.append(map, link);
    }
  }

  get isTextInputFocused(): boolean {
    const active = document.activeElement;
    if (!active) return false;
    return (
      active === this.aiInputEl ||
      active === this.cmdInputEl ||
      active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA'
    );
  }

  openCommandConsole(prefill = '/'): void {
    this.cmdBarEl.classList.remove('hidden');
    if (prefill && !this.cmdInputEl.value) {
      this.cmdInputEl.value = prefill;
    }
    this.cmdInputEl.focus();
    const len = this.cmdInputEl.value.length;
    this.cmdInputEl.setSelectionRange(len, len);
  }

  closeCommandConsole(): void {
    this.cmdBarEl.classList.add('hidden');
    this.cmdInputEl.blur();
  }

  private submitCommandConsole(): void {
    const raw = this.cmdInputEl.value.trim().replace(/^\/+/, '/');
    if (!raw) {
      this.closeCommandConsole();
      return;
    }
    const result = this.callbacks.onExecuteCommand(raw);
    this.showToast(result.message);
    if (result.success) {
      this.cmdInputEl.value = '';
      this.closeCommandConsole();
    }
  }

  private bindEvents(): void {
    this.root.querySelector('#btn-google-route-preview')?.addEventListener('click', () => { this.showGoogleRoutePreview(); });
    this.root.querySelector('#btn-place-images')?.addEventListener('click', () => { void this.loadPlaceMedia('image'); });
    this.root.querySelector('#btn-place-videos')?.addEventListener('click', () => { void this.loadPlaceMedia('video'); });
    this.root.querySelector<HTMLButtonElement>('#btn-map-route')?.addEventListener('click', () => { void this.loadSelectedRoadRoute(); });
    this.root.querySelector<HTMLSelectElement>('#select-player-vehicle')?.addEventListener('change', (event) => {
      const id = (event.currentTarget as HTMLSelectElement).value as PlayerVehicleId;
      if (VEHICLE_IDS.includes(id)) this.callbacks.onSelectVehicle?.(id);
    });
    this.root.querySelector('#btn-garage-open')?.addEventListener('click', () => this.garageDrawer.openDrawer('garage'));
    this.root.querySelector('#btn-garage-dock')?.addEventListener('click', () => this.garageDrawer.openDrawer('route'));
    this.telemetryToggleBtn?.addEventListener('click', () => this.toggleTelemetry());
    this.root.querySelector('#btn-start-drive')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onStartDrive();
    });
    this.root.querySelectorAll<HTMLButtonElement>('.pan-preset-chip').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        this.selectedPanStartId = el.dataset.startId ?? 'gurugram';
        this.selectedPanEndId = el.dataset.endId ?? 'kasauli';
        this.applySelectedPanRoute(false);
        void this.loadSelectedRoadRoute();
      });
    });
    this.panStartSelect.addEventListener('change', () => {
      const nextStart = this.panStartSelect.value;
      if (nextStart === this.selectedPanEndId) {
        this.selectedPanEndId = this.selectedPanStartId;
      }
      this.selectedPanStartId = nextStart;
      this.panStartSelect.blur();
      this.applySelectedPanRoute(false);
      void this.loadSelectedRoadRoute();
    });
    this.panEndSelect.addEventListener('change', () => {
      const nextEnd = this.panEndSelect.value;
      if (nextEnd === this.selectedPanStartId) {
        this.selectedPanStartId = this.selectedPanEndId;
      }
      this.selectedPanEndId = nextEnd;
      this.panEndSelect.blur();
      this.applySelectedPanRoute(false);
      void this.loadSelectedRoadRoute();
    });
    this.panSwapBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const prevStart = this.selectedPanStartId;
      this.selectedPanStartId = this.selectedPanEndId;
      this.selectedPanEndId = prevStart;
      this.applySelectedPanRoute(false);
      void this.loadSelectedRoadRoute();
    });
    this.root.querySelectorAll<HTMLButtonElement>('.pan-pace-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        this.selectedPanMinutes = Number(el.dataset.minutes ?? '7');
        this.applySelectedPanRoute(false);
      });
    });

    const beginScrub = () => {
      this.isScrubbingProgress = true;
      this.lastCommittedScrubVal = null;
    };
    const commitScrub = () => {
      const val = Number(this.routeScrubInput.value);
      this.isScrubbingProgress = false;
      this.routeScrubPctEl.textContent = `${val}%`;
      if (this.lastCommittedScrubVal === val) return;
      this.lastCommittedScrubVal = val;
      this.callbacks.onScrubRouteProgress?.(val / 100);
      this.routeScrubInput.blur();
    };
    this.routeScrubInput.addEventListener('pointerdown', beginScrub);
    this.routeScrubInput.addEventListener('mousedown', beginScrub);
    this.routeScrubInput.addEventListener('input', () => {
      this.routeScrubPctEl.textContent = `${this.routeScrubInput.value}%`;
    });
    this.routeScrubInput.addEventListener('change', commitScrub);
    this.routeScrubInput.addEventListener('pointerup', () => {
      this.isScrubbingProgress = false;
    });
    this.continueSavedBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onContinueSaved?.();
    });
    this.root.querySelector('#btn-resume')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onResume();
    });
    this.root.querySelector('#btn-pause')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onPause();
    });
    this.root.querySelector('#btn-restart')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onRestart();
    });
    this.root.querySelector('#btn-title')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onReturnToTitle();
    });
    this.exploreBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onKeepExploring();
    });
    this.returnDriveBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onReverseDirection();
    });
    this.root.querySelector('#btn-drive-again')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onRestart();
    });

    this.dockToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleDock();
    });
    this.spawnCarBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onSpawnCar();
    });
    this.clearCarsBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onClearCars();
    });
    this.limitToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleSpeedLimit();
    });
    this.maxSpeedInput.addEventListener('input', () => {
      const val = Number(this.maxSpeedInput.value);
      this.maxSpeedLabel.textContent = `${val} km/h`;
      this.callbacks.onMaxSpeedChange(val);
    });
    this.weatherCycleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const next = getNextDockWeatherState(this.currentWeatherMode);
      this.callbacks.onWeatherChange(next.weather);
    });
    this.weatherHudBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const next = getNextDockWeatherState(this.currentWeatherMode);
      this.callbacks.onWeatherChange(next.weather);
    });
    this.weatherSelect.addEventListener('change', () => {
      this.callbacks.onWeatherChange(this.weatherSelect.value as WeatherMode);
      this.weatherSelect.blur();
    });
    this.timeOfDaySelect.addEventListener('change', () => {
      this.callbacks.onTimeOfDayChange(
        this.timeOfDaySelect.value as TimeOfDayMode
      );
      this.timeOfDaySelect.blur();
    });
    this.hillVisSelect.addEventListener('change', () => {
      this.callbacks.onHillVisibilityChange(
        this.hillVisSelect.value as HillVisibilityMode
      );
      this.hillVisSelect.blur();
    });
    this.cameraBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onCycleCamera();
    });
    this.tripSummaryBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.openTripSummaryModal();
    });
    this.tripSummaryCloseBtn.addEventListener('click', () => {
      this.tripSummaryEl.classList.add('hidden');
    });
    this.tripSummaryEl.addEventListener('click', (e) => {
      if (e.target === this.tripSummaryEl) {
        this.tripSummaryEl.classList.add('hidden');
      }
    });
    this.liveMapBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.openGoogleMapModal();
    });
    this.elevationToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleElevationModal();
    });
    this.elevationCloseBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.elevationModalEl.classList.add('hidden');
    });
    this.elevationModalEl.addEventListener('click', (e) => {
      if (e.target === this.elevationModalEl) {
        this.elevationModalEl.classList.add('hidden');
      }
    });
    this.root.querySelectorAll('.elev-route-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        const routeId = (el.dataset.routeId || 'kmp_direct') as RouteComparisonId;
        this.activeComparisonRoute = routeId;
        this.root.querySelectorAll('.elev-route-btn').forEach((b) => b.classList.remove('active'));
        el.classList.add('active');
        this.elevationPanel.setComparisonRoute(routeId);
        this.renderElevationRouteSummary();
        this.openElevationModal(false);
      });
    });
    this.root.querySelectorAll('.elev-astar-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        const priority = (el.dataset.priority || 'fastest') as RoutePriorityPreset;
        this.activeAStarPriority = priority;
        this.root
          .querySelectorAll('.elev-astar-btn')
          .forEach((b) => b.classList.remove('active'));
        el.classList.add('active');
        this.renderElevationAStarAndBayesian();
      });
    });

    this.labToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleExperimentLabModal();
    });
    this.labCloseBtn.addEventListener('click', () => {
      this.labModalEl.classList.add('hidden');
    });
    this.labModalEl.addEventListener('click', (e) => {
      if (e.target === this.labModalEl) {
        this.labModalEl.classList.add('hidden');
      }
    });

    this.saveToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleSaveJournalModal();
    });
    this.saveCloseBtn.addEventListener('click', () => {
      this.saveModalEl.classList.add('hidden');
    });
    this.saveModalEl.addEventListener('click', (e) => {
      if (e.target === this.saveModalEl) {
        this.saveModalEl.classList.add('hidden');
      }
    });
    this.teleportToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleTeleportModal();
    });
    this.teleportCloseBtn.addEventListener('click', () => {
      this.teleportModalEl.classList.add('hidden');
    });
    this.teleportModalEl.addEventListener('click', (e) => {
      if (e.target === this.teleportModalEl) {
        this.teleportModalEl.classList.add('hidden');
      }
    });
    this.planHubBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const next: HudViewMode =
        this.hudViewMode === 'planning' ? 'driving' : 'planning';
      this.setHudViewMode(next);
      this.callbacks.onSetHudViewMode?.(next);
    });
    this.trafficCamToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleTrafficCamera?.();
    });
    this.trafficCamPrevBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onStepTrafficCamera?.(-1);
    });
    this.trafficCamNextBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onStepTrafficCamera?.(1);
    });
    this.trafficCamCloseBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleTrafficCamera?.();
    });
    this.root.querySelectorAll('.traffic-cam-chip').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        const idx = Number(el.dataset.camIndex ?? '0');
        this.callbacks.onSelectTrafficCamera?.(idx);
      });
    });
    this.photoRestoreBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.setHudViewMode('driving');
      this.callbacks.onSetHudViewMode?.('driving');
    });
    this.routeStatsBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleRouteStatsModal();
    });
    this.autopilotBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleAutopilot?.();
    });
    this.quickDestSelect.addEventListener('change', () => {
      const destId = this.quickDestSelect.value as SelectableDestinationId;
      this.quickDestSelect.blur();
      this.callbacks.onSelectAndJumpDestination?.(destId);
    });
    this.routeStatsCloseBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.routeStatsModalEl.classList.add('hidden');
    });
    this.routeStatsModalEl.addEventListener('click', (e) => {
      if (e.target === this.routeStatsModalEl) {
        this.routeStatsModalEl.classList.add('hidden');
      }
    });
    this.root.querySelector('#btn-pause-stats')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.openRouteStatsModal();
    });
    this.root.querySelector('#btn-arrival-stats')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.openRouteStatsModal();
    });
    this.signalLeftBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleTurnSignal?.('left');
    });
    this.signalHazardBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleTurnSignal?.('hazard');
    });
    this.signalRightBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleTurnSignal?.('right');
    });
    this.planningHubCloseBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.setHudViewMode('driving');
      this.callbacks.onSetHudViewMode?.('driving');
    });
    this.planningHubModalEl.addEventListener('click', (e) => {
      if (e.target === this.planningHubModalEl) {
        this.setHudViewMode('driving');
        this.callbacks.onSetHudViewMode?.('driving');
      }
    });
    this.routeDirCloseBtn.addEventListener('click', () => {
      this.routeDirModalEl.classList.add('hidden');
    });
    this.routeDirModalEl.addEventListener('click', (e) => {
      if (e.target === this.routeDirModalEl) {
        this.routeDirModalEl.classList.add('hidden');
      }
    });
    this.gmapCloseBtn.addEventListener('click', () => {
      this.gmapModalEl.classList.add('hidden');
    });
    this.gmapModalEl.addEventListener('click', (e) => {
      if (e.target === this.gmapModalEl) {
        this.gmapModalEl.classList.add('hidden');
      }
    });
    this.root.querySelectorAll('.gmap-type-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        const mapType = (el.dataset.mapType || 'terrain') as
          | 'terrain'
          | 'hybrid'
          | 'roadmap';
        this.root
          .querySelectorAll('.gmap-type-btn')
          .forEach((b) => b.classList.remove('active'));
        el.classList.add('active');
        this.gmapController.setMapType(mapType);
      });
    });
    this.root.querySelector('#btn-gmap-center')?.addEventListener('click', () => {
      if (this.latestPlayerSnapshot) {
        this.gmapController.centerOnVehicle(this.latestPlayerSnapshot.gps);
      }
    });
    this.voiceToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleVoiceAlerts();
    });
    this.ambientToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleAmbient();
    });
    this.stereoToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.callbacks.onToggleStereo) {
        const st = this.callbacks.onToggleStereo();
        this.syncStereoState(st);
      }
    });
    this.stereoMp3Btn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.stereoMp3Input.click();
    });
    this.stereoMp3Input.addEventListener('change', async () => {
      const file = this.stereoMp3Input.files?.[0];
      if (!file || !this.callbacks.onLoadStereoFile) return;
      const st = await this.callbacks.onLoadStereoFile(file);
      this.syncStereoState(st);
      this.showToast(`Car Stereo Playing: ${st.mp3Name ?? file.name}`);
      this.stereoMp3Input.value = '';
    });
    this.windowToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.callbacks.onToggleWindowsDown) {
        const st = this.callbacks.onToggleWindowsDown();
        this.syncStereoState(st);
      }
    });
    this.nightShieldBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.callbacks.onToggleNightShield) {
        const enabled = this.callbacks.onToggleNightShield();
        this.syncNightShield(enabled);
      } else {
        this.syncNightShield(!this.nightShieldActive);
      }
    });
    this.muteBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleMute();
    });
    this.nightToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const isNight = this.timeOfDaySelect.value === 'night';
      this.callbacks.onTimeOfDayChange(isNight ? 'day' : 'night');
    });
    this.reverseDirBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onReverseDirection();
    });
    this.exploreToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleExplore();
    });
    this.radioPwrBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onToggleRadio();
    });
    this.radioNatureBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onSelectRadioStation('himachal_nature');
    });
    this.radioTrafficBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.callbacks.onSelectRadioStation('highway_traffic');
    });
    this.radioVolInput.addEventListener('input', () => {
      this.callbacks.onRadioVolumeChange(Number(this.radioVolInput.value) / 100);
    });
    this.cockpitPhotoBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.triggerCockpitPhotoCapture();
    });
    this.cockpitVoiceBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.voiceController.toggle();
    });

    this.bottomHudModeBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const nextMode = this.callbacks.onCycleHudMode?.() ?? 'driving';
      this.setHudViewMode(nextMode);
    });

    this.minimapChipBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.setMinimapExpanded(!this.minimapExpanded);
    });

    this.root.querySelector('#btn-discovery-dismiss')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        this.callbacks.onDismissDiscoveryEvent?.(this.activeDiscoveryEvent.id);
      }
      this.setDiscoveryEvent(null);
    });
    this.root.querySelector('#btn-discovery-explore')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        this.callbacks.onExploreDiscoveryEvent?.(this.activeDiscoveryEvent.id);
      }
    });
    this.root.querySelector('#btn-discovery-photo')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        this.callbacks.onCaptureDiscoveryPhoto?.(this.activeDiscoveryEvent.id);
        if (!this.saveModalEl.classList.contains('hidden')) {
          this.renderSaveJournal();
        }
      }
    });
    this.root.querySelector('#btn-discovery-ai')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        const evt = this.activeDiscoveryEvent;
        this.setAiDrawerOpen(true);
        void this.triggerAiQuery(
          `Tell me about ${evt.title} (${evt.subtitle}) near my current location along the Gurugram–Kasauli–Narkanda corridor.`
        );
      }
    });
    this.root.querySelector('#btn-discovery-like')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        this.callbacks.onRateDiscoveryEvent?.(this.activeDiscoveryEvent.id, true);
      }
    });
    this.root.querySelector('#btn-discovery-dislike')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.activeDiscoveryEvent) {
        this.callbacks.onRateDiscoveryEvent?.(this.activeDiscoveryEvent.id, false);
      }
    });

    this.jumpSelect.addEventListener('change', () => {
      const id = this.jumpSelect.value;
      if (this.network.isCustomPanRoute && this.network.customPanPlan && id.startsWith('pan_leg_')) {
        const legIdx = Math.max(0, Math.min(3, Number(id.replace('pan_leg_', '')) - 1));
        const legU = [0.02, 0.28, 0.58, 0.85][legIdx] ?? 0.02;
        const odoHint = Number((legU * this.network.customPanPlan.roadKm).toFixed(1));
        this.callbacks.onJumpToLandmark(id, 0.08, odoHint);
      } else {
        const found = LANDMARK_JUMPS.find((j) => j.id === id);
        if (found) {
          this.callbacks.onJumpToLandmark(
            found.segmentId,
            found.t,
            found.odometerKmHint
          );
        }
      }
      this.jumpSelect.value = '';
      this.jumpSelect.blur();
    });

    this.aiToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.toggleAiDrawer();
    });
    this.aiCloseBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.setAiDrawerOpen(false);
    });
    this.root.querySelectorAll('.ai-quick-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.blur();
        const prompt = el.dataset.prompt || undefined;
        void this.triggerAiQuery(prompt);
      });
    });
    this.aiDecisionBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      void this.triggerAiRiskCheck();
    });
    this.liveTranslateLangSelect.addEventListener('change', () => {
      this.liveTranslateClient.setTargetLanguage(this.liveTranslateLangSelect.value);
      this.liveTranslateLangSelect.blur();
    });
    this.liveTranslateToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      const st = this.liveTranslateClient.getState();
      if (st.active || st.connecting) {
        this.liveTranslateClient.stop();
      } else {
        void this.liveTranslateClient.start(this.liveTranslateLangSelect.value);
      }
    });
    this.aiSendBtn.addEventListener('click', () => {
      const q = this.aiInputEl.value.trim();
      void this.triggerAiQuery(q || undefined);
    });
    this.aiInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = this.aiInputEl.value.trim();
        void this.triggerAiQuery(q || undefined);
      } else if (e.key === 'Escape') {
        this.aiInputEl.blur();
      }
    });

    this.cmdToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      if (this.cmdBarEl.classList.contains('hidden')) {
        this.openCommandConsole('/');
      } else {
        this.closeCommandConsole();
      }
    });
    this.cmdRunBtn.addEventListener('click', () => {
      this.submitCommandConsole();
    });
    this.cmdCloseBtn.addEventListener('click', () => {
      this.closeCommandConsole();
    });
    this.cmdInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submitCommandConsole();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeCommandConsole();
      }
    });
  }

  closeActiveSubModal(): boolean {
    if (!this.cmdBarEl.classList.contains('hidden')) {
      this.closeCommandConsole();
      return true;
    }
    if (!this.routeStatsModalEl.classList.contains('hidden')) {
      this.routeStatsModalEl.classList.add('hidden');
      return true;
    }
    if (!this.tripSummaryEl.classList.contains('hidden')) {
      this.tripSummaryEl.classList.add('hidden');
      return true;
    }
    if (!this.gmapModalEl.classList.contains('hidden')) {
      this.gmapModalEl.classList.add('hidden');
      return true;
    }
    if (!this.elevationModalEl.classList.contains('hidden')) {
      this.elevationModalEl.classList.add('hidden');
      return true;
    }
    if (!this.labModalEl.classList.contains('hidden')) {
      this.labModalEl.classList.add('hidden');
      return true;
    }
    if (!this.saveModalEl.classList.contains('hidden')) {
      this.saveModalEl.classList.add('hidden');
      return true;
    }
    if (!this.routeDirModalEl.classList.contains('hidden')) {
      this.routeDirModalEl.classList.add('hidden');
      return true;
    }
    if (!this.teleportModalEl.classList.contains('hidden')) {
      this.teleportModalEl.classList.add('hidden');
      return true;
    }
    if (!this.planningHubModalEl.classList.contains('hidden')) {
      this.setHudViewMode('driving');
      this.callbacks.onSetHudViewMode?.('driving');
      return true;
    }
    return false;
  }

  openTripSummaryModal(): void {
    const snap = this.latestPlayerSnapshot ?? {
      odometerKm: 0,
      elapsedSeconds: 0,
      tripDirection: 1 as const,
      gps: { lat: 28.4065, lon: 77.0319, elevationM: 225 },
      segmentId: 'spr_gurugram',
    };
    const summary = computeTripSummary(snap);
    const seg = this.network.getSegment(snap.segmentId);

    const plan = this.network.customPanPlan;
    const isCustom = this.network.isCustomPanRoute && Boolean(plan);
    const totalRoadKm = isCustom && plan ? plan.roadKm : summary.totalDistanceKm;
    const aerialKm = isCustom && plan ? plan.geodesicKm : summary.aerialCorridorKm;
    const progressPct = isCustom && plan
      ? Math.min(100, Math.max(0, Math.round((snap.odometerKm / Math.max(1, plan.roadKm)) * 100)))
      : summary.progressPct;
    const remKm = isCustom && plan
      ? Math.max(0, Number((plan.roadKm - snap.odometerKm).toFixed(1)))
      : summary.remainingKm;
    const legsList =
      isCustom && plan
        ? plan.segments.map((s) => ({
            label: s.name,
            highlight: s.region,
            km: s.realKm,
            estimatedRealMin: Math.max(5, Math.round((s.realKm / 65) * 60)),
          }))
        : summary.routeLegs;

    this.tripSummaryContentEl.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px;">
        <div style="padding: 12px 14px; border-radius: 10px; background: rgba(255,255,255,0.06); border: 1px solid rgba(251,191,36,0.25);">
          <div style="font-size: 10.5px; color: #94a3b8; font-weight: 700; letter-spacing: 0.08em;">TOTAL DISTANCE</div>
          <div style="font-size: 24px; font-weight: 900; color: #fbbf24; margin-top: 2px;">${totalRoadKm} km</div>
          <div style="font-size: 11px; color: #cbd5e1;">${aerialKm} km Aerial Straight-Line</div>
        </div>
        <div style="padding: 12px 14px; border-radius: 10px; background: rgba(255,255,255,0.06); border: 1px solid rgba(56,189,248,0.25);">
          <div style="font-size: 10.5px; color: #94a3b8; font-weight: 700; letter-spacing: 0.08em;">ESTIMATED TRAVEL TIME</div>
          <div style="font-size: 24px; font-weight: 900; color: #38bdf8; margin-top: 2px;">${isCustom && plan ? `${plan.targetMinutes}m 00s` : summary.estimatedCompressedLabel}</div>
          <div style="font-size: 11px; color: #cbd5e1;">Real Highway ETA: ${summary.estimatedRealHighwayLabel}</div>
        </div>
        <div style="padding: 12px 14px; border-radius: 10px; background: rgba(255,255,255,0.06); border: 1px solid rgba(74,222,128,0.22);">
          <div style="font-size: 10.5px; color: #94a3b8; font-weight: 700; letter-spacing: 0.08em;">PROGRESS &amp; REMAINING</div>
          <div style="font-size: 24px; font-weight: 900; color: #4ade80; margin-top: 2px;">${summary.drivenDistanceKm.toFixed(1)} km</div>
          <div style="font-size: 11px; color: #cbd5e1;">${remKm.toFixed(1)} km left · ETA ${summary.remainingEtaLabel}</div>
        </div>
      </div>

      <div style="margin-bottom: 14px; padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.04);">
        <div style="display: flex; justify-content: space-between; font-size: 12px; color: #e2e8f0; margin-bottom: 6px;">
          <span><strong>Active Stretch:</strong> ${escapeHtml(seg.name)}</span>
          <span>${progressPct}% Complete · Elapsed ${summary.elapsedTimeLabel}</span>
        </div>
        <div style="width: 100%; height: 8px; border-radius: 999px; background: rgba(148,163,184,0.22); overflow: hidden;">
          <div style="width: ${progressPct}%; height: 100%; background: linear-gradient(90deg, #38bdf8, #4ade80);"></div>
        </div>
        <div style="font-size: 11.5px; color: #94a3b8; margin-top: 6px;">
          ${isCustom && plan ? `${escapeHtml(plan.start.name)} → ${escapeHtml(plan.end.name)}` : summary.directionLabel} · Live GPS: ${snap.gps.lat.toFixed(4)}° N, ${snap.gps.lon.toFixed(4)}° E (${snap.gps.elevationM} m ASL)
        </div>
      </div>

      <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.08em; color: #94a3b8; text-transform: uppercase; margin-bottom: 8px;">${totalRoadKm} km Route Breakdown</div>
      <div style="display: flex; flex-direction: column; gap: 6px;">
        ${legsList
          .map(
            (leg) => `
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 11px; border-radius: 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);">
            <div>
              <div style="font-size: 12.5px; font-weight: 700; color: #f8fafc;">${escapeHtml(leg.label)}</div>
              <div style="font-size: 11px; color: #94a3b8;">${escapeHtml(leg.highlight)}</div>
            </div>
            <div style="text-align: right; white-space: nowrap;">
              <div style="font-size: 13px; font-weight: 800; color: #fbbf24;">${leg.km} km</div>
              <div style="font-size: 10.5px; color: #38bdf8;">~${leg.estimatedRealMin} min real</div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
      <div style="display: flex; justify-content: flex-end; margin-top: 12px;">
        <button id="btn-trip-open-stats" class="hud-pill-btn active" type="button">📊 Detailed Route Stats [Z]</button>
      </div>
    `;
    this.tripSummaryContentEl
      .querySelector('#btn-trip-open-stats')
      ?.addEventListener('click', () => {
        this.tripSummaryEl.classList.add('hidden');
        this.openRouteStatsModal();
      });
    this.tripSummaryEl.classList.remove('hidden');
  }

  toggleRouteStatsModal(): void {
    if (this.routeStatsModalEl.classList.contains('hidden')) {
      this.openRouteStatsModal();
    } else {
      this.routeStatsModalEl.classList.add('hidden');
    }
  }

  openRouteStatsModal(): void {
    this.renderRouteStatsModal();
    this.routeStatsModalEl.classList.remove('hidden');
  }

  private renderRouteStatsModal(): void {
    const snap = this.latestPlayerSnapshot;
    const seg = snap
      ? this.network.getSegment(snap.segmentId)
      : this.network.getSegment(this.network.startSegmentId);
    const stats = computeDetailedRouteStats({
      odometerKm: snap?.odometerKm ?? 0,
      aerialKm: snap?.aerialKm ?? 0,
      elapsedSeconds: snap?.elapsedSeconds ?? 0,
      movingSeconds: snap?.movingSeconds ?? 0,
      speedKmh: snap?.speedKmh ?? 0,
      topSpeedKmh: snap?.topSpeedKmh ?? 0,
      currentElevationM: snap?.gps.elevationM ?? 225,
      peakElevationM: snap?.peakElevationM ?? 225,
      totalElevationClimbedM: snap?.totalElevationClimbedM ?? 0,
      totalElevationDescendedM: snap?.totalElevationDescendedM ?? 0,
      gradientPct: snap?.gradientPct ?? 0,
      fuelUsedLiters: snap?.fuelUsedLiters ?? 0,
      instantFuelEffKmPerL: snap?.instantFuelEffKmPerL ?? 0,
      weatherMode: this.currentWeatherMode,
      destinationId: this.callbacks.onGetDestinationId?.() ?? 'kasauli_ridge',
      tripDirection: snap?.tripDirection ?? 1,
    });
    const instEffLabel =
      stats.instantFuelEffKmPerL > 0 ? `${stats.instantFuelEffKmPerL.toFixed(1)} km/L` : 'Idle';

    this.routeStatsContentEl.innerHTML = `
      <div class="route-stats-kpis">
        <div class="route-stats-kpi-card speed">
          <div class="route-stats-kpi-label">AVERAGE SPEED</div>
          <div class="route-stats-kpi-value">${stats.movingAvgSpeedKmh} km/h</div>
          <div class="route-stats-kpi-sub">Overall ${stats.overallAvgSpeedKmh} km/h · Peak ${stats.peakSpeedKmh} km/h</div>
        </div>
        <div class="route-stats-kpi-card elev">
          <div class="route-stats-kpi-label">TOTAL ELEVATION CLIMBED</div>
          <div class="route-stats-kpi-value">+${stats.totalElevationClimbedM.toLocaleString()} m</div>
          <div class="route-stats-kpi-sub">Peak ${stats.peakElevationM.toLocaleString()} m ASL · Descended -${stats.totalElevationDescendedM.toLocaleString()} m</div>
        </div>
        <div class="route-stats-kpi-card fuel">
          <div class="route-stats-kpi-label">FUEL EFFICIENCY</div>
          <div class="route-stats-kpi-value">${stats.tripAvgFuelEffKmPerL.toFixed(1)} km/L</div>
          <div class="route-stats-kpi-sub">${stats.tripLitersPer100Km.toFixed(1)} L/100km · Live ${instEffLabel}</div>
        </div>
      </div>

      <div class="route-stats-two-col">
        <div class="route-stats-panel">
          <div class="route-stats-panel-title">⛰ Elevation Climb &amp; Grade Profile</div>
          <div class="route-stats-row"><span>Active Corridor</span><strong>${escapeHtml(seg.name)}</strong></div>
          <div class="route-stats-row"><span>Current Altitude &amp; Grade</span><strong>${stats.currentElevationM.toLocaleString()} m ASL (${stats.gradientPct >= 0 ? '+' : ''}${stats.gradientPct}%)</strong></div>
          <div class="route-stats-row"><span>Net Gain from Gurugram (225m)</span><strong>${stats.netElevationGainM >= 0 ? '+' : ''}${stats.netElevationGainM.toLocaleString()} m</strong></div>
          <div class="route-stats-row"><span>Climb Goal Progress (${stats.climbTargetM}m)</span><strong>${stats.climbProgressPct}%</strong></div>
          <div class="route-stats-progress-track">
            <div class="route-stats-progress-fill" style="width: ${stats.climbProgressPct}%;"></div>
          </div>
          <div class="route-stats-row" style="margin-top:2px;"><span>Road vs Aerial Ratio</span><strong>${stats.drivenDistanceKm} km / ${stats.aerialDistanceKm} km (${stats.tortuosityRatio}×)</strong></div>
        </div>

        <div class="route-stats-panel">
          <div class="route-stats-panel-title">⛽ Powertrain, Fuel &amp; Pace Audit</div>
          <div class="route-stats-row"><span>Economy Rating</span><strong>${escapeHtml(stats.economyRating)}</strong></div>
          <div class="route-stats-row"><span>Fuel Consumed / Remaining</span><strong>${stats.fuelUsedLiters.toFixed(2)} L used · ${stats.fuelRemainingLiters.toFixed(1)} L left (${stats.fuelRemainingPct}%)</strong></div>
          <div class="route-stats-progress-track">
            <div class="route-stats-progress-fill fuel" style="width: ${stats.fuelRemainingPct}%;"></div>
          </div>
          <div class="route-stats-row"><span>Estimated Tank Range</span><strong>~${stats.estimatedRangeKm.toLocaleString()} km</strong></div>
          <div class="route-stats-row"><span>Drive / Moving Duration</span><strong>${stats.elapsedTimeLabel} (${stats.movingTimeLabel} moving)</strong></div>
          <div class="route-stats-row"><span>Estimated CO₂ Output</span><strong>${stats.estimatedCo2Kg.toFixed(1)} kg CO₂</strong></div>
        </div>
      </div>

      <div class="route-stats-panel-title" style="margin-bottom: 6px; color: #94a3b8;">4-Act Corridor Progression</div>
      <div class="route-stats-acts-grid">
        ${stats.actBreakdown
          .map(
            (act) => `
          <div class="route-stats-act-card ${act.status === 'Completed' ? 'is-completed' : act.status === 'Active' ? 'is-active' : ''}">
            <div style="min-width:0;">
              <div style="font-size: 12px; font-weight: 800; color: #f8fafc;">${escapeHtml(act.title)}</div>
              <div style="font-size: 10.5px; color: #94a3b8;">${escapeHtml(act.rangeLabel)} · ${escapeHtml(act.elevationBand)}</div>
            </div>
            <span class="route-stats-act-badge">${act.status}</span>
          </div>
        `
          )
          .join('')}
      </div>
      ${(() => {
        const mathState =
          this.callbacks.onGetMathInspectorState?.() ?? createInitialRouteMathState();
        const climateState = this.callbacks.onGetCabinClimate?.() ??
          this.latestCabinClimate ?? {
            acEnabled: true,
            targetTempC: 22,
            cabinTempC: 23,
            fanLevel: 2,
            defrosterActive: false,
            defrostProgress: 0.45,
            lastCommandLabel: 'Auto 22°C',
          };
        return renderMathTelemetrySection(
          mathState,
          climateState,
          this.callbacks.onGetNightShield?.() ?? this.nightShieldActive
        );
      })()}
    `;

    this.routeStatsContentEl
      .querySelector('#btn-math-night-shield')
      ?.addEventListener('click', () => {
        const next = this.callbacks.onToggleNightShield?.() ?? !this.nightShieldActive;
        this.syncNightShield(next);
        this.renderRouteStatsModal();
      });
    this.routeStatsContentEl
      .querySelector('#btn-math-ramp-align')
      ?.addEventListener('click', () => {
        this.callbacks.onToggleRampAlign?.();
        this.renderRouteStatsModal();
      });
    this.routeStatsContentEl
      .querySelector('#btn-math-horn-dipper')
      ?.addEventListener('click', () => {
        this.callbacks.onTriggerHornDipper?.();
        this.renderRouteStatsModal();
      });
    this.routeStatsContentEl
      .querySelector('#btn-math-pit-stop')
      ?.addEventListener('click', () => {
        this.callbacks.onTriggerPitStopRecover?.();
        this.renderRouteStatsModal();
      });
    this.routeStatsContentEl
      .querySelectorAll<HTMLButtonElement>('.btn-climate-cmd')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const cmd = btn.dataset.climateCmd;
          if (!this.callbacks.onApplyClimateAction) return;
          if (cmd === 'cool') {
            this.syncCabinClimate(
              this.callbacks.onApplyClimateAction({ type: 'delta_temp', deltaC: -2 })
            );
          } else if (cmd === 'heat') {
            this.syncCabinClimate(
              this.callbacks.onApplyClimateAction({ type: 'delta_temp', deltaC: 2 })
            );
          } else if (cmd === 'defrost_on') {
            this.syncCabinClimate(
              this.callbacks.onApplyClimateAction({ type: 'defroster', enabled: true })
            );
          } else if (cmd === 'defrost_off') {
            this.syncCabinClimate(
              this.callbacks.onApplyClimateAction({ type: 'defroster', enabled: false })
            );
          }
          this.renderRouteStatsModal();
        });
      });
    this.routeStatsContentEl
      .querySelector('#btn-math-copy-debrief')
      ?.addEventListener('click', () => {
        const mathState =
          this.callbacks.onGetMathInspectorState?.() ?? createInitialRouteMathState();
        const md = buildTelemetryMarkdownDebrief(mathState);
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(md).catch(() => {});
        }
        this.showToast('Copied Markdown Mathematical Telemetry Debrief');
      });
  }

  openGoogleMapModal(): void {
    const gps = this.latestPlayerSnapshot?.gps ?? {
      lat: 28.4065,
      lon: 77.0319,
      elevationM: 225,
    };
    this.gmapModalEl.classList.remove('hidden');
    void this.gmapController.ensureInitialized(gps);
  }

  setSavedResumeInfo(saved: JourneySaveState | null): void {
    if (!saved) {
      this.continueSavedBtn.classList.add('hidden');
      return;
    }
    this.continueSavedBtn.textContent = `Continue Saved (${saved.odometerKm.toFixed(1)} km · Chunk ${saved.coords.chunkX},${saved.coords.chunkZ})`;
    this.continueSavedBtn.classList.remove('hidden');
  }

  openElevationModal(selectNearest = true): void {
    const gps = this.latestPlayerSnapshot?.gps ?? {
      lat: 28.4065,
      lon: 77.0319,
      elevationM: 225,
    };
    const segId = this.latestPlayerSnapshot?.segmentId ?? this.network.startSegmentId;
    const seg = this.network.getSegment(segId);
    const t = this.latestPlayerSnapshot
      ? this.latestPlayerSnapshot.s / Math.max(1, seg.worldLength)
      : 0;
    if (selectNearest && this.latestPlayerSnapshot && !this.network.isCustomPanRoute) {
      this.selectedWaypoint = findNearestCatalogWaypoint(
        Math.max(0, Math.min(400, this.latestPlayerSnapshot.odometerKm))
      );
      this.elevationPanel.setSelectedWaypoint(this.selectedWaypoint.id);
    }
    this.elevationPanel.setComparisonRoute(this.activeComparisonRoute);
    this.elevationModalEl.classList.remove('hidden');
    this.renderElevationAStarAndBayesian();
    this.renderElevationRouteSummary();
    this.elevationPanel.render(gps, segId, t);
    if (!this.network.isCustomPanRoute) {
      this.renderElevationWaypointCard();
    } else if (this.network.customPanPlan) {
      const p = this.network.customPanPlan;
      this.elevationWaypointHostEl.innerHTML = `<div style="font-size:12px; color:#cbd5e1; padding:8px 10px; border-radius:8px; background:rgba(255,255,255,0.04);">Corridor: <strong>${escapeHtml(p.start.name)} (${p.start.elevation_m}m)</strong> → <strong>${escapeHtml(p.end.name)} (${p.end.elevation_m}m)</strong> · ${p.roadKm} km road (${p.geodesicKm} km geodesic)</div>`;
    }
  }

  toggleElevationModal(): void {
    if (this.elevationModalEl.classList.contains('hidden')) {
      this.openElevationModal(true);
    } else {
      this.elevationModalEl.classList.add('hidden');
    }
  }

  private renderElevationAStarAndBayesian(): void {
    const rec = this.callbacks.onGetBayesianRecommendation?.();
    if (rec) {
      this.elevBayesianBannerEl.innerHTML = `<strong style="color:#38bdf8;">🎯 Bayesian Route Match (${rec.confidencePct}%):</strong> ${escapeHtml(
        rec.headline
      )} <span style="color:#94a3b8;">(Recommended A*: <strong>${escapeHtml(
        rec.recommendedPriority.replace('_', ' ')
      )}</strong>)</span>`;
    } else {
      this.elevBayesianBannerEl.innerHTML =
        '<strong style="color:#38bdf8;">🎯 Bayesian Route Match:</strong> Rate roadside discoveries (👍/👎) to personalize route scoring.';
    }

    const startId = this.network.isCustomPanRoute ? 'pan_leg_1' : 'spr_gurugram';
    const goalId = this.network.isCustomPanRoute ? 'pan_leg_4' : 'kasauli_old_mall';
    const metrics = buildElevationCorridorMetrics(
      this.network,
      this.activeAStarPriority,
      startId,
      goalId
    );
    const liveAStar = this.callbacks.onSolveAStarRoute?.(this.activeAStarPriority);
    const routeObj = liveAStar ?? metrics.aStar;
    const hopsText = routeObj ? `${routeObj.path.length} segments` : 'Corridor';
    const timeText = routeObj
      ? `~${Math.floor(routeObj.totalTimeMin / 60)}h ${Math.round(routeObj.totalTimeMin % 60)}m real`
      : '';
    const gainText = routeObj ? `+${routeObj.totalElevationGainM} m gain` : '+1,335 m';
    const scenicText = routeObj ? `Scenic ${routeObj.avgScenicScore}/100` : '';
    const endLabel =
      this.network.isCustomPanRoute && this.network.customPanPlan
        ? `${escapeHtml(this.network.customPanPlan.end.name)} <strong>${this.network.customPanPlan.end.elevation_m} m</strong>`
        : `Kasauli Ridge <strong>${metrics.kasauliRidgeElevationM} m</strong>`;

    this.elevAStarMetricsEl.innerHTML = `<strong style="color:#4ade80;">A* (${escapeHtml(
      this.activeAStarPriority.replace('_', ' ')
    )}):</strong> ${metrics.roadDistanceKm} km road vs <strong>${
      metrics.vincentyDirectKm
    } km</strong> Vincenty geodesic (+${
      metrics.windingDetourPct
    }% winding) · ${hopsText} · ${gainText}${
      timeText ? ` · ${timeText}` : ''
    }${scenicText ? ` · ${scenicText}` : ''} · ${endLabel}`;
  }

  private renderElevationRouteSummary(): void {
    if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      const p = this.network.customPanPlan;
      this.elevationRouteSummaryEl.innerHTML = `<strong style="color:#38bdf8;">${escapeHtml(p.corridorHeadline ?? `${p.start.name} → ${p.end.name}`)}</strong> · ${p.roadKm} km · Peak ${p.peakElevationM} m ASL · +${p.elevationGainM} m climb · ~${p.targetMinutes} min drive`;
      return;
    }
    const opt =
      ROUTE_COMPARISON_OPTIONS.find((r) => r.id === this.activeComparisonRoute) ??
      ROUTE_COMPARISON_OPTIONS[0];
    this.elevationRouteSummaryEl.innerHTML = `<strong style="color:${opt.color};">${opt.label}</strong> · ${opt.totalDistanceKm} km · +${opt.totalAscentM} m ascent / -${opt.totalDescentM} m descent · ~${Math.floor(opt.estimatedMinutes / 60)}h ${opt.estimatedMinutes % 60}m real · Scenic ${opt.scenicScore}/100 — ${opt.summary}`;
  }

  private renderElevationWaypointCard(): void {
    const wp = this.selectedWaypoint;
    const badge = wp.isAiGenerated ? 'AI LANDMARK VIEW' : 'CORRIDOR WAYPOINT';
    const thumbSrc = resolveWaypointImageSrc(wp);
    this.elevationWaypointHostEl.innerHTML = `
      <div class="elev-waypoint-card">
        <div class="elev-waypoint-thumb-wrap">
          <img id="elev-wp-img" src="${thumbSrc}" alt="${escapeHtml(wp.title)}" referrerpolicy="no-referrer" />
          <span class="elev-wp-badge">${badge}</span>
        </div>
        <div class="elev-waypoint-body">
          <div class="elev-wp-title">${escapeHtml(wp.title)}</div>
          <div class="elev-wp-meta">Km ${wp.km} · ${wp.elevationM} m ASL · ${wp.lat.toFixed(4)}° N, ${wp.lon.toFixed(4)}° E</div>
          <div class="elev-wp-narrative">${escapeHtml(wp.narrative)}</div>
          <div class="elev-wp-actions">
            <button id="btn-wp-start" class="hud-pill-btn active" type="button">▶ Start Here</button>
            <button id="btn-wp-save" class="hud-pill-btn" type="button">📍 Save Pin</button>
            <button id="btn-wp-ask-ai" class="hud-pill-btn ai-active" type="button">✨ Ask AI</button>
          </div>
        </div>
      </div>
    `;
    this.elevationWaypointHostEl.querySelector('#btn-wp-start')?.addEventListener('click', () => {
      this.elevationModalEl.classList.add('hidden');
      this.callbacks.onJumpToLandmark(wp.segmentId, wp.t, wp.km);
    });
    this.elevationWaypointHostEl.querySelector('#btn-wp-save')?.addEventListener('click', () => {
      this.callbacks.onSavePinMarker(wp.title, {
        segmentId: wp.segmentId,
        km: wp.km,
        lat: wp.lat,
        lon: wp.lon,
        elevationM: wp.elevationM,
      });
      this.showToast(`Pinned waypoint: ${wp.title}`);
    });
    this.elevationWaypointHostEl.querySelector('#btn-wp-ask-ai')?.addEventListener('click', () => {
      this.elevationModalEl.classList.add('hidden');
      this.setAiDrawerOpen(true);
      void this.triggerAiQuery(
        `Tell me about ${wp.title} (Km ${wp.km}, ${wp.elevationM} m ASL): terrain, road character, and memorable stops.`
      );
    });
  }

  toggleExperimentLabModal(): void {
    if (this.labModalEl.classList.contains('hidden')) {
      this.openExperimentLabModal();
    } else {
      this.labModalEl.classList.add('hidden');
    }
  }

  openExperimentLabModal(): void {
    this.renderExperimentLab();
    this.labModalEl.classList.remove('hidden');
  }

  private renderExperimentLab(): void {
    const snap = this.latestPlayerSnapshot;
    const km = snap?.odometerKm ?? 0;
    const elev = snap?.gps.elevationM ?? 225;
    const saveSnap = this.callbacks.onGetSaveSnapshot();
    const ev = simulateEvCorridorJourney(km, elev, 400, 1560, 60, saveSnap.evBatteryPct);
    const vista = computeChandigarhToKmpVista();

    this.labContentEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
        <div style="font-size:12px; color:#cbd5e1;">
          Active Experiment: <strong style="color:${saveSnap.activeExperimentId ? '#38bdf8' : '#94a3b8'};">${saveSnap.activeExperimentId ?? 'None (Baseline World)'}</strong>
        </div>
        <button id="btn-lab-revert" class="hud-pill-btn warn" type="button" ${saveSnap.activeExperimentId ? '' : 'disabled style="opacity:0.5;cursor:not-allowed;"'}>↺ Revert Baseline</button>
      </div>

      <div class="lab-grid">
        ${EXPERIMENT_SCENARIOS.map((sc) => {
          const isActive = saveSnap.activeExperimentId === sc.id;
          return `
            <div class="lab-card${isActive ? ' is-active' : ''}">
              <div style="font-size:13.5px; font-weight:800; color:#f8fafc;">${escapeHtml(sc.title)}</div>
              <div style="font-size:11.5px; font-weight:700; color:#fbbf24;">${escapeHtml(sc.question)}</div>
              <div style="font-size:11.5px; color:#cbd5e1; line-height:1.4; flex:1;">${escapeHtml(sc.impactSummary)}</div>
              <button class="hud-pill-btn ${isActive ? 'active' : 'ai-active'} btn-lab-apply" type="button" data-exp-id="${sc.id}">
                ${isActive ? '✓ Active Scenario' : 'Run Scenario'}
              </button>
            </div>
          `;
        }).join('')}
      </div>

      <div class="lab-ev-box">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
          <strong style="font-size:13px; color:#4ade80;">⚡ EV Climb Energy Audit (60 kWh · Live SoC ${saveSnap.evBatteryPct}%)</strong>
          <span style="font-size:12px; font-weight:800; color:#fbbf24;">Arrival SoC: ${ev.remainingBatteryPct}%</span>
        </div>
        <div style="font-size:12px; color:#e2e8f0; line-height:1.45;">${escapeHtml(ev.summary)}</div>
        <div style="font-size:11px; color:#94a3b8; margin-top:4px;">Recommended Chargers: ${escapeHtml(ev.recommendedStops.join(' · '))}</div>
      </div>

      <div class="lab-vista-box">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
          <strong style="font-size:13px; color:#38bdf8;">🔭 ${escapeHtml(vista.headline)}</strong>
          <button id="btn-lab-vista-ai" class="hud-pill-btn ai-active" type="button">Ask Gemini About Vista</button>
        </div>
        <div style="font-size:12px; color:#e2e8f0; line-height:1.45;">${escapeHtml(vista.explanation)}</div>
      </div>
    `;

    this.labContentEl.querySelector('#btn-lab-revert')?.addEventListener('click', () => {
      this.callbacks.onRevertExperiment();
      this.renderExperimentLab();
    });
    this.labContentEl.querySelectorAll('.btn-lab-apply').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const expId = (e.currentTarget as HTMLButtonElement).dataset.expId as ExperimentId;
        this.callbacks.onApplyExperiment(expId);
        this.renderExperimentLab();
      });
    });
    this.labContentEl.querySelector('#btn-lab-vista-ai')?.addEventListener('click', () => {
      this.labModalEl.classList.add('hidden');
      this.setAiDrawerOpen(true);
      void this.triggerAiQuery(
        'From Chandigarh Sector 17 (322m ASL) looking south toward KMP Expressway and Delhi (240 km away, ~4.5 km Earth curvature drop), explain what the skyline looks like, why only the Shivalik foothills north are visible, and contrast both horizons.'
      );
    });
  }

  toggleSaveJournalModal(): void {
    if (this.saveModalEl.classList.contains('hidden')) {
      this.openSaveJournalModal();
    } else {
      this.saveModalEl.classList.add('hidden');
    }
  }

  openSaveJournalModal(): void {
    this.renderSaveJournal();
    this.saveModalEl.classList.remove('hidden');
  }

  private renderSaveJournal(): void {
    const coords = this.callbacks.onGetCoordsSnapshot();
    const saveSnap = this.callbacks.onGetSaveSnapshot();
    const snap = this.latestPlayerSnapshot;
    const fuelPct = snap ? computeFuelRemainingPct(snap.fuelUsedLiters) : 100;

    this.saveContentEl.innerHTML = `
      <div class="save-meta-grid">
        <div class="save-meta-tile">
          <div style="font-size:10px; color:#94a3b8; font-weight:700;">WORLD COORDS &amp; CHUNK</div>
          <div style="font-size:12px; font-weight:800; color:#7dd3fc; margin-top:2px; font-family:monospace;">${escapeHtml(formatMinecraftWorldTag(coords))}</div>
        </div>
        <div class="save-meta-tile">
          <div style="font-size:10px; color:#94a3b8; font-weight:700;">GPS &amp; ALTITUDE</div>
          <div style="font-size:12px; font-weight:800; color:#f8fafc; margin-top:2px;">${coords.lat.toFixed(4)}° N, ${coords.lon.toFixed(4)}° E · ${coords.elevationM}m</div>
        </div>
        <div class="save-meta-tile">
          <div style="font-size:10px; color:#94a3b8; font-weight:700;">LANDMARKS &amp; ENERGY</div>
          <div style="font-size:12px; font-weight:800; color:#4ade80; margin-top:2px;">${saveSnap.discoveredWaypoints.length}/${CORRIDOR_WAYPOINT_CATALOG.length} Found · Fuel ${fuelPct}% · EV ${saveSnap.evBatteryPct}%</div>
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
        <button id="btn-save-now" class="hud-pill-btn active" type="button">💾 Save Checkpoint</button>
        <button id="btn-save-load" class="hud-pill-btn ai-active" type="button">↺ Load Saved</button>
        <button id="btn-save-clear" class="hud-pill-btn warn" type="button">🗑 Clear Save</button>
      </div>

      <div class="save-section-box">
        <div style="font-size:12px; font-weight:800; color:#fbbf24; margin-bottom:6px;">📍 Pin Coordinate Marker (${saveSnap.savedMarkers.length})</div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <input id="save-pin-input" class="ai-text-input" type="text" placeholder="Pin label (e.g. Shivalik Vista Pull-Off)" maxlength="60" />
          <button id="btn-add-pin" class="hud-pill-btn ai-active" type="button">Pin Here</button>
        </div>
        <div class="save-pin-list">
          ${
            saveSnap.savedMarkers.length === 0
              ? '<div style="font-size:11.5px; color:#94a3b8;">No pinned locations yet. Save a pin here or from the Elevation Profile.</div>'
              : saveSnap.savedMarkers
                  .map(
                    (pin) => `
                <div class="save-pin-row">
                  <div style="min-width:0;">
                    <strong style="color:#f8fafc;">${escapeHtml(pin.label)}</strong>
                    <span style="color:#94a3b8;"> · Km ${pin.km.toFixed(1)} · ${pin.elevationM}m</span>
                  </div>
                  <div style="display:flex; gap:5px; flex-shrink:0;">
                    <button class="hud-pill-btn active btn-pin-go" type="button" data-seg="${pin.segmentId}" data-km="${pin.km}">Go</button>
                    <button class="hud-pill-btn btn-pin-del" type="button" data-pin-id="${pin.id}">✕</button>
                  </div>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="save-section-box">
        <div style="font-size:12px; font-weight:800; color:#38bdf8; margin-bottom:6px;">📸 Road Trip Photo Journal (${saveSnap.journalEntries.length})</div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          <input id="journal-title-input" class="ai-text-input" type="text" placeholder="Entry title (e.g. Dusk over Chandigarh Sector 17)" maxlength="64" />
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <input id="journal-note-input" class="ai-text-input" type="text" placeholder="Short driving note or observation..." maxlength="160" />
            <button id="btn-add-journal" class="hud-pill-btn active" type="button">📸 Capture &amp; Save Note</button>
          </div>
        </div>
        <div class="save-journal-list">
          ${
            saveSnap.journalEntries.length === 0
              ? '<div style="font-size:11.5px; color:#94a3b8;">No journal snapshots yet. Capture a frame with coordinates and weather!</div>'
              : saveSnap.journalEntries
                  .map(
                    (entry) => `
                <div class="save-journal-item">
                  ${
                    entry.photoDataUrl
                      ? `<img class="save-journal-thumb" src="${entry.photoDataUrl}" alt="${escapeHtml(entry.title)}" referrerpolicy="no-referrer" />`
                      : `<div class="save-journal-thumb" style="display:flex;align-items:center;justify-content:center;font-size:10px;color:#64748b;">NO PHOTO</div>`
                  }
                  <div style="min-width:0;">
                    <div style="font-size:12.5px; font-weight:800; color:#f8fafc;">${escapeHtml(entry.title)}</div>
                    <div style="font-size:10.5px; color:#38bdf8;">Km ${entry.km.toFixed(1)} · ${entry.elevationM}m · ${escapeHtml(entry.weatherLabel)}</div>
                    <div style="font-size:11.5px; color:#cbd5e1; margin-top:2px;">${escapeHtml(entry.note)}</div>
                  </div>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    this.saveContentEl.querySelector('#btn-save-now')?.addEventListener('click', () => {
      const saved = this.callbacks.onSaveCheckpoint();
      if (saved) {
        this.setSavedResumeInfo(saved);
        this.showToast(`Checkpoint saved at Chunk (${saved.coords.chunkX}, ${saved.coords.chunkZ})`);
        this.renderSaveJournal();
      }
    });
    this.saveContentEl.querySelector('#btn-save-load')?.addEventListener('click', () => {
      const ok = this.callbacks.onLoadSavedCheckpoint();
      if (ok) {
        this.saveModalEl.classList.add('hidden');
      } else {
        this.showToast('No saved checkpoint found yet');
      }
    });
    this.saveContentEl.querySelector('#btn-save-clear')?.addEventListener('click', () => {
      this.callbacks.onClearSavedCheckpoint();
      this.setSavedResumeInfo(null);
      this.showToast('Cleared saved world checkpoint');
      this.renderSaveJournal();
    });
    this.saveContentEl.querySelector('#btn-add-pin')?.addEventListener('click', () => {
      const input = this.saveContentEl.querySelector('#save-pin-input') as HTMLInputElement | null;
      const label = input?.value.trim() || `Pin @ Km ${(snap?.odometerKm ?? 0).toFixed(1)}`;
      this.callbacks.onSavePinMarker(label);
      this.showToast(`Pinned: ${label}`);
      this.renderSaveJournal();
    });
    this.saveContentEl.querySelectorAll('.btn-pin-go').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLButtonElement;
        const segId = el.dataset.seg || 'spr_gurugram';
        const km = Number(el.dataset.km || '0');
        this.saveModalEl.classList.add('hidden');
        this.callbacks.onJumpToLandmark(segId, 0.25, km);
      });
    });
    this.saveContentEl.querySelectorAll('.btn-pin-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const pinId = (e.currentTarget as HTMLButtonElement).dataset.pinId || '';
        this.callbacks.onDeletePinMarker(pinId);
        this.renderSaveJournal();
      });
    });
    this.saveContentEl.querySelector('#btn-add-journal')?.addEventListener('click', () => {
      const titleEl = this.saveContentEl.querySelector('#journal-title-input') as HTMLInputElement | null;
      const noteEl = this.saveContentEl.querySelector('#journal-note-input') as HTMLInputElement | null;
      const title = titleEl?.value.trim() || `Stop @ Km ${(snap?.odometerKm ?? 0).toFixed(1)}`;
      const note = noteEl?.value.trim() || 'Recorded elevation, GPS coordinates & skyline view.';
      this.callbacks.onAddJournalEntry(title, note, true);
      this.showToast(`Saved photo journal: ${title}`);
      this.renderSaveJournal();
    });
  }

  toggleTeleportModal(): void {
    if (this.teleportModalEl.classList.contains('hidden')) {
      this.openTeleportModal();
    } else {
      this.teleportModalEl.classList.add('hidden');
    }
  }

  openTeleportModal(initialQuery = ''): void {
    this.renderTeleportModal(initialQuery);
    this.teleportModalEl.classList.remove('hidden');
    const searchInput = this.teleportContentEl.querySelector(
      '#teleport-search-input'
    ) as HTMLInputElement | null;
    searchInput?.focus();
  }

  private renderTeleportModal(filterQuery = ''): void {
    const snap = this.latestPlayerSnapshot;
    const currentSegId = snap?.segmentId ?? 'spr_gurugram';
    const currentKm = snap?.odometerKm ?? 0;
    const saveSnap = this.callbacks.onGetSaveSnapshot();
    const normFilter = filterQuery.trim().toLowerCase();

    const regionTitles: Record<TeleportRegionGroup, string> = {
      start_finish: 'Origin & Destination',
      ncr_expressway: 'NCR Expressways & Haryana Plains (Km 0–330)',
      chandigarh_grid: 'Chandigarh Modernist Grid & Zirakpur (Km 332–355)',
      shivalik_hills: 'NH-5 Shivalik Hills, Kasauli & Narkanda (Km 356–465)',
      side_corridor: 'Regional Spurs',
    };

    const regionOrder: TeleportRegionGroup[] = [
      'start_finish',
      'ncr_expressway',
      'chandigarh_grid',
      'shivalik_hills',
      'side_corridor',
    ];

    const matchesFilter = (d: TeleportDestinationSpec) => {
      if (!normFilter) return true;
      return (
        d.label.toLowerCase().includes(normFilter) ||
        d.shortLabel.toLowerCase().includes(normFilter) ||
        d.description.toLowerCase().includes(normFilter) ||
        d.aliases.some((a) => a.toLowerCase().includes(normFilter))
      );
    };

    const filteredCount = TELEPORT_DESTINATIONS.filter(matchesFilter).length;

    const groupsHtml = regionOrder
      .map((region) => {
        const items = TELEPORT_DESTINATIONS.filter(
          (d) => d.regionGroup === region && matchesFilter(d)
        );
        if (items.length === 0) return '';
        return `
          <div class="teleport-region-block">
            <div class="teleport-region-title">${regionTitles[region]}</div>
            <div class="teleport-grid">
              ${items
                .map((d) => {
                  const isCurrent =
                    d.segmentId === currentSegId &&
                    Math.abs(currentKm - d.odometerKmHint) < 12;
                  return `
                    <button class="teleport-card${isCurrent ? ' is-current' : ''}" type="button" data-tp-id="${escapeHtml(d.id)}">
                      <div class="teleport-card-top">
                        <span class="teleport-card-name">${escapeHtml(d.shortLabel)}</span>
                        <span class="teleport-card-meta">Km ${Math.round(d.odometerKmHint)} · ${d.elevationM}m</span>
                      </div>
                      <div class="teleport-card-desc">${escapeHtml(d.label)}</div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      })
      .join('');

    const pinsHtml =
      saveSnap.savedMarkers.length > 0
        ? `
        <div class="teleport-region-block">
          <div class="teleport-region-title">Saved Coordinate Pins (${saveSnap.savedMarkers.length})</div>
          <div class="teleport-grid">
            ${saveSnap.savedMarkers
              .map(
                (pin) => `
              <button class="teleport-card btn-tp-pin" type="button" data-pin-seg="${escapeHtml(pin.segmentId)}" data-pin-km="${pin.km}">
                <div class="teleport-card-top">
                  <span class="teleport-card-name">📍 ${escapeHtml(pin.label)}</span>
                  <span class="teleport-card-meta">Km ${pin.km.toFixed(1)} · ${pin.elevationM}m</span>
                </div>
                <div class="teleport-card-desc">${pin.lat.toFixed(4)}° N, ${pin.lon.toFixed(4)}° E</div>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
        : '';

    this.teleportContentEl.innerHTML = `
      <div class="teleport-quick-bar">
        <input id="teleport-search-input" class="teleport-search-input" type="text" placeholder="Search city, highway, sector, dhaba, or press Enter to jump (e.g. Sector 17, Dharampur, Kasauli)…" value="${escapeHtml(filterQuery)}" autocomplete="off" spellcheck="false" />
        <button id="btn-tp-search-go" class="hud-pill-btn ai-active" type="button">✈ Jump</button>
      </div>
      <div class="teleport-presets-row">
        <button id="btn-tp-start" class="hud-pill-btn active" type="button">🏠 Gurugram Start</button>
        <button id="btn-tp-sec17" class="hud-pill-btn" type="button">🏛 Chandigarh Sec 17</button>
        <button id="btn-tp-dharampur" class="hud-pill-btn" type="button">⛰ Dharampur NH-5</button>
        <button id="btn-tp-myst" class="hud-pill-btn active" type="button">🏔 Tata Myst</button>
        <button id="btn-tp-checkpoint" class="hud-pill-btn warn" type="button">💾 Last Checkpoint</button>
      </div>
      <div style="font-size: 11.5px; color: #94a3b8; margin-bottom: 10px;">
        Showing ${filteredCount} of ${TELEPORT_DESTINATIONS.length} corridor stops · Tip: You can also ask <strong>AI [G]</strong> (e.g. “Take me to Dharampur”) or run <strong>/tp sector 17</strong>.
      </div>
      <div id="teleport-groups-host">
        ${
          filteredCount > 0
            ? groupsHtml
            : '<div style="padding:14px; border-radius:10px; background:rgba(15,23,42,0.75); color:#cbd5e1; font-size:12.5px; margin-bottom:12px;">No exact filter match — press <strong>Jump</strong> or Enter to run smart corridor matching.</div>'
        }
        ${pinsHtml}
      </div>
    `;

    const searchInput = this.teleportContentEl.querySelector(
      '#teleport-search-input'
    ) as HTMLInputElement | null;
    const executeQueryJump = (q: string) => {
      const trimmed = q.trim();
      if (!trimmed) return;
      if (this.callbacks.onTeleportByQuery) {
        const res = this.callbacks.onTeleportByQuery(trimmed);
        this.showToast(res.message);
        if (res.ok) {
          this.teleportModalEl.classList.add('hidden');
        }
        return;
      }
      const resolved = resolveTeleportTarget(trimmed);
      if (resolved?.kind === 'destination') {
        this.teleportModalEl.classList.add('hidden');
        this.callbacks.onJumpToLandmark(
          resolved.destination.segmentId,
          resolved.destination.t,
          resolved.destination.odometerKmHint
        );
      }
    };

    searchInput?.addEventListener('input', () => {
      const val = searchInput.value;
      const cursor = searchInput.selectionStart ?? val.length;
      this.renderTeleportModal(val);
      const nextInput = this.teleportContentEl.querySelector(
        '#teleport-search-input'
      ) as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(cursor, cursor);
      }
    });
    searchInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        executeQueryJump(searchInput.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.teleportModalEl.classList.add('hidden');
      }
    });

    this.teleportContentEl
      .querySelector('#btn-tp-search-go')
      ?.addEventListener('click', () => {
        executeQueryJump(searchInput?.value ?? '');
      });
    this.teleportContentEl
      .querySelector('#btn-tp-start')
      ?.addEventListener('click', () => executeQueryJump('white_building'));
    this.teleportContentEl
      .querySelector('#btn-tp-sec17')
      ?.addEventListener('click', () => executeQueryJump('chandigarh_s17'));
    this.teleportContentEl
      .querySelector('#btn-tp-dharampur')
      ?.addEventListener('click', () => executeQueryJump('dharampur_dhaba'));
    this.teleportContentEl
      .querySelector('#btn-tp-myst')
      ?.addEventListener('click', () => executeQueryJump('tata_myst_gate'));
    this.teleportContentEl
      .querySelector('#btn-tp-checkpoint')
      ?.addEventListener('click', () => executeQueryJump('last checkpoint'));

    this.teleportContentEl
      .querySelectorAll<HTMLButtonElement>('.teleport-card[data-tp-id]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.tpId || '';
          const dest = TELEPORT_DESTINATIONS.find((d) => d.id === id);
          if (!dest) return;
          this.teleportModalEl.classList.add('hidden');
          this.callbacks.onJumpToLandmark(
            dest.segmentId,
            dest.t,
            dest.odometerKmHint
          );
        });
      });

    this.teleportContentEl
      .querySelectorAll<HTMLButtonElement>('.btn-tp-pin')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const segId = btn.dataset.pinSeg || 'spr_gurugram';
          const km = Number(btn.dataset.pinKm || '0');
          this.teleportModalEl.classList.add('hidden');
          this.callbacks.onJumpToLandmark(segId, 0.25, km);
        });
      });
  }

  openPlanningHubModal(): void {
    this.renderPlanningHubModal();
    this.planningHubModalEl.classList.remove('hidden');
  }

  refreshPlanningHubIfOpen(): void {
    if (!this.planningHubModalEl.classList.contains('hidden')) {
      this.renderPlanningHubModal();
    }
  }

  private renderPlanningHubModal(): void {
    const snap = this.latestPlayerSnapshot;
    const activeDestId = this.callbacks.onGetDestinationId?.() ?? 'kasauli_ridge';
    const activeSeason = this.callbacks.onGetSeason?.() ?? 'auto';
    const effectiveSeason = resolveEffectiveSeason(activeSeason);
    const activeTimeHours = snap?.timeOfDayHours ?? 14.5;
    const segName = snap ? this.network.getSegment(snap.segmentId).name : 'SPR Gurugram';
    const destObj =
      SELECTABLE_DESTINATIONS.find((d) => d.id === activeDestId) ??
      SELECTABLE_DESTINATIONS[0];

    const seasonOptions: ReadonlyArray<{ id: SeasonId; label: string }> = [
      { id: 'auto', label: `Auto (${effectiveSeason.replace('_', ' ')})` },
      { id: 'winter', label: 'Winter (Dec–Feb)' },
      { id: 'spring_premonsoon', label: 'Spring / Clear' },
      { id: 'monsoon', label: 'Monsoon (Jul–Sep)' },
      { id: 'post_monsoon', label: 'Post-Monsoon' },
    ];

    const timePresets: ReadonlyArray<{ label: string; hours: number }> = [
      { label: '06:30 Dawn', hours: 6.5 },
      { label: '12:00 Noon', hours: 12.0 },
      { label: '17:30 Golden', hours: 17.5 },
      { label: '21:00 Night', hours: 21.0 },
    ];

    this.planningHubContentEl.innerHTML = `
      <div class="plan-hub-summary">
        <div><strong>Corridor:</strong> ${escapeHtml(segName)}</div>
        <div><strong>Active Destination:</strong> ${escapeHtml(destObj.label)} (${destObj.targetKm} km)</div>
        <div><strong>Clock:</strong> ${escapeHtml(formatClockAmPm(activeTimeHours))}</div>
      </div>

      <div class="plan-hub-section">
        <div class="plan-hub-section-title">1. Primary Destination (NH-5 Spine &amp; Optional Spurs)</div>
        <button id="btn-quick-foothills" class="planning-quick-jump" type="button">⛰ Quick Foothills (~65 km to Kasauli)</button>
        <div class="plan-hub-dest-grid">
          ${SELECTABLE_DESTINATIONS.map((d) => {
            const isSel = d.id === activeDestId;
            return `
              <button class="teleport-card plan-dest-btn${isSel ? ' is-current' : ''}" type="button" data-dest-id="${d.id}">
                <div class="teleport-card-top">
                  <span class="teleport-card-name">${escapeHtml(d.shortName)}</span>
                  <span class="teleport-card-meta">${d.targetKm} km · ${d.elevationM}m</span>
                </div>
                <div class="teleport-card-desc">${escapeHtml(d.corridorTag)}${d.isOptionalSpur ? ' · Optional Branch' : ''}</div>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="plan-hub-row-split">
        <div class="plan-hub-section">
          <div class="plan-hub-section-title">2. Seasonal Microclimate</div>
          <div class="plan-hub-chip-row">
            ${seasonOptions
              .map(
                (s) =>
                  `<button class="hud-pill-btn plan-season-btn${activeSeason === s.id ? ' active' : ''}" type="button" data-season-id="${s.id}">${escapeHtml(s.label)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="plan-hub-section">
          <div class="plan-hub-section-title">3. Time of Day</div>
          <div class="plan-hub-chip-row">
            ${timePresets
              .map((t) => {
                const isNear = Math.abs(activeTimeHours - t.hours) < 0.75;
                return `<button class="hud-pill-btn plan-time-btn${isNear ? ' ai-active' : ''}" type="button" data-hours="${t.hours}">${t.label}</button>`;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="plan-hub-section">
        <div class="plan-hub-section-title">4. Corridor Tools &amp; View Modes</div>
        <div class="plan-hub-chip-row">
          <button id="btn-plan-stats" class="hud-pill-btn active" type="button">📊 Route Stats [Z]</button>
          <button id="btn-plan-directory" class="hud-pill-btn ai-active" type="button">📜 Route Directory [L]</button>
          <button id="btn-plan-teleport" class="hud-pill-btn active" type="button">🗺 Fast Travel [Y]</button>
          <button id="btn-plan-elevation" class="hud-pill-btn" type="button">📈 Elevation [U]</button>
          <button id="btn-plan-gmap" class="hud-pill-btn" type="button">🌍 Google Map</button>
          <button id="btn-plan-save" class="hud-pill-btn" type="button">💾 Save / Journal [J]</button>
          <button id="btn-plan-lab" class="hud-pill-btn" type="button">🧪 What-If Lab [I]</button>
          <button id="btn-plan-ai" class="hud-pill-btn" type="button">✨ AI Co-Pilot [G]</button>
          <button id="btn-plan-photo-hud" class="hud-pill-btn" type="button">📷 Photo HUD</button>
        </div>
      </div>

      <div class="plan-hub-section">
        <div class="plan-hub-section-title">5. Vehicle, Camera &amp; Audio Controls</div>
        <div class="plan-hub-chip-row">
          <button id="btn-plan-cam" class="hud-pill-btn" type="button">🎥 Switch Camera [V]</button>
          <button id="btn-plan-explore" class="hud-pill-btn" type="button">🚶 Explore On Foot [E]</button>
          <button id="btn-plan-reverse" class="hud-pill-btn" type="button">↻ Turn Around [R]</button>
          <button id="btn-plan-voice" class="hud-pill-btn" type="button">🔊 Toggle GPS Voice [X]</button>
          <button id="btn-plan-ambient" class="hud-pill-btn" type="button">🌬 Toggle Ambient [O]</button>
          <button id="btn-plan-mute" class="hud-pill-btn" type="button">🔇 Toggle Mute</button>
          <button id="btn-plan-pause" class="hud-pill-btn warn" type="button">⏸ Pause [Esc]</button>
        </div>
      </div>
    `;

    this.planningHubContentEl
      .querySelectorAll<HTMLButtonElement>('.plan-dest-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const destId = btn.dataset.destId as SelectableDestinationId;
          this.callbacks.onSelectDestination?.(destId);
          this.renderPlanningHubModal();
        });
      });

    this.planningHubContentEl
      .querySelectorAll<HTMLButtonElement>('.plan-season-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const season = btn.dataset.seasonId as SeasonId;
          this.callbacks.onSelectSeason?.(season);
          this.renderPlanningHubModal();
        });
      });

    this.planningHubContentEl
      .querySelectorAll<HTMLButtonElement>('.plan-time-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const hours = Number(btn.dataset.hours ?? '12');
          this.callbacks.onSetTimeHours?.(hours);
          this.renderPlanningHubModal();
        });
      });

    const closeHubToDriving = () => {
      this.setHudViewMode('driving');
      this.callbacks.onSetHudViewMode?.('driving');
    };

    this.planningHubContentEl
      .querySelector('#btn-quick-foothills')
      ?.addEventListener('click', () => {
        const jump = LANDMARK_JUMPS.find((j) => j.id === 'kasauli_65km_foothills');
        if (jump) {
          this.callbacks.onJumpToLandmark(jump.segmentId, jump.t, jump.odometerKmHint);
        }
        closeHubToDriving();
      });

    this.planningHubContentEl
      .querySelector('#btn-plan-stats')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openRouteStatsModal();
      });

    this.planningHubContentEl
      .querySelector('#btn-plan-directory')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openRouteDirectoryModal();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-teleport')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openTeleportModal();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-elevation')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openElevationModal(true);
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-gmap')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openGoogleMapModal();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-save')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openSaveJournalModal();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-lab')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.openExperimentLabModal();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-ai')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.setAiDrawerOpen(true);
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-photo-hud')
      ?.addEventListener('click', () => {
        this.setHudViewMode('photo');
        this.callbacks.onSetHudViewMode?.('photo');
      });

    this.planningHubContentEl
      .querySelector('#btn-plan-cam')
      ?.addEventListener('click', () => this.callbacks.onCycleCamera());
    this.planningHubContentEl
      .querySelector('#btn-plan-explore')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.callbacks.onToggleExplore();
      });
    this.planningHubContentEl
      .querySelector('#btn-plan-reverse')
      ?.addEventListener('click', () => this.callbacks.onReverseDirection());
    this.planningHubContentEl
      .querySelector('#btn-plan-voice')
      ?.addEventListener('click', () => this.callbacks.onToggleVoiceAlerts());
    this.planningHubContentEl
      .querySelector('#btn-plan-ambient')
      ?.addEventListener('click', () => this.callbacks.onToggleAmbient());
    this.planningHubContentEl
      .querySelector('#btn-plan-mute')
      ?.addEventListener('click', () => this.callbacks.onToggleMute());
    this.planningHubContentEl
      .querySelector('#btn-plan-pause')
      ?.addEventListener('click', () => {
        closeHubToDriving();
        this.callbacks.onPause();
      });
  }

  toggleRouteDirectoryModal(): void {
    if (this.routeDirModalEl.classList.contains('hidden')) {
      this.openRouteDirectoryModal();
    } else {
      this.routeDirModalEl.classList.add('hidden');
    }
  }

  openRouteDirectoryModal(): void {
    this.renderRouteDirectoryModal();
    this.routeDirModalEl.classList.remove('hidden');
    const input = this.routeDirContentEl.querySelector(
      '#route-dir-search'
    ) as HTMLInputElement | null;
    input?.focus();
  }

  private renderRouteDirectoryModal(): void {
    const entries = buildCorridorDirectory();
    const normQuery = this.routeDirSearchQuery.trim().toLowerCase();
    const currentKm = this.latestPlayerSnapshot?.odometerKm ?? 0;

    const matchesFilter = (entry: CorridorDirectoryEntry): boolean => {
      if (this.routeDirFilter === 'junctions') {
        if (
          entry.kind !== 'junction' &&
          entry.kind !== 'interchange' &&
          entry.kind !== 'highway_change'
        ) {
          return false;
        }
      } else if (this.routeDirFilter === 'towns') {
        if (entry.kind !== 'town' && entry.kind !== 'roundabout') {
          return false;
        }
      } else if (this.routeDirFilter === 'tolls') {
        if (entry.kind !== 'toll' && entry.kind !== 'landmark') {
          return false;
        }
      }
      if (!normQuery) return true;
      return (
        entry.name.toLowerCase().includes(normQuery) ||
        entry.highway.toLowerCase().includes(normQuery) ||
        entry.region.toLowerCase().includes(normQuery) ||
        entry.detail.toLowerCase().includes(normQuery)
      );
    };

    const filtered = entries.filter(matchesFilter);

    const kindBadge = (kind: CorridorDirectoryKind): { label: string; cls: string } => {
      switch (kind) {
        case 'interchange':
          return { label: 'INTERCHANGE', cls: 'kind-interchange' };
        case 'highway_change':
          return { label: 'HIGHWAY', cls: 'kind-highway' };
        case 'roundabout':
          return { label: 'CHOWK', cls: 'kind-roundabout' };
        case 'town':
          return { label: 'TOWN / SECTOR', cls: 'kind-town' };
        case 'toll':
          return { label: 'TOLL PLAZA', cls: 'kind-toll' };
        case 'junction':
          return { label: 'JUNCTION', cls: 'kind-junction' };
        default:
          return { label: 'LANDMARK', cls: 'kind-landmark' };
      }
    };

    this.routeDirContentEl.innerHTML = `
      <div class="teleport-quick-bar">
        <input id="route-dir-search" class="teleport-search-input" type="text" placeholder="Filter by junction, highway (NE-5, NH-152D, NH-5), town, chowk, or toll…" value="${escapeHtml(this.routeDirSearchQuery)}" autocomplete="off" spellcheck="false" />
      </div>
      <div class="teleport-presets-row">
        <button class="hud-pill-btn route-dir-filter-btn${this.routeDirFilter === 'all' ? ' active' : ''}" type="button" data-filter="all">All (${entries.length})</button>
        <button class="hud-pill-btn route-dir-filter-btn${this.routeDirFilter === 'junctions' ? ' active' : ''}" type="button" data-filter="junctions">Junctions &amp; Highways</button>
        <button class="hud-pill-btn route-dir-filter-btn${this.routeDirFilter === 'towns' ? ' active' : ''}" type="button" data-filter="towns">Towns &amp; Chowks</button>
        <button class="hud-pill-btn route-dir-filter-btn${this.routeDirFilter === 'tolls' ? ' active' : ''}" type="button" data-filter="tolls">Tolls &amp; Landmarks</button>
        <span style="margin-left:auto; font-size:11.5px; color:#94a3b8;">Showing ${filtered.length} stops</span>
      </div>
      <div class="route-dir-list">
        ${
          filtered.length === 0
            ? '<div style="padding:16px; color:#94a3b8; font-size:13px;">No corridor entries matched your filter.</div>'
            : filtered
                .map((entry) => {
                  const badge = kindBadge(entry.kind);
                  const isNear = Math.abs(entry.km - currentKm) < 4;
                  return `
                    <div class="route-dir-row${isNear ? ' is-near' : ''}">
                      <div class="route-dir-order">#${entry.order}</div>
                      <div class="route-dir-main">
                        <div class="route-dir-top">
                          <span class="route-dir-badge ${badge.cls}">${badge.label}</span>
                          <span class="route-dir-name">${escapeHtml(entry.name)}</span>
                          ${entry.isOptionalSpur ? '<span class="route-dir-spur-pill">Optional Spur</span>' : ''}
                        </div>
                        <div class="route-dir-meta">
                          <span>${escapeHtml(entry.highway)}</span>
                          <span>· Km ${entry.km.toFixed(1)}</span>
                          <span>· ${entry.elevationM} m ASL</span>
                          <span>· ${entry.speedLimitKmh} km/h</span>
                        </div>
                        <div class="route-dir-detail">${escapeHtml(entry.detail)}</div>
                      </div>
                      <button class="hud-pill-btn ai-active btn-route-dir-jump" type="button" data-seg="${escapeHtml(entry.segmentId)}" data-t="${entry.t}" data-km="${entry.km}">Jump</button>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    const searchInput = this.routeDirContentEl.querySelector(
      '#route-dir-search'
    ) as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      const cursor = searchInput.selectionStart ?? searchInput.value.length;
      this.routeDirSearchQuery = searchInput.value;
      this.renderRouteDirectoryModal();
      const nextInput = this.routeDirContentEl.querySelector(
        '#route-dir-search'
      ) as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(cursor, cursor);
      }
    });
    searchInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.routeDirModalEl.classList.add('hidden');
      }
    });

    this.routeDirContentEl
      .querySelectorAll<HTMLButtonElement>('.route-dir-filter-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.routeDirFilter = (btn.dataset.filter || 'all') as
            | 'all'
            | 'junctions'
            | 'towns'
            | 'tolls';
          this.renderRouteDirectoryModal();
        });
      });

    this.routeDirContentEl
      .querySelectorAll<HTMLButtonElement>('.btn-route-dir-jump')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const segId = btn.dataset.seg || 'spr_gurugram';
          const t = Number(btn.dataset.t || '0.05');
          const km = Number(btn.dataset.km || '0');
          this.routeDirModalEl.classList.add('hidden');
          this.callbacks.onJumpToLandmark(segId, t, km);
        });
      });
  }

  toggleAiDrawer(): void {
    this.setAiDrawerOpen(!this.aiOpen);
  }

  setAiDrawerOpen(open: boolean): void {
    this.aiOpen = open;
    this.aiDrawerEl.classList.toggle('hidden', !open);
    this.aiToggleBtn.classList.toggle('ai-active', open);
  }

  async triggerAiQuery(question?: string): Promise<void> {
    if (this.aiBusy) return;
    this.aiBusy = true;
    this.aiStatusEl.textContent = 'Consulting route co-pilot…';
    this.aiErrorEl.classList.add('hidden');
    this.aiTeleportBadgeEl.classList.add('hidden');
    this.aiClimateBadgeEl.classList.add('hidden');
    this.aiSendBtn.disabled = true;

    try {
      const res = await this.callbacks.onAskAiCopilot(question);
      if (res.ok) {
        this.aiStatusEl.textContent = res.teleportedTo
          ? `Teleported → ${res.teleportedTo.label}`
          : res.climateApplied
            ? `Cabin Command: ${res.climateApplied}`
            : res.nightShieldApplied !== undefined
              ? `Night Shield ${res.nightShieldApplied ? 'ON' : 'OFF'}`
              : res.provider
                ? `Briefing via ${res.provider}`
                : 'Live GPS Briefing Updated';
        if (res.teleportedTo) {
          this.aiTeleportBadgeEl.innerHTML = `<span>✈ Teleported to ${escapeHtml(
            res.teleportedTo.label
          )}</span><span class="ai-teleport-badge-meta">Km ${Math.round(res.teleportedTo.km)} · ${res.teleportedTo.elevationM}m</span>`;
          this.aiTeleportBadgeEl.classList.remove('hidden');
        }
        if (res.climateApplied || res.nightShieldApplied !== undefined) {
          const parts: string[] = [];
          if (res.climateApplied) parts.push(`❄️ ${res.climateApplied}`);
          if (res.nightShieldApplied !== undefined) {
            parts.push(`🛡️ Night Shield ${res.nightShieldApplied ? 'ON' : 'OFF'}`);
          }
          this.aiClimateBadgeEl.textContent = parts.join(' · ');
          this.aiClimateBadgeEl.classList.remove('hidden');
        }
        this.aiHeadlineEl.textContent = res.headline || 'Route Briefing';
        this.aiCommentaryEl.textContent = res.commentary || '';
        if (res.diagnostics) {
          const progress = res.diagnostics.progress.percent === null
            ? 'Progress unavailable'
            : `Trip ${Math.round(res.diagnostics.progress.percent)}%`;
          const next = res.diagnostics.progress.nextMilestonePct === null
            ? 'destination reached'
            : `${res.diagnostics.progress.nextMilestonePct}% checkpoint next`;
          const fallacies = res.diagnostics.fallacies.ratePct === null
            ? 'reasoning labels not recorded'
            : `${res.diagnostics.fallacies.taggedClaims}/${res.diagnostics.fallacies.claimsEvaluated} reasoning flags`;
          this.aiDiagnosticsEl.textContent = `${progress} · ${next} · ${res.diagnostics.clashes.count} road conflicts · ${fallacies} · risk ${Math.round(res.diagnostics.driving.riskScore)}/100`;
          this.aiDiagnosticsEl.classList.remove('hidden');
        }
        this.aiTipEl.textContent = res.routeTip
          ? `Tip: ${res.routeTip}`
          : '';
        if (question && this.aiInputEl.value === question) {
          this.aiInputEl.value = '';
        }
      } else {
        this.aiStatusEl.textContent = 'AI Co-Pilot Unavailable';
        this.aiErrorEl.textContent =
          res.error || 'Could not retrieve the route co-pilot briefing.';
        this.aiErrorEl.classList.remove('hidden');
      }
    } catch (err) {
      this.aiStatusEl.textContent = 'Connection Error';
      this.aiErrorEl.textContent =
        err instanceof Error ? err.message : 'Network error calling AI Co-Pilot.';
      this.aiErrorEl.classList.remove('hidden');
    } finally {
      this.aiBusy = false;
      this.aiSendBtn.disabled = false;
    }
  }

  private triggerCockpitPhotoCapture(customNote?: string): void {
    const snap = this.latestPlayerSnapshot;
    const segName = snap ? this.network.getSegment(snap.segmentId).name : 'Corridor Road';
    const kmStr = snap ? `${snap.odometerKm.toFixed(1)} km` : '0.0 km';
    const entry = this.callbacks.onAddJournalEntry(
      'Cockpit Road Snapshot',
      customNote || `Captured from cockpit camera on ${segName} (${kmStr}).`,
      true
    );
    this.cockpitPhotoBtn.classList.add('is-flash');
    window.setTimeout(() => this.cockpitPhotoBtn.classList.remove('is-flash'), 420);
    const totalCount = this.callbacks.onGetSaveSnapshot().journalEntries.length;
    this.showToast(
      entry
        ? `📸 Cockpit snapshot saved to Journal (${totalCount} total)`
        : '📸 Saved cockpit snapshot to Journal'
    );
    if (!this.saveModalEl.classList.contains('hidden')) {
      this.renderSaveJournal();
    }
  }

  private handleCockpitVoiceCommand(
    transcript: string,
    parsed: ParsedVoiceCommand
  ): void {
    switch (parsed.type) {
      case 'radio_station': {
        this.callbacks.onSelectRadioStation(parsed.stationId);
        this.cockpitVoiceStatusEl.textContent = `✓ ${parsed.label}`;
        this.showToast(`🎙 Voice: ${parsed.label}`);
        break;
      }
      case 'radio_next': {
        const nextStation: RadioStationId =
          this.currentRadioState.stationId === 'himachal_nature'
            ? 'highway_traffic'
            : 'himachal_nature';
        this.callbacks.onSelectRadioStation(nextStation);
        const preset = getRadioStation(nextStation);
        this.cockpitVoiceStatusEl.textContent = `✓ ${preset.frequencyMhz}`;
        this.showToast(`🎙 Voice: Tuned ${preset.title}`);
        break;
      }
      case 'radio_power': {
        if (this.currentRadioState.enabled !== parsed.enabled) {
          this.callbacks.onToggleRadio();
        }
        this.cockpitVoiceStatusEl.textContent = `✓ ${parsed.label}`;
        this.showToast(`🎙 Voice: ${parsed.label}`);
        break;
      }
      case 'hud_mode': {
        this.setHudViewMode(parsed.mode);
        this.callbacks.onSetHudViewMode?.(parsed.mode);
        this.cockpitVoiceStatusEl.textContent = `✓ ${parsed.label}`;
        this.showToast(`🎙 Voice: ${parsed.label}`);
        break;
      }
      case 'hud_toggle': {
        const nextMode = this.callbacks.onCycleHudMode?.() ?? 'driving';
        this.setHudViewMode(nextMode);
        this.cockpitVoiceStatusEl.textContent = `✓ HUD: ${getHudViewModeLabel(nextMode)}`;
        break;
      }
      case 'photo_capture': {
        this.cockpitVoiceStatusEl.textContent = '✓ Photo Saved';
        this.triggerCockpitPhotoCapture(
          `Captured via cockpit voice command ("${transcript}").`
        );
        break;
      }
      case 'defroster': {
        if (this.callbacks.onApplyClimateAction) {
          const st = this.callbacks.onApplyClimateAction({
            type: 'defroster',
            enabled: parsed.enabled,
            label: parsed.label,
          });
          this.syncCabinClimate(st);
        }
        this.cockpitVoiceStatusEl.textContent = `✓ ${parsed.label}`;
        this.showToast(`🎙 Voice: ${parsed.label}`);
        break;
      }
      case 'climate_temp': {
        if (this.callbacks.onApplyClimateAction) {
          let action: CabinClimateAction;
          if (typeof parsed.tempC === 'number') {
            action = { type: 'set_temp', targetTempC: parsed.tempC, label: parsed.label };
          } else if (parsed.mode === 'off') {
            action = { type: 'set_mode', mode: 'off', label: parsed.label };
          } else if (typeof parsed.deltaC === 'number') {
            action = { type: 'delta_temp', deltaC: parsed.deltaC, label: parsed.label };
          } else {
            action = {
              type: 'set_mode',
              mode: parsed.mode ?? 'auto',
              label: parsed.label,
            };
          }
          const st = this.callbacks.onApplyClimateAction(action);
          this.syncCabinClimate(st);
        }
        this.cockpitVoiceStatusEl.textContent = `✓ ${parsed.label}`;
        this.showToast(`🎙 Voice: ${parsed.label}`);
        break;
      }
      case 'night_shield': {
        const next =
          typeof parsed.enabled === 'boolean'
            ? (this.callbacks.onSetNightShield?.(parsed.enabled) ?? parsed.enabled)
            : (this.callbacks.onToggleNightShield?.() ?? !this.nightShieldActive);
        this.syncNightShield(next);
        this.cockpitVoiceStatusEl.textContent = `✓ Night Shield ${next ? 'ON' : 'OFF'}`;
        this.showToast(`🎙 Voice: Night Shield ${next ? 'ON' : 'OFF'}`);
        break;
      }
      case 'teleport': {
        if (this.callbacks.onTeleportByQuery) {
          const res = this.callbacks.onTeleportByQuery(parsed.query);
          this.cockpitVoiceStatusEl.textContent = res.ok
            ? `✓ ${res.label ?? 'Teleported'}`
            : `Not found: ${parsed.query.slice(0, 14)}`;
          this.showToast(`🎙 Voice: ${res.message}`);
        } else {
          this.openTeleportModal(parsed.query);
        }
        break;
      }
      case 'unknown': {
        if (hasExplicitTeleportIntent(transcript) && this.callbacks.onTeleportByQuery) {
          const res = this.callbacks.onTeleportByQuery(transcript);
          if (res.ok) {
            this.cockpitVoiceStatusEl.textContent = `✓ ${res.label ?? 'Teleported'}`;
            this.showToast(`🎙 Voice: ${res.message}`);
            break;
          }
        }
        this.cockpitVoiceStatusEl.textContent = `Heard: "${parsed.raw.slice(0, 22)}"`;
        this.showToast(
          `🎙 Heard "${parsed.raw}" — try "Defroster on", "Set AC to 20", "Night Shield", or "Take me to Kasauli"`
        );
        break;
      }
    }
  }

  private syncLiveTranslateUi(st: LiveTranslateState): void {
    this.liveTranslateStatusEl.textContent = st.status;
    const isActiveOrConnecting = st.active || st.connecting;
    this.liveTranslateToggleBtn.textContent = isActiveOrConnecting ? '⏹ Stop' : '🎙 Start';
    this.liveTranslateToggleBtn.classList.toggle('warn', isActiveOrConnecting);
    this.liveTranslateToggleBtn.classList.toggle('active', !isActiveOrConnecting);
    this.liveTranslateLangSelect.disabled = isActiveOrConnecting;
    this.liveTranslateInputEl.textContent = st.inputTranscript || '—';
    this.liveTranslateOutputEl.textContent = st.outputTranscript || '—';
    if (st.error) {
      this.liveTranslateErrorEl.textContent = st.error;
      this.liveTranslateErrorEl.classList.remove('hidden');
    } else {
      this.liveTranslateErrorEl.textContent = '';
      this.liveTranslateErrorEl.classList.add('hidden');
    }
  }

  private async triggerAiRiskCheck(): Promise<void> {
    if (!this.callbacks.onEvaluateDriveDecision) {
      this.aiDecisionResultEl.textContent = 'AI Risk Check unavailable.';
      this.aiDecisionResultEl.classList.remove('hidden');
      return;
    }
    this.aiDecisionBtn.disabled = true;
    this.aiDecisionBtn.textContent = '⚡ Checking…';
    this.aiDecisionResultEl.classList.remove('hidden');
    this.aiDecisionResultEl.innerHTML =
      '<span style="color:#94a3b8;">Evaluating climb & visibility risk via Gemini Decisions…</span>';

    try {
      const res = await this.callbacks.onEvaluateDriveDecision();
      if (!res.ok || !res.answers) {
        this.aiDecisionResultEl.innerHTML = `<span style="color:#fca5a5;">${escapeHtml(
          res.error || 'AI Risk Check unavailable.'
        )}</span>`;
        return;
      }
      const climbRaw = res.answers.is_mountain_climb;
      const riskRaw = res.answers.driving_risk_level;
      const readyRaw = res.answers.trip_completion_readiness;

      const formatClimb = (raw: unknown): string => {
        if (typeof raw === 'boolean') return raw ? 'Mountain Climb' : 'Plains / Urban';
        if (raw && typeof raw === 'object') {
          const r = raw as { noul?: unknown; confidence?: unknown; value?: unknown };
          if (typeof r.noul === 'number') {
            const label = r.noul >= 0.5 ? 'Mountain Climb' : 'Plains / Urban';
            const pct = typeof r.confidence === 'number' ? ` (${Math.round(r.confidence * 100)}%)` : '';
            return `${label}${pct}`;
          }
          if (typeof r.value === 'boolean') return r.value ? 'Mountain Climb' : 'Plains / Urban';
        }
        return typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '—';
      };

      const formatRisk = (raw: unknown): string => {
        if (raw && typeof raw === 'object') {
          const r = raw as { choice?: unknown; confidence?: unknown; value?: unknown };
          if (typeof r.choice === 'string') {
            const pct = typeof r.confidence === 'number' ? ` (${Math.round(r.confidence * 100)}%)` : '';
            return `${r.choice.toUpperCase()}${pct}`;
          }
          if (typeof r.value === 'string') return r.value.toUpperCase();
        }
        return typeof raw === 'string' || typeof raw === 'number' ? String(raw).toUpperCase() : '—';
      };

      const formatStage = (raw: unknown): string => {
        if (typeof raw === 'number') return `${Math.min(4, Math.round(raw) + 1)}/4`;
        if (raw && typeof raw === 'object') {
          const r = raw as { score?: unknown; legend?: Record<string, string>; value?: unknown };
          if (typeof r.score === 'number') {
            const idx = Math.max(0, Math.min(3, Math.round(r.score)));
            const desc = r.legend?.[String(idx)];
            return desc ? `Stage ${idx + 1}/4 (${desc})` : `Stage ${idx + 1}/4`;
          }
          if (typeof r.value === 'number') return `${r.value}/4`;
        }
        return typeof raw === 'string' ? raw : '—';
      };

      const climbText = formatClimb(climbRaw);
      const riskText = formatRisk(riskRaw);
      const readyText = formatStage(readyRaw);

      this.aiDecisionResultEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span><strong>Terrain:</strong> ${escapeHtml(climbText)}</span>
          <span><strong>Risk:</strong> <span style="color:#fbbf24;">${escapeHtml(riskText)}</span></span>
          <span><strong>Stage:</strong> ${escapeHtml(readyText)}</span>
        </div>
      `;
    } catch (err) {
      this.aiDecisionResultEl.innerHTML = `<span style="color:#fca5a5;">${escapeHtml(
        err instanceof Error ? err.message : 'Decisions request failed.'
      )}</span>`;
    } finally {
      this.aiDecisionBtn.disabled = false;
      this.aiDecisionBtn.textContent = '⚡ AI Risk Check';
    }
  }

  setDockCollapsed(collapsed: boolean): void {
    this.dockCollapsed = collapsed;
    this.dockWrapperEl.classList.toggle('collapsed', this.dockCollapsed);
    this.dockToggleBtn.textContent = this.dockCollapsed
      ? '▴ Show Controls [H]'
      : '▾ Hide Controls [H]';
  }

  toggleDock(): void {
    this.setDockCollapsed(!this.dockCollapsed);
  }

  toggleTelemetry(force?: boolean): boolean {
    const open = this.telemetryHud.toggle(force);
    this.telemetryToggleBtn?.classList.toggle('active', open);
    return open;
  }

  openGarage(tab: 'garage' | 'route' = 'garage'): void {
    if (this.telemetryHud.isOpen) this.toggleTelemetry(false);
    this.garageDrawer.openDrawer(tab);
  }

  setAutoCalibrationMode(mode: AutonomyModeLabel | null): void {
    if (!this.autoCalPillEl) return;
    if (!mode) {
      this.autoCalPillEl.classList.add('hidden');
      this.autoCalPillEl.classList.remove('is-apex');
      return;
    }
    this.autoCalPillEl.textContent = mode;
    this.autoCalPillEl.classList.remove('hidden');
    this.autoCalPillEl.classList.toggle('is-apex', mode === 'MODE: APEX FLOW');
  }

  setPhase(phase: GamePhase, player?: PlayerVehicleState): void {
    if (player) this.latestPlayerSnapshot = player;
    document.body.dataset.state = phase;
    this.titleEl.classList.toggle('hidden', phase !== 'title');
    this.playingEl.classList.toggle('hidden', phase !== 'playing');
    this.pauseEl.classList.toggle('hidden', phase !== 'paused');
    this.arrivalEl.classList.toggle('hidden', phase !== 'gameover');
    if (phase !== 'playing') {
      this.routeStatsModalEl.classList.add('hidden');
      this.tripSummaryEl.classList.add('hidden');
      this.gmapModalEl.classList.add('hidden');
      this.elevationModalEl.classList.add('hidden');
      this.labModalEl.classList.add('hidden');
      this.saveModalEl.classList.add('hidden');
      this.teleportModalEl.classList.add('hidden');
      this.planningHubModalEl.classList.add('hidden');
      this.routeDirModalEl.classList.add('hidden');
      this.showGpsExitAlert(null);
    }

    if (phase === 'paused' && player) {
      const seg = this.network.getSegment(player.segmentId);
      this.pauseStatsEl.innerHTML = `
        <div><strong>Road:</strong> ${seg.name}</div>
        <div><strong>Region:</strong> ${seg.region}</div>
        <div><strong>GPS:</strong> ${player.gps.lat.toFixed(4)}° N, ${player.gps.lon.toFixed(4)}° E (${player.gps.elevationM} m ASL)</div>
        <div><strong>Road Distance:</strong> ${player.odometerKm.toFixed(1)} km &nbsp;|&nbsp; <strong>Aerial:</strong> ${player.aerialKm.toFixed(1)} km</div>
        <div><strong>Elapsed Time:</strong> ${formatTime(player.elapsedSeconds)}</div>
      `;
    }

    if (phase === 'gameover' && player) {
      if (player.destinationReached === 'pan_custom' && this.network.customPanPlan) {
        const plan = this.network.customPanPlan;
        this.arrivalKickerEl.textContent = 'Corridor Complete';
        this.arrivalTitleEl.textContent = `${plan.end.name}, ${plan.end.state}`;
        this.arrivalDescEl.textContent =
          `Completed ${plan.start.name} → ${plan.end.name} (${plan.roadKm} km · ${plan.end.lat.toFixed(4)}° N, ${plan.end.lon.toFixed(4)}° E · ${plan.end.elevation_m} m ASL).`;
        this.exploreBtn.textContent = `Explore ${plan.end.name}`;
        this.returnDriveBtn.textContent = `↻ Drive Back to ${plan.start.name}`;
      } else if (player.destinationReached === 'white_building') {
        this.arrivalKickerEl.textContent = 'Round-Trip Complete';
        this.arrivalTitleEl.textContent = 'Tata Primanti, Gurugram';
        this.arrivalDescEl.textContent =
          'Returned safely from Tata Myst Kasauli across the North Indian highway grid to Tata Primanti, Sector 72 Gurugram (28.4065° N, 77.0319° E · 225 m ASL).';
        this.exploreBtn.textContent = 'Explore Tata Primanti';
        this.returnDriveBtn.textContent = '↻ Drive North to Kasauli';
      } else if (player.destinationReached === 'kasauli_ridge') {
        this.arrivalKickerEl.textContent = 'Summit Ridge Reached';
        this.arrivalTitleEl.textContent = 'Kasauli Mall Road & Sunset Point';
        this.arrivalDescEl.textContent =
          'Arrived atop the Shivalik pine crest at Kasauli Mall Road & Sunset Ridge (30.8992° N, 76.9648° E · 1,820 m ASL) amidst cool mountain mist.';
        this.exploreBtn.textContent = 'Explore Kasauli Ridge';
        this.returnDriveBtn.textContent = '↻ Drive Back to Gurugram';
      } else if (player.destinationReached === 'narkanda_nh5') {
        this.arrivalKickerEl.textContent = 'Highland Extension Complete';
        this.arrivalTitleEl.textContent = 'Narkanda Apple Highlands, NH-5';
        this.arrivalDescEl.textContent =
          'Completed the full 465 km mountain ascent along NH-5 past Shimla into Narkanda’s cedar & apple highlands (31.2572° N, 77.4601° E · 2,700 m ASL).';
        this.exploreBtn.textContent = 'Explore Narkanda';
        this.returnDriveBtn.textContent = '↻ Drive Back to Gurugram';
      } else {
        this.arrivalKickerEl.textContent = 'Destination Reached';
        this.arrivalTitleEl.textContent = 'Tata Myst, Kasauli';
        this.arrivalDescEl.textContent =
          'Welcome to the Tata Myst ultra-luxury cantilevered hillside villas, dry-stone cypress avenues, Valley Clubhouse deck & orchards (30.8443° N, 77.0444° E · 1,560 m ASL).';
        this.exploreBtn.textContent = 'Explore Tata Myst';
        this.returnDriveBtn.textContent = '↻ Drive Back to Gurugram';
      }

      this.arrivalStatsEl.innerHTML = `
        <div style="padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.06);">
          <div style="font-size: 11px; color: #94a3b8;">ROAD DISTANCE</div>
          <div style="font-size: 22px; font-weight: 900; color: #f8fafc;">${player.odometerKm.toFixed(1)} km</div>
        </div>
        <div style="padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.06);">
          <div style="font-size: 11px; color: #94a3b8;">AERIAL DISTANCE</div>
          <div style="font-size: 22px; font-weight: 900; color: #38bdf8;">${player.aerialKm.toFixed(1)} km</div>
        </div>
        <div style="padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.06);">
          <div style="font-size: 11px; color: #94a3b8;">DRIVE TIME</div>
          <div style="font-size: 22px; font-weight: 900; color: #fbbf24;">${formatTime(player.elapsedSeconds)}</div>
        </div>
        <div style="padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.06);">
          <div style="font-size: 11px; color: #94a3b8;">TOP SPEED</div>
          <div style="font-size: 22px; font-weight: 900; color: #4ade80;">${Math.round(player.topSpeedKmh)} km/h</div>
        </div>
      `;
    }
  }

  showToast(message: string): void {
    this.eventToastEl.textContent = message;
    this.eventToastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.eventToastEl.classList.add('hidden');
    }, 2600);
  }

  syncVoiceAlerts(enabled: boolean): void {
    this.voiceToggleBtn.classList.toggle('active', enabled);
    const span = this.voiceToggleBtn.querySelector('span');
    if (span) {
      span.textContent = enabled ? '🔊 Voice [X]' : '🔇 Voice Off [X]';
    }
  }

  syncAmbientAudio(enabled: boolean): void {
    this.ambientToggleBtn.classList.toggle('active', enabled);
    const span = this.ambientToggleBtn.querySelector('span');
    if (span) {
      span.textContent = enabled ? '🌬 Ambient [O]' : '🔇 Ambient Off [O]';
    }
  }

  syncStereoState(stereo: CarStereoState): void {
    this.stereoToggleBtn.classList.toggle('active', stereo.enabled);
    const stSpan = this.stereoToggleBtn.querySelector('span');
    if (stSpan) {
      if (!stereo.enabled) {
        stSpan.textContent = '🎵 Stereo [B]';
      } else if (stereo.sourceMode === 'mp3' && stereo.mp3Name) {
        stSpan.textContent = `🎵 ${stereo.mp3Name.slice(0, 11)} [B]`;
      } else {
        stSpan.textContent = '🎵 Stereo ON [B]';
      }
    }
    this.windowToggleBtn.classList.toggle('active', stereo.windowsDown);
    const winSpan = this.windowToggleBtn.querySelector('span');
    if (winSpan) {
      winSpan.textContent = stereo.windowsDown ? '🪟 Win: DOWN [O]' : '🪟 Win: UP [O]';
    }
    this.setBassEnergy(stereo.bassEnergy);
  }

  setBassEnergy(energy01: number): void {
    if (!this.cockpitOverlayEl) return;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(energy01) ? energy01 : 0));
    this.cockpitOverlayEl.style.setProperty('--bass-energy', clamped.toFixed(3));
  }

  showGpsExitAlert(alert: GpsExitAlert | null): void {
    if (this.gpsAlertTimer !== null) {
      window.clearTimeout(this.gpsAlertTimer);
      this.gpsAlertTimer = null;
    }
    if (!alert) {
      this.gpsExitAlertEl.classList.add('hidden');
      this.gpsExitAlertEl.classList.remove('is-imminent');
      return;
    }
    const distLabel =
      alert.distanceKm < 1
        ? `${Math.max(50, Math.round(alert.distanceKm * 1000))} m`
        : `${alert.distanceKm.toFixed(1)} km`;
    this.gpsExitBadgeEl.textContent =
      alert.stage === 'imminent' ? 'EXIT NOW' : 'GPS EXIT';
    this.gpsExitTitleEl.textContent = alert.milestone.label;
    this.gpsExitDistEl.textContent = distLabel;
    this.gpsExitSubEl.textContent = alert.milestone.voicePrompt;
    this.gpsExitAlertEl.classList.toggle('is-imminent', alert.stage === 'imminent');
    this.gpsExitAlertEl.classList.remove('hidden');

    this.gpsAlertTimer = window.setTimeout(() => {
      this.gpsExitAlertEl.classList.add('hidden');
      this.gpsExitAlertEl.classList.remove('is-imminent');
      this.gpsAlertTimer = null;
    }, 4800);
  }

  syncControls(
    trafficCount: number,
    config: VehicleConfig,
    cameraMode: CameraMode,
    muted: boolean
  ): void {
    this.spawnCarBtn.textContent = `+ Spawn Car (${trafficCount})`;
    this.limitToggleBtn.textContent = config.speedLimitEnforced
      ? 'Limit: ON'
      : 'Limit: FREE';
    this.limitToggleBtn.classList.toggle('active', config.speedLimitEnforced);
    this.limitToggleBtn.classList.toggle('warn', !config.speedLimitEnforced);
    this.limitStatusEl.textContent = config.speedLimitEnforced
      ? 'LIMIT ON'
      : 'FREE SPEED';
    this.currentWeatherMode = config.weatherMode;
    this.maxSpeedInput.value = String(config.customMaxSpeedKmh);
    this.maxSpeedLabel.textContent = `${config.customMaxSpeedKmh} km/h`;
    const weatherLabel = getDockWeatherLabel(config.weatherMode);
    const weatherBtnText =
      weatherLabel === 'Auto'
        ? 'Weather: Auto (Terrain)'
        : weatherLabel === 'Rain'
          ? 'Weather: Monsoon Rain'
          : weatherLabel === 'Fog'
            ? 'Weather: Thick Mist'
            : 'Weather: Clear';
    this.weatherCycleBtn.textContent = weatherBtnText;
    this.weatherCycleBtn.classList.toggle('active', weatherLabel === 'Auto');
    this.weatherCycleBtn.classList.toggle('ai-active', weatherLabel === 'Rain');
    this.weatherCycleBtn.classList.toggle('warn', weatherLabel === 'Fog');
    const weatherHudText =
      weatherLabel === 'Auto'
        ? '🧭 Auto'
        : weatherLabel === 'Rain'
          ? '🌧 Rain'
          : weatherLabel === 'Fog'
            ? '🌫 Fog'
            : '☀ Clear';
    const weatherHudSpan = this.weatherHudBtn.querySelector('span');
    if (weatherHudSpan) weatherHudSpan.textContent = weatherHudText;
    this.weatherHudBtn.classList.toggle('active', weatherLabel === 'Auto');
    this.weatherHudBtn.classList.toggle('ai-active', weatherLabel === 'Rain');
    this.weatherHudBtn.classList.toggle('warn', weatherLabel === 'Fog');
    this.weatherSelect.value = config.weatherMode;
    this.timeOfDaySelect.value = config.timeOfDay;
    this.hillVisSelect.value = config.hillVisibility;

    const isNight = config.timeOfDay === 'night';
    this.nightToggleBtn.classList.toggle('ai-active', isNight);
    this.nightToggleBtn.classList.toggle('active', isNight);
    const nightSpan = this.nightToggleBtn.querySelector('span');
    if (nightSpan) nightSpan.textContent = isNight ? '☀ Day [N]' : '🌙 Night [N]';

    const camLabels: Record<CameraMode, string> = {
      chase: 'Cam: Chase',
      hood: 'Cam: Hood',
      cockpit: 'Cam: Cockpit',
    };
    this.cameraBtn.textContent = camLabels[cameraMode];
    if (cameraMode !== this.lastSyncedCameraMode) {
      this.lastSyncedCameraMode = cameraMode;
      this.setDockCollapsed(cameraMode === 'cockpit');
    }
    const span = this.muteBtn.querySelector('span');
    if (span) span.textContent = muted ? 'Muted' : 'Sound';

    const autoOn = Boolean(config.autopilot);
    this.autopilotBtn.classList.toggle('active', autoOn);
    this.autopilotBtn.classList.toggle('ai-active', autoOn);
    const autoSpan = this.autopilotBtn.querySelector('span');
    if (autoSpan) autoSpan.textContent = autoOn ? '🤖 Auto ON [.]' : '🤖 Auto [.]';
    if (config.destinationId) {
      this.quickDestSelect.value = config.destinationId;
    }
  }

  setLiveWeatherInfo(tempC: number | null, conditionLabel: string | null): void {
    this.liveWeatherTempC = tempC;
    this.liveWeatherCondition = conditionLabel;
  }

  setMicroClimateState(
    microClimate: GeofencedMicroClimate | null,
    liveOverride: LiveWeatherOverride | null
  ): void {
    this.currentMicroClimate = microClimate;
    this.currentLiveWeatherOverride = liveOverride;
  }

  setCameraMode(mode: CameraMode, exploring = false): void {
    const isCockpit = mode === 'cockpit' && !exploring;
    document.body.classList.toggle('cam-cockpit', isCockpit);
    const overlay = this.root.querySelector('#cockpit-2d-overlay');
    if (overlay) {
      overlay.classList.toggle('hidden', !isCockpit);
    }
  }

  syncRadio(state: RadioPlayerState): void {
    this.currentRadioState = { ...state };
    const preset = getRadioStation(state.stationId);
    const isTraffic = state.stationId === 'highway_traffic';

    this.radioPanelEl.classList.toggle('is-off', !state.enabled);
    this.radioPanelEl.classList.toggle('is-playing', state.enabled);
    this.radioPanelEl.classList.toggle('is-traffic', isTraffic);

    this.radioFreqEl.textContent = preset.frequencyMhz;
    this.radioTitleEl.textContent = state.enabled
      ? preset.title
      : `${preset.shortName} · Standby`;
    this.radioSubEl.textContent = state.enabled
      ? preset.subtitle
      : '98.3 Himachal Nature · 104.2 Highway Traffic';

    this.radioPwrBtn.textContent = state.enabled ? 'ON [B]' : 'PWR OFF [B]';
    this.radioPwrBtn.classList.toggle('is-on', state.enabled);

    this.radioNatureBtn.classList.toggle('active', state.stationId === 'himachal_nature');
    this.radioTrafficBtn.classList.toggle('active', state.stationId === 'highway_traffic');
    this.radioVolInput.value = String(Math.round(state.volume * 100));
  }

  syncExploreMode(exploring: boolean, locationLabel?: string): void {
    this.exploreToggleBtn.classList.toggle('active', exploring);
    const span = this.exploreToggleBtn.querySelector('span');
    if (span) {
      span.textContent = exploring ? '🚗 Enter Car [E]' : '🚶 Explore [E]';
    }
    this.exploreBannerEl.classList.toggle('hidden', !exploring);
    if (exploring) {
      const place = locationLabel ? `${locationLabel} · ` : '';
      this.exploreBannerEl.textContent = `ON-FOOT EXPLORE · ${place}WASD / Arrows Walk · Drag Mouse Look · [E] Re-enter Car`;
    }
  }

  updateLiveHud(
    nowMs: number,
    player: PlayerVehicleState,
    _traffic: TrafficVehicleState[],
    force = false
  ): void {
    this.latestPlayerSnapshot = player;
    // Update circular speedometer needle & arc every frame directly from rigid-body velocity vector (||v|| * 3.6)
    const absSpeed = computeVelocityDisplaySpeedKmh(player);
    const needleDt =
      this.lastNeedleStepMs < 0
        ? 0.016
        : Math.min(0.05, Math.max(0.001, (nowMs - this.lastNeedleStepMs) / 1000));
    this.lastNeedleStepMs = nowMs;
    const accelMps2 = ((absSpeed - this.lastNeedleSpeedKmh) / 3.6) / Math.max(0.004, needleDt);
    this.lastNeedleSpeedKmh = absSpeed;
    const needleDeg = force
      ? computeSpeedometerNeedleDeg(absSpeed)
      : stepSpeedometerNeedleSpring(this.speedoSpring, absSpeed, needleDt, {
          accelMps2,
          throttle: player.engineLoad > 0.35 && accelMps2 >= -0.2,
          braking: accelMps2 < -1.2,
          engineLoad: player.engineLoad,
          timeSec: nowMs * 0.001,
        });
    if (force) {
      this.speedoSpring.angleDeg = needleDeg;
      this.speedoSpring.velocityDegPerSec = 0;
      this.lastNeedleSpeedKmh = absSpeed;
    }
    this.speedNeedleEl.style.transform = `rotate(${needleDeg.toFixed(1)}deg)`;
    const arcFrac = Math.min(1, absSpeed / SPEEDO_MAX_KMH);
    this.speedArcEl.style.strokeDashoffset = (336 * (1 - arcFrac)).toFixed(1);
    this.speedNumEl.textContent = String(absSpeed);

    const brakeThermal = computeBrakeThermalHudState(player.brakeTempC, this.prevBrakeTempC);
    this.prevBrakeTempC = player.brakeTempC;
    if (this.hudBrakePillEl) {
      this.hudBrakePillEl.dataset.tier = brakeThermal.tier;
      this.hudBrakePillEl.style.setProperty('--brake-color', brakeThermal.colorHex);
      this.hudBrakePillEl.style.setProperty('--brake-glow-rgb', brakeThermal.rotorGlowRgb);
      this.hudBrakePillEl.classList.toggle('is-critical-overheat', brakeThermal.isCriticalOverheat);
    }
    if (this.hudBrakeArcEl) {
      this.hudBrakeArcEl.style.stroke = brakeThermal.colorHex;
      this.hudBrakeArcEl.style.strokeDashoffset = String(brakeThermal.arcDashOffset);
    }
    if (this.hudBrakeDiscEl) {
      this.hudBrakeDiscEl.style.color = brakeThermal.colorHex;
    }
    if (this.hudBrakeTempValEl) {
      this.hudBrakeTempValEl.textContent = `${brakeThermal.tempC}°C`;
      this.hudBrakeTempValEl.style.color = brakeThermal.colorHex;
    }
    if (this.hudBrakeFadeBarEl) {
      this.hudBrakeFadeBarEl.style.width = `${brakeThermal.efficiencyPct}%`;
      this.hudBrakeFadeBarEl.style.backgroundColor = brakeThermal.colorHex;
    }
    if (this.hudBrakeFadeLblEl) {
      this.hudBrakeFadeLblEl.textContent = brakeThermal.fadeWarningLabel;
      this.hudBrakeFadeLblEl.style.color = brakeThermal.isCriticalOverheat
        ? '#fecaca'
        : brakeThermal.fadePct > 0
          ? '#fed7aa'
          : '#cbd5e1';
    }

    if (this.telemetryHud?.isOpen) {
      const mathState = this.callbacks.onGetMathInspectorState?.() ?? null;
      const vehicleId =
        (this.root.querySelector<HTMLSelectElement>('#select-player-vehicle')?.value as PlayerVehicleId) ?? 'suv';
      const ambientTempC =
        this.currentWeatherMode === 'live' && this.liveWeatherTempC !== null
          ? this.liveWeatherTempC
          : this.currentWeatherMode === 'auto' && this.currentMicroClimate
            ? this.currentMicroClimate.outsideTempC
            : THREE.MathUtils.clamp(24 - Math.max(0, player.gps.elevationM - 250) * 0.0055, 12, 29);
      this.telemetryHud.update({
        nowMs,
        player,
        mathState,
        ambientTempC,
        vehicleId,
        longitudinalAccelMps2: accelMps2,
      });
    }

    // Update 2D Driver Cockpit Overlay if visible
    const cockpitOverlay = this.root.querySelector('#cockpit-2d-overlay');
    if (cockpitOverlay && !cockpitOverlay.classList.contains('hidden')) {
      const dashNeedle = this.root.querySelector('#dash-speedo-needle') as SVGGElement | null;
      if (dashNeedle) {
        dashNeedle.style.transform = `rotate(${needleDeg.toFixed(1)}deg)`;
      }
      const dashArc = this.root.querySelector('#dash-speedo-arc') as SVGPathElement | null;
      if (dashArc) {
        dashArc.style.strokeDashoffset = (258 * (1 - arcFrac)).toFixed(1);
      }
      const dashSpeedNum = this.root.querySelector('#dash-speed-num');
      if (dashSpeedNum) dashSpeedNum.textContent = String(absSpeed);
      const dashGear = this.root.querySelector('#dash-gear') as HTMLElement | null;
      if (dashGear) {
        const gearState = computeCockpitGearPillState(
          player.speedKmh,
          player.gradientPct,
          player.engineLoad
        );
        const shift = evaluateGearShiftTransition(this.lastGearPillState, gearState);
        const glyphEl = dashGear.querySelector('.gear-glyph') as HTMLElement | null;
        if (!this.lastGearPillState || shift.changed) {
          this.lastGearPillState = gearState;
          if (glyphEl) {
            glyphEl.textContent = gearState.gearText;
          } else {
            dashGear.textContent = gearState.gearText;
          }
          dashGear.dataset.gear = gearState.gearText;
          dashGear.dataset.intensity = gearState.tier;
          dashGear.classList.remove(
            'intensity-park',
            'intensity-reverse',
            'intensity-city',
            'intensity-cruise',
            'intensity-spirited',
            'intensity-climb',
            'intensity-steep-climb',
            'intensity-descent'
          );
          dashGear.classList.add(gearState.cssClass);
          if (shift.changed) {
            dashGear.classList.remove('is-shifting', 'shift-up', 'shift-down', 'shift-mode');
            void dashGear.offsetWidth; // Force reflow so slide + glow keyframes replay cleanly
            dashGear.classList.add('is-shifting', `shift-${shift.direction}`);
            if (this.gearShiftTimer !== null) {
              window.clearTimeout(this.gearShiftTimer);
            }
            this.gearShiftTimer = window.setTimeout(() => {
              dashGear.classList.remove('is-shifting', 'shift-up', 'shift-down', 'shift-mode');
              this.gearShiftTimer = null;
            }, 440);
          }
        }
        dashGear.title = `${gearState.intensityLabel} · ${Math.round(absSpeed)} km/h · ${player.gradientPct >= 0 ? '+' : ''}${player.gradientPct.toFixed(1)}%`;
      }
      const dashTemp = this.root.querySelector('#dash-temp');
      if (dashTemp) {
        const tempC =
          this.currentWeatherMode === 'live' && this.liveWeatherTempC !== null
            ? Math.round(this.liveWeatherTempC)
            : this.currentWeatherMode === 'auto' && this.currentMicroClimate
              ? Math.round(this.currentMicroClimate.outsideTempC)
              : Math.round(
                  THREE.MathUtils.clamp(24 - Math.max(0, player.gps.elevationM - 250) * 0.0055, 12, 29)
                );
        dashTemp.textContent = `${tempC}°C`;
      }
      if (this.cockpitBrakePodEl) {
        this.cockpitBrakePodEl.dataset.tier = brakeThermal.tier;
        this.cockpitBrakePodEl.style.setProperty('--brake-color', brakeThermal.colorHex);
        this.cockpitBrakePodEl.style.setProperty('--brake-glow-rgb', brakeThermal.rotorGlowRgb);
        this.cockpitBrakePodEl.classList.toggle('is-critical-overheat', brakeThermal.isCriticalOverheat);
      }
      if (this.dashBrakeArcEl) {
        this.dashBrakeArcEl.style.stroke = brakeThermal.colorHex;
        this.dashBrakeArcEl.style.strokeDashoffset = String(brakeThermal.arcDashOffset);
      }
      if (this.dashBrakeDiscEl) {
        this.dashBrakeDiscEl.style.color = brakeThermal.colorHex;
      }
      if (this.dashBrakeTempEl) {
        this.dashBrakeTempEl.textContent = `${brakeThermal.tempC}°C`;
        this.dashBrakeTempEl.style.color = brakeThermal.colorHex;
      }
      if (this.dashBrakeFadeBarEl) {
        this.dashBrakeFadeBarEl.style.width = `${brakeThermal.efficiencyPct}%`;
        this.dashBrakeFadeBarEl.style.backgroundColor = brakeThermal.colorHex;
      }
      if (this.dashBrakeFadeTextEl) {
        this.dashBrakeFadeTextEl.textContent = brakeThermal.fadeWarningLabel;
        this.dashBrakeFadeTextEl.style.color = brakeThermal.isCriticalOverheat
          ? '#fecaca'
          : brakeThermal.fadePct > 0
            ? '#fed7aa'
            : '#cbd5e1';
      }
      const dashOdo = this.root.querySelector('#dash-odometer');
      if (dashOdo) dashOdo.textContent = `${player.odometerKm.toFixed(1)} km`;
      const dashElev = this.root.querySelector('#dash-elev');
      if (dashElev) {
        dashElev.textContent =
          this.currentWeatherMode === 'live' && this.liveWeatherCondition
            ? `${Math.round(player.gps.elevationM)} m · ${this.liveWeatherCondition.slice(0, 16)}`
            : `${Math.round(player.gps.elevationM)} m ASL`;
      }
      const dashRoad = this.root.querySelector('#dash-road-badge');
      if (dashRoad) {
        const segName = this.network.getSegment(player.segmentId).name;
        const m = segName.match(
          /(NH-?\s?\d+[A-Z]*|NE-?\d+|KMP|UER-?\s?II|SPR|SECTOR \d+|TATA MYST|DHARAMPUR|NAHAN R(?:OA)?D)/i
        );
        dashRoad.textContent = m ? m[1].toUpperCase() : segName.slice(0, 10).toUpperCase();
      }
      const fuelPct = computeFuelRemainingPct(player.fuelUsedLiters);
      const dashFuel = this.root.querySelector('#dash-fuel-pct');
      if (dashFuel) {
        dashFuel.textContent = `${fuelPct}%`;
      }
      const fuelNeedle = this.root.querySelector('#dash-fuel-needle') as SVGGElement | null;
      if (fuelNeedle) {
        const fuelDeg = -112 + (fuelPct / 100) * 224;
        fuelNeedle.style.transform = `rotate(${fuelDeg.toFixed(1)}deg)`;
      }
      const steerRim = this.root.querySelector('#dash-steering-rim') as HTMLElement | null;
      if (steerRim) {
        const steerDeg = THREE.MathUtils.clamp((player.steerAngle * 180) / Math.PI * 1.4, -36, 36);
        steerRim.style.transform = `translateX(-50%) rotate(${steerDeg.toFixed(1)}deg)`;
      }
    }

    // Cockpit Trip Computer refreshes strictly on a 5-second cadence (or forced state jump)
    if (shouldRefreshTripComputer(this.lastTripComputerUpdateMs, nowMs, force)) {
      this.lastTripComputerUpdateMs = nowMs;
      const autoRain =
        this.currentWeatherMode === 'auto' && Boolean(this.currentMicroClimate?.isRaining);
      const autoMist =
        this.currentWeatherMode === 'auto' &&
        this.currentMicroClimate?.biomeZone === 'kasauli_hills';
      const tc = formatCockpitTripComputer({
        odometerKm: player.odometerKm,
        elapsedSeconds: player.elapsedSeconds,
        speedKmh: player.speedKmh,
        tripDirection: player.tripDirection,
        altitudeM: player.gps.elevationM,
        weatherMode: this.currentWeatherMode,
        timeOfDayHours: player.timeOfDayHours,
        gripMultiplier:
          this.currentWeatherMode === 'auto'
            ? this.currentMicroClimate?.gripMultiplier
            : undefined,
        isRaining:
          autoRain ||
          (this.currentWeatherMode === 'live' && Boolean(this.currentLiveWeatherOverride?.isRaining)),
        isMisty:
          autoMist ||
          (this.currentWeatherMode === 'live' &&
            Boolean(this.currentLiveWeatherOverride && this.currentLiveWeatherOverride.mistBandStrength > 0.45)),
        destinationId: this.callbacks.onGetDestinationId?.(),
      });
      this.tcFuelEffEl.textContent = tc.fuelEfficiencyLabel;
      this.tcAvgSpdEl.textContent = tc.avgSpeedLabel;
      const panPlan = this.network.customPanPlan;
      if (this.network.isCustomPanRoute && panPlan) {
        const segForTc = this.network.getSegment(player.segmentId);
        const segTForTc = player.s / Math.max(1, segForTc.worldLength);
        const progress01 = this.network.getPanProgressAt(player.segmentId, segTForTc);
        const remKm =
          this.network.getPanRemainingKm(player.segmentId, segTForTc) ??
          Math.max(0, panPlan.roadKm * (1 - progress01));
        const remPct = Math.max(0, Math.min(100, Math.round((1 - progress01) * 100)));
        const activeDest = this.network.getPanDestination(player.segmentId) ?? panPlan.end;
        const destUpper = activeDest.name.toUpperCase();
        this.tcDistLabelEl.textContent = `TO ${destUpper}`;
        this.tcDistKasauliEl.textContent = `${remKm.toFixed(1)} km`;
        this.tcProgressLabelEl.textContent = `REM TO ${destUpper}`;
        this.tcProgressPctEl.textContent = `${remPct}% left`;
        this.tcProgressFillEl.style.width = `${remPct}%`;
        this.tcProgressFillEl.classList.toggle('near-dest', remPct <= 20);
        this.tcProgressBarEl.setAttribute('aria-valuenow', String(remPct));
      } else {
        this.tcDistLabelEl.textContent = `TO ${tc.destinationName.toUpperCase()}`;
        this.tcDistKasauliEl.textContent = tc.remainingDistLabel;
        this.tcProgressLabelEl.textContent = `REM TO ${tc.destinationName.toUpperCase()}`;
        this.tcProgressPctEl.textContent = tc.remainingToTataMystLabel;
        this.tcProgressFillEl.style.width = `${tc.remainingToTataMystPct}%`;
        this.tcProgressFillEl.classList.toggle('near-dest', tc.remainingToTataMystPct <= 20);
        this.tcProgressBarEl.setAttribute('aria-valuenow', String(tc.remainingToTataMystPct));
      }
      this.tcGripEl.textContent = tc.gripPctLabel;
      this.tcClockEl.textContent = `${tc.clockAmPmLabel} · 5s`;
    }

    if (!force && nowMs - this.lastHudUpdateMs < 90) return;
    this.lastHudUpdateMs = nowMs;

    const seg = this.network.getSegment(player.segmentId);
    const segT = player.s / Math.max(1, seg.worldLength);
    if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      const legNum = Math.max(
        1,
        Math.min(4, Number(player.segmentId.replace('pan_leg_', '').replace('_alt', '')) || 1)
      );
      const activeDest = this.network.getPanDestination(player.segmentId) ?? this.network.customPanPlan.end;
      const isAlt = player.segmentId === 'pan_leg_4_alt';
      this.actPillEl.textContent = `Leg ${legNum}/4${isAlt ? ' Y-Ramp' : ''} → ${activeDest.name} · ${this.network.customPanPlan.roadKm} km`;
      this.actPillEl.classList.remove('is-warp');
    } else {
      const actInfo = computeRouteActScale(player.segmentId, segT);
      this.actPillEl.textContent = actInfo.badgeText;
      this.actPillEl.classList.toggle('is-warp', actInfo.isWarp);
    }

    if (!this.isScrubbingProgress && this.routeScrubInput && this.routeScrubPctEl) {
      const uPct = this.network.isCustomPanRoute
        ? Math.round(this.network.getPanProgressAt(player.segmentId, segT) * 100)
        : Math.round(Math.min(0.99, Math.max(0, player.odometerKm / 397.5)) * 100);
      const clampedPct = Math.max(0, Math.min(99, uPct));
      this.routeScrubInput.value = String(clampedPct);
      this.routeScrubPctEl.textContent = `${clampedPct}%`;
    }

    if (!this.gmapModalEl.classList.contains('hidden')) {
      this.gmapController.updateTelemetry(player.gps, seg.name);
    }
    if (!this.elevationModalEl.classList.contains('hidden')) {
      this.elevationPanel.updateVehicle(player.gps, player.segmentId, segT);
    }
    if (!this.routeStatsModalEl.classList.contains('hidden')) {
      this.renderRouteStatsModal();
    }
    const dirLabel =
      this.network.isCustomPanRoute && this.network.customPanPlan
        ? player.tripDirection === -1
          ? `RETURN → ${this.network.customPanPlan.start.name.toUpperCase()}`
          : `CORRIDOR → ${this.network.customPanPlan.end.name.toUpperCase()}`
        : player.tripDirection === -1
          ? 'SOUTH → GURUGRAM'
          : 'NORTH → KASAULI';
    this.roadNameEl.textContent = seg.name;
    this.regionNameEl.textContent = `${seg.region} · ${dirLabel}`;
    this.gpsEl.textContent = `${player.gps.lat.toFixed(4)}° N, ${player.gps.lon.toFixed(4)}° E · ${player.gps.elevationM} m ASL`;
    this.coordsChunkEl.textContent = formatMinecraftWorldTag(
      this.callbacks.onGetCoordsSnapshot()
    );
    this.odometerEl.textContent = `${player.odometerKm.toFixed(1)} km`;
    this.aerialEl.textContent = `${player.aerialKm.toFixed(1)} km`;
    this.timerEl.textContent = formatClockAmPm(player.timeOfDayHours);
    this.limitBadgeEl.textContent = String(seg.speedLimitKmh);

    const weatherInd = formatLiveWeatherIndicator({
      weatherMode: this.currentWeatherMode,
      elevationM: player.gps.elevationM,
      biomeZone: this.currentMicroClimate?.biomeZone ?? null,
      visibilityMeters: this.currentMicroClimate?.visibilityMeters,
      outsideTempC:
        this.currentWeatherMode === 'live'
          ? (this.currentLiveWeatherOverride?.outsideTempC ?? this.liveWeatherTempC ?? undefined)
          : this.currentMicroClimate?.outsideTempC,
      isRaining:
        this.currentWeatherMode === 'live'
          ? this.currentLiveWeatherOverride?.isRaining
          : this.currentMicroClimate?.isRaining,
      mistBandStrength:
        this.currentWeatherMode === 'live'
          ? this.currentLiveWeatherOverride?.mistBandStrength
          : this.currentMicroClimate?.mistBandStrength,
      conditionLabel:
        this.currentWeatherMode === 'live'
          ? (this.liveWeatherCondition ?? this.currentLiveWeatherOverride?.conditionLabel)
          : this.currentMicroClimate?.conditionLabel,
    });
    this.weatherIndIconEl.textContent = weatherInd.icon;
    this.weatherIndTagEl.textContent = weatherInd.zoneTag;
    this.weatherIndDetailEl.textContent = weatherInd.detail;
    this.weatherIndicatorEl.classList.remove('is-sun', 'is-rain', 'is-mist', 'is-golden');
    this.weatherIndicatorEl.classList.add(weatherInd.toneClass);
    this.mistVignetteEl.style.opacity = String(weatherInd.mistOverlayOpacity);

    this.reverseDirBtn.classList.toggle('active', player.tripDirection === -1);
    const revSpan = this.reverseDirBtn.querySelector('span');
    if (revSpan) {
      revSpan.textContent =
        player.tripDirection === -1 ? '↻ North [R]' : '↻ Return [R]';
    }

    const destinations = this.callbacks.onGetUpcomingDestinations?.() ?? [];
    const bottom = formatBottomStatusBar({
      speedKmh: computeVelocityDisplaySpeedKmh(player),
      gradientPct: player.gradientPct,
      recommendedCurveSpeedKmh: player.recommendedCurveSpeedKmh,
      dewIntensity: player.dewIntensity,
      destinations,
      mode: this.hudViewMode,
      aerialKmFromStart: player.aerialKm,
      roadKmFromStart: player.odometerKm,
    });
    this.bottomBarTelemetryEl.textContent = bottom.telemetryText;
    this.bottomBarAheadEl.textContent = bottom.aheadText;
    this.hudBottomBarEl.classList.remove('tone-flat', 'tone-climb', 'tone-steep');
    this.hudBottomBarEl.classList.add(`tone-${bottom.gradeTone}`);
    const badges: string[] = [];
    if (bottom.curveAdvisoryLabel) {
      badges.push(
        `<span class="bottom-badge curve">${escapeHtml(bottom.curveAdvisoryLabel)}</span>`
      );
    }
    if (bottom.dewLabel) {
      badges.push(
        `<span class="bottom-badge dew">${escapeHtml(bottom.dewLabel)}</span>`
      );
    }
    this.bottomBarBadgesEl.innerHTML = badges.join('');
    this.bottomHudModeBtn.textContent = `HUD: ${getHudViewModeLabel(this.hudViewMode)} ▾`;

    this.updateUpcomingMiniMap(player, nowMs);
  }

  setMinimapExpanded(expanded: boolean): void {
    this.minimapExpanded = expanded;
    this.bottomLeftMiniMapEl.classList.toggle('is-expanded', expanded);
    this.minimapDrawerEl.classList.toggle('hidden', !expanded);
    this.minimapChipBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (expanded && HUD_FEATURE_FLAGS.embedGoogleTileInCornerMinimap && this.latestPlayerSnapshot) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(
        this.latestPlayerSnapshot.worldQuaternion
      );
      const headingDeg = ((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI + 360) % 360;
      const zoomProfile = computeMinimapZoomProfile(
        this.latestPlayerSnapshot.speedKmh,
        this.latestPlayerSnapshot.segmentId,
        this.nearJunctionOrRoundabout
      );
      this.bottomLeftGoogleMiniMap.update(
        this.latestPlayerSnapshot.gps,
        zoomProfile.googleZoom,
        headingDeg,
        performance.now()
      );
    }
  }

  private updateUpcomingMiniMap(player: PlayerVehicleState, nowMs: number): void {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(player.worldQuaternion);
    const complexAhead = detectComplexFeatureAhead(
      this.network,
      player.segmentId,
      player.s,
      player.tripDirection,
      MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM
    );
    const junctionFeature = findUpcomingJunctionFeature(
      this.network,
      player.segmentId,
      player.s,
      player.tripDirection,
      MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM
    );
    this.latestJunctionFallback = junctionFeature;

    if (junctionFeature) {
      this.minimapChipDistEl.textContent = `${junctionFeature.distanceM} m`;
      this.minimapChipDistEl.classList.remove('hidden');
    } else {
      this.minimapChipDistEl.textContent = '';
      this.minimapChipDistEl.classList.add('hidden');
    }

    const zoomProfile = computeMinimapZoomProfile(
      player.speedKmh,
      player.segmentId,
      complexAhead
    );
    this.upcomingMiniMapKickerEl.textContent = `${zoomProfile.zoomTag} · ${zoomProfile.lookaheadMeters} M`;

    const preview = extractUpcomingRoutePreview(this.network, {
      segmentId: player.segmentId,
      s: player.s,
      tripDirection: player.tripDirection,
      worldPosition: { x: player.worldPosition.x, z: player.worldPosition.z },
      forwardXZ: { x: fwd.x, z: fwd.z },
      lookaheadMeters: zoomProfile.lookaheadMeters,
      width: UPCOMING_MINIMAP_WIDTH,
      height: UPCOMING_MINIMAP_HEIGHT,
    });
    renderUpcomingMinimapSvg(
      this.upcomingMiniMapSvg,
      this.upcomingMiniMapLabelEl,
      this.upcomingMiniMapSubEl,
      preview,
      UPCOMING_MINIMAP_WIDTH,
      UPCOMING_MINIMAP_HEIGHT
    );

    if (HUD_FEATURE_FLAGS.embedGoogleTileInCornerMinimap && this.minimapExpanded) {
      const headingDeg = ((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI + 360) % 360;
      this.bottomLeftGoogleMiniMap.update(
        player.gps,
        zoomProfile.googleZoom,
        headingDeg,
        nowMs
      );
    }

    const camAlert = findUpcomingSpeedCamera(
      this.network,
      {
        segmentId: player.segmentId,
        s: player.s,
        tripDirection: player.tripDirection,
        steeredDirection:
          player.steerAngle < -0.14
            ? 'left'
            : player.steerAngle > 0.14
              ? 'right'
              : 'straight',
        speedKmh: player.speedKmh,
      },
      MINIMAP_JUNCTION_CONFIG.speedCameraThresholdM
    );
    this.latestSpeedCameraAlert = camAlert;
    this.setNavigationContextFlags({
      nearJunctionOrRoundabout: complexAhead,
      hasTurnAlert: this.hasTurnAlert || Boolean(junctionFeature),
      nearSpeedCamera: Boolean(camAlert),
    });
    this.renderJunctionCard();
  }

  setNavigationContextFlags(flags: {
    nearJunctionOrRoundabout: boolean;
    hasTurnAlert: boolean;
    nearSpeedCamera: boolean;
  }): void {
    this.nearJunctionOrRoundabout = flags.nearJunctionOrRoundabout;
    this.hasTurnAlert = flags.hasTurnAlert;
    this.nearSpeedCamera = flags.nearSpeedCamera;
    this.syncContextNavVisibility();
  }

  private syncContextNavVisibility(): void {
    const show = shouldShowContextNavWidgets({
      hudMode: this.hudViewMode,
      hasTurnAlert: this.hasTurnAlert,
      nearJunctionOrRoundabout: this.nearJunctionOrRoundabout,
      nearSpeedCamera: this.nearSpeedCamera,
    });
    this.bottomLeftMiniMapEl.classList.toggle('is-context-visible', show);
    this.nextTurnBannerEl.classList.toggle('is-context-visible', show);
  }

  updateNextTurnBanner(
    alert: NextTurnNotification | null,
    speedCameraAlert?: NextTurnNotification | null
  ): void {
    const maxDist = MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM;
    this.latestTurnAlert = alert && alert.distanceM <= maxDist ? alert : null;
    if (speedCameraAlert !== undefined) {
      this.latestSpeedCameraAlert =
        speedCameraAlert && speedCameraAlert.distanceM <= maxDist
          ? speedCameraAlert
          : null;
    }
    this.hasTurnAlert = Boolean(this.latestTurnAlert || this.latestJunctionFallback);
    this.nearSpeedCamera = Boolean(
      this.latestTurnAlert?.kind === 'speed_camera' || this.latestSpeedCameraAlert
    );
    this.renderJunctionCard();
    this.syncContextNavVisibility();
  }

  private renderJunctionCard(): void {
    const maxDist = MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM;
    const rawAlert =
      this.latestTurnAlert && this.latestTurnAlert.distanceM <= maxDist
        ? this.latestTurnAlert
        : null;
    const camAlert =
      rawAlert?.kind === 'speed_camera'
        ? rawAlert
        : this.latestSpeedCameraAlert && this.latestSpeedCameraAlert.distanceM <= maxDist
          ? this.latestSpeedCameraAlert
          : null;
    const alert = rawAlert?.kind === 'speed_camera' ? null : rawAlert;
    const radar = computeSpeedCameraRadarState(
      camAlert,
      this.latestPlayerSnapshot ? computeVelocityDisplaySpeedKmh(this.latestPlayerSnapshot) : 0
    );
    if (radar.active) {
      this.radarIconEl.textContent = radar.overspeeding ? '🚨' : '📷';
      this.radarHeadlineEl.textContent = radar.headline;
      this.radarSubEl.textContent = `${radar.zoneName} · ${radar.speedKmh} / ${radar.limitKmh} km/h`;
      this.radarDistEl.textContent = `${radar.distanceM} m`;
      this.speedCamRadarEl.classList.remove('hidden');
      this.speedCamRadarEl.classList.toggle('is-overspeed', radar.overspeeding);
    } else {
      this.speedCamRadarEl.classList.add('hidden');
      this.speedCamRadarEl.classList.remove('is-overspeed');
    }

    const fallback =
      !alert &&
      this.latestJunctionFallback &&
      this.latestJunctionFallback.distanceM <= maxDist
        ? this.latestJunctionFallback
        : null;

    if (!alert && !fallback) {
      this.nextTurnBannerEl.classList.add('hidden');
      this.nextTurnBannerEl.classList.remove(
        'is-imminent',
        'is-switchback',
        'is-cloverleaf',
        'is-speed-camera',
        'is-overspeed'
      );
      this.ntLanesEl.replaceChildren();
      return;
    }

    if (alert) {
      this.ntArrowEl.textContent = alert.arrowGlyph;
      this.ntTitleEl.textContent = alert.title;
      this.ntDistEl.textContent = `${alert.distanceM} m`;
      this.ntKeyEl.textContent = alert.keyHint;
      this.ntSubEl.textContent = alert.subtitle;

      this.ntLanesEl.replaceChildren();
      if (alert.lanes && alert.lanes.length > 0) {
        for (const lane of alert.lanes) {
          const cell = document.createElement('span');
          cell.className = `nt-lane-cell${lane.active ? ' is-active' : ''}`;
          cell.textContent =
            lane.arrow === 'left' ? '←' : lane.arrow === 'right' ? '→' : '↑';
          this.ntLanesEl.appendChild(cell);
        }
      }

      this.nextTurnBannerEl.classList.remove('hidden');
      this.nextTurnBannerEl.classList.toggle('is-imminent', alert.urgency === 'imminent');
      this.nextTurnBannerEl.classList.toggle('is-switchback', alert.kind === 'switchback');
      this.nextTurnBannerEl.classList.toggle('is-cloverleaf', alert.kind === 'cloverleaf');
      this.nextTurnBannerEl.classList.toggle('is-speed-camera', alert.kind === 'speed_camera');
      this.nextTurnBannerEl.classList.toggle('is-overspeed', Boolean(alert.overspeeding));
      return;
    }

    // Junction within <= 400 m (e.g. Vatika Chowk Cloverleaf 363 m ahead at spawn)
    if (fallback) {
      this.ntArrowEl.textContent = fallback.arrowGlyph;
      this.ntTitleEl.textContent = fallback.title;
      this.ntDistEl.textContent = `${fallback.distanceM} m`;
      this.ntSubEl.textContent = fallback.kindLabel;
      this.ntKeyEl.textContent = fallback.hint;
      this.ntLanesEl.replaceChildren();

      this.nextTurnBannerEl.classList.remove(
        'hidden',
        'is-switchback',
        'is-speed-camera',
        'is-overspeed'
      );
      this.nextTurnBannerEl.classList.toggle('is-imminent', fallback.distanceM <= 95);
      this.nextTurnBannerEl.classList.toggle('is-cloverleaf', fallback.isCloverleaf);
    }
  }

  setDiscoveryEvent(evt: WorldDiscoveryEvent | null): void {
    const prevId = this.activeDiscoveryEvent?.id ?? null;
    if (!HUD_FEATURE_FLAGS.showExperimentalWidgets || !evt) {
      this.activeDiscoveryEvent = null;
      this.discoveryCardEl.classList.add('hidden');
      return;
    }
    this.activeDiscoveryEvent = evt;
    this.discoveryIconEl.textContent = evt.icon;
    this.discoveryTitleEl.textContent = evt.title;
    this.discoverySubEl.textContent = evt.subtitle;
    this.discoveryCardEl.classList.remove('hidden');
    if (evt.id !== prevId) {
      this.showToast(`Discovery: ${evt.icon} ${evt.title} — ${evt.subtitle}`);
    }
  }

  setHudViewMode(mode: HudViewMode): void {
    this.hudViewMode = mode;
    document.body.classList.remove(
      'hud-mode-driving',
      'hud-mode-planning',
      'hud-mode-photo'
    );
    document.body.classList.add(`hud-mode-${mode}`);
    if (this.bottomHudModeBtn) {
      this.bottomHudModeBtn.textContent = `HUD: ${getHudViewModeLabel(mode)} ▾`;
    }
    if (mode === 'planning') {
      this.openPlanningHubModal();
    } else {
      this.planningHubModalEl.classList.add('hidden');
    }
    this.syncContextNavVisibility();
    if (this.latestPlayerSnapshot) {
      this.updateLiveHud(performance.now(), this.latestPlayerSnapshot, [], true);
    }
  }

  setTrafficCameraHudState(
    active: boolean,
    activeIndex: number,
    pose: TrafficCameraPose | null
  ): void {
    document.body.classList.toggle('traffic-cam-active', active);
    this.trafficCamToggleBtn.classList.toggle('active', active);
    this.trafficCamToggleBtn.innerHTML = active
      ? '<span>📹 Cam ON [Q]</span>'
      : '<span>📹 Cams [Q]</span>';
    this.trafficCamHudEl.classList.toggle('hidden', !active);
    if (!active || !pose) return;

    this.trafficCamBadgeEl.textContent = `● LIVE CCTV · ${pose.code}`;
    this.trafficCamTitleEl.textContent = `${pose.highwayTag} · ${pose.label}`;
    this.trafficCamTelemetryEl.textContent = `${pose.kmMark.toFixed(1)} km · ${pose.elevationM} m ASL · ${pose.nearbyVehicleCount} vehicles · ${pose.avgFlowKmh} km/h`;
    this.root.querySelectorAll('.traffic-cam-chip').forEach((btn) => {
      const idx = Number((btn as HTMLElement).dataset.camIndex ?? '-1');
      btn.classList.toggle('active', idx === activeIndex);
    });
  }

  syncNightShield(enabled: boolean): void {
    this.nightShieldActive = enabled;
    document.body.classList.toggle('night-shield-active', enabled);
    if (this.nightShieldBtn) {
      this.nightShieldBtn.classList.toggle('is-active', enabled);
      this.nightShieldBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      const span = this.nightShieldBtn.querySelector('span');
      if (span) {
        span.textContent = enabled ? '🛡️ OLED ON' : '🛡️ OLED';
      }
    }
  }

  syncCabinClimate(state: CabinClimateState): void {
    this.latestCabinClimate = { ...state };
    const dashTemp = this.root.querySelector('#dash-temp');
    if (dashTemp && state.defrosterActive) {
      dashTemp.textContent = `${Math.round(state.cabinTempC)}°C · DEF`;
    }
  }

  setTurnSignalHudState(
    mode: TurnSignalMode,
    leftLit: boolean,
    rightLit: boolean
  ): void {
    this.signalLeftBtn.classList.toggle('is-armed', mode === 'left');
    this.signalRightBtn.classList.toggle('is-armed', mode === 'right');
    this.signalHazardBtn.classList.toggle('is-armed', mode === 'hazard');
    this.signalLeftBtn.classList.toggle('lit', leftLit);
    this.signalRightBtn.classList.toggle('lit', rightLit);
    this.signalHazardBtn.classList.toggle('lit', mode === 'hazard' && (leftLit || rightLit));
    if (this.dashTurnLeftEl) {
      this.dashTurnLeftEl.classList.toggle('lit', leftLit);
    }
    if (this.dashTurnRightEl) {
      this.dashTurnRightEl.classList.toggle('lit', rightLit);
    }
  }

  dispose(): void {
    document.body.classList.remove(
      'cam-cockpit',
      'traffic-cam-active',
      'night-shield-active',
      'hud-mode-driving',
      'hud-mode-planning',
      'hud-mode-photo'
    );
    window.removeEventListener('gmp-quota-exceeded', this.onQuotaExceeded);
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    if (this.gpsAlertTimer !== null) window.clearTimeout(this.gpsAlertTimer);
    this.voiceController.dispose();
    this.liveTranslateClient.dispose();
    this.bottomLeftGoogleMiniMap.dispose();
    this.gmapController.dispose();
    this.root.remove();
  }
}

function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
