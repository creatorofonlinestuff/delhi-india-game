import * as THREE from 'three';
import * as xb from 'xrblocks';
import { COCKPIT_VISUAL_CONFIG, HUD_FEATURE_FLAGS, MINIMAP_JUNCTION_CONFIG } from '../config';
import { SoundEngine, SoundEngineTelemetry } from '../audio/soundEngine';
import { createRoadsideSession, stepNearMiss, stepPitService } from '../sim/roadsideGameplay';
import { createDriverScore, computeCameraGovernor, evaluateSpeedCameraPass } from '../sim/driverScore';
import { ResilientStore } from '../lib/resilientStorage';
import {
  getVehicleCockpitProfile,
  VEHICLE_IDS,
  type PlayerVehicleId,
} from '../sim/vehicleCatalog';
import {
  createTurnSignalState,
  setTurnSignalMode,
  stepTurnSignalState,
  toggleTurnSignalMode,
  TurnSignalMode,
} from '../audio/engineAndIndicatorLogic';
import {
  computeDetailedRouteStats,
  computeFuelRemainingPct,
  DetailedRouteStatistics,
} from '../ui/routeStatsLogic';
import {
  CameraMode,
  computeVelocityDisplaySpeedKmh,
  createInitialPlayerState,
  DriveControlsInput,
  HillVisibilityMode,
  jumpPlayerToSegment,
  LiveWeatherOverride,
  PlayerVehicleState,
  reversePlayerDirection,
  SpawnTrafficOptions,
  spawnTrafficVehicle,
  stepPlayerVehicle,
  stepTrafficVehicles,
  TimeOfDayMode,
  TrafficVehicleState,
  VehicleConfig,
  WeatherMode,
} from '../sim/vehiclePhysics';
import { AiCopilotReply, GameHud, GamePhase } from '../ui/gameHud';
import { ExpeditionCommandHud, headingDegFromDirection } from '../ui/expeditionHud';
import { ExpeditionStore } from '../lib/sync/expeditionStore';
import { createPlayerCockpit, PlayerCockpit, updatePlayerCockpit } from '../world/cockpit';
import { buildWorldEnvironment, WorldEnvironment } from '../world/environment';
import { MaterialLibrary, setupEnvironmentAndMaterials } from '../world/materials';
import { createPlayerCar, createTrafficCar, PlayerCarMesh, TrafficVehicleKind } from '../world/models';
import {
  CANONICAL_PATH_IDS,
  computeRouteCumulativeKm,
  DestinationEstimate,
  RouteNetwork,
  SELECTABLE_DESTINATIONS,
  SelectableDestinationId,
} from '../world/routeGraph';
import {
  applyGeographicRoute,
  computePanRouteSummary,
  CustomPanRoutePlan,
} from '../world/panNorthIndiaRoute';
import type { GeographicRoute } from '../world/geographicRoute';
import { resolveUnifiedPanRoute } from '../world/unifiedRouteMap';
import {
  AdaptiveFrameGovernor,
  classifyHardware,
  probeHardwareCapabilities,
} from '../graphics/adaptiveGovernor';
import {
  hasExplicitTeleportIntent,
  resolveTeleportTarget,
  TELEPORT_DESTINATIONS,
} from '../world/teleportTargets';
import { CommandResult, parseMinecraftCommand } from './commandConsole';
import {
  GeofencedMicroClimate,
  LiveShivalikWeather,
  mapLiveWeatherToVisualProfile,
  resolveGeofencedMicroClimate,
  smoothMicroClimate,
  SeasonId,
  ShivalikTopoData,
} from '../world/weatherState';
import {
  DEFAULT_START_TIME_HOURS,
  formatClockAmPm,
  parseTimeCommandValue,
  presetModeToTimeHours,
  timeHoursToPresetMode,
} from '../sim/timeOfDay';
import {
  evaluateNextTurnNotification,
  findUpcomingSpeedCamera,
  shouldPlaySpeedCameraChime,
} from '../sim/turnNotifications';
import {
  GpsEventEmitter,
  speakGpsExitAlert,
  speakTurnVoiceGuidance,
} from '../sim/gpsEventEmitter';
import {
  evaluateAdaptiveHeadlights,
  HeadlightBeamMode,
} from '../sim/headlightLogic';
import { evaluateHimalayanConditions } from '../sim/himalayanConditions';
import {
  BRO_LANDSLIDE_ZONES,
  broCyclePhase,
  planBroPassage,
  type BroConvoyVehicle,
  type BroDirection,
} from '../sim/broLandslide';
import {
  appendGhostFrame,
  buildReferenceGhostTrace,
  compareGhostTelemetry,
  createEmptyGhostTrace,
  createGhostCommitment,
  getGhostSector,
  resolveGhostSectorForSegment,
  verifyGhostTrace,
  type GhostCommitmentRecord,
  type GhostSectorId,
  type GhostTrace,
} from '../sim/ghostTrial';
import { ExpeditionDrawer, type ExpeditionSnapshot } from '../ui/expeditionDrawer';
import {
  addWalkedDistance,
  advanceDestinationTime,
  applyTimePreset,
  canExitVehicle,
  checkInToRoom,
  createFootExplorationState,
  discoverTrekWaypoint,
  enterFootMode,
  orderCafeItem,
  resolveDestinationLodge,
  returnToVehicle,
  stepFootStamina,
  type CafeItemId,
  type DestinationLodge,
  type DestinationTimePreset,
  type FootExplorationState,
  type RoomTypeId,
} from '../sim/destinationLife';
import {
  animateFootAvatar,
  createDestinationHub,
  createFootAvatar,
  positionTrekMarkersOnTerrain,
  updateDestinationHub,
  type DestinationHubHandle,
  type FootAvatarHandle,
} from '../world/destinationLifeWorld';
import { DestinationDrawer, type DestinationTab } from '../ui/destinationDrawer';
import {
  createDefaultHomeBaseState,
  deserializeHomeBaseState,
  formatHomeAddress,
  homeDistanceKm,
  serializeHomeBaseState,
  type HomeBaseState,
} from '../sim/homeBase';
import {
  buildTripPostcard,
  createTripWindowState,
  estimateReturnEtaMinutes,
  formatClock,
  rebaseTripClock,
  resolveTripContext,
  startTripClock,
  stepTripClock,
  stepTripWindow,
  type TripClockState,
  type TripContext,
  type TripWindowState,
} from '../sim/tripClock';
import { HomeBaseModal } from '../ui/homeBaseModal';
import { TripWindowHud } from '../ui/tripWindowHud';
import { UnifiedAtlas, type AtlasSnapshot } from '../ui/unifiedAtlas';
import {
  clearJourneyStorage,
  createResilientJourneyStorage,
  computeWorldChunk,
  JournalEntry,
  JourneySaveState,
  loadJourneyFromStorage,
  SavedPinMarker,
  WorldCoordinateSnapshot,
  writeJourneyToStorage,
} from '../sim/saveSystem';
import { EXPERIMENT_SCENARIOS, ExperimentId } from '../sim/experimentLab';
import { CORRIDOR_WAYPOINT_CATALOG } from '../ui/landmarkThumbnails';
import {
  AStarResult,
  BayesianPreferenceState,
  buildPersonalizedRecommendation,
  createInitialBayesianPreferences,
  EkfLocalizer,
  PersonalizedRecommendation,
  RoutePriorityPreset,
  updateBayesianPreference,
} from '../sim/mathModels';
import {
  computeWindshieldDewIntensity,
  evaluateActiveWorldEvent,
  WorldDiscoveryEvent,
} from '../sim/worldEvents';
import {
  AtmosphereMilestoneId,
  CockpitGearPillState,
  computeCockpitGearPillState,
  evaluateAtmosphereMilestone,
  getNextHudViewMode,
  HudViewMode,
} from '../ui/hudLogic';
import type { CarStereoState } from '../audio/carStereo';
import {
  buildStaticCollidersFromNetwork,
  FlyoverClearanceViolation,
  StaticBoxCollider,
  validateFlyoverClearances,
} from '../sim/collisionSystem';
import {
  createSilentAdaptationTracker,
  SilentAdaptationTracker,
  stepSilentAdaptation,
} from '../sim/silentAdaptation';
import {
  autoCalibrationModeFromAccumulator,
  createAutoCalibrationAccumulator,
  stepAutoCalibrationAccumulator,
  type AutoCalibrationAccumulator,
  type AutonomyModeLabel,
} from '../sim/autoCalibrationMode';
import { sampleBakedTerrain, sampleBakedTerrainHeightM } from '../world/terrainBake';
import {
  loadRouteJsonFromUrl,
  NormalizedRouteData,
  safeValidateRouteJson,
} from '../world/routeSchema';
import { OsmRouteDebugView, RouteDebugStats } from '../world/routeDebugView';
import {
  buildRoadFromRouteData,
  OsmFeatureFocusTarget,
  OsmRoadBuildResult,
  OsmRoadStats,
} from '../world/osmRoadBuilder';
import {
  buildOsmSignsFromRouteData,
  OsmSignBuildResult,
  OsmSignFocusTarget,
  OsmSignStats,
} from '../world/osmSignBuilder';
import {
  buildTerrainFromRouteData,
  OsmTerrainBuildResult,
  OsmTerrainStats,
} from '../world/osmTerrainBuilder';
import {
  buildPropsFromRouteData,
  OsmPropBuildResult,
  OsmPropStats,
} from '../world/osmPropBuilder';
import {
  computeOsmTrafficCameraPose,
  computeTrafficCameraPose,
  HIGHWAY_TRAFFIC_CAMERAS,
  TrafficCameraPose,
} from '../sim/trafficCameras';
import type { AtmosphereSolution } from '../world/atmosphereSolver';
import {
  applyCabinClimateAction,
  CabinClimateAction,
  CabinClimateState,
  createInitialCabinClimateState,
  stepCabinClimateState,
} from '../sim/cabinClimate';
import {
  createInitialRouteMathState,
  evaluatePlateauSaturation,
  RouteMathInspectorState,
  stepRouteMathInspector,
} from '../sim/routeMathEngine';
import { parseCockpitVoiceCommand } from '../audio/voiceCommandParser';

const _camDesiredPos = new THREE.Vector3();
const _camDesiredLook = new THREE.Vector3();
const _camOffset = new THREE.Vector3();
const _lookOffset = new THREE.Vector3();
const _curLook = new THREE.Vector3();
const _lookDirVec = new THREE.Vector3();
const _lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _footDir = new THREE.Vector3();
const _footRight = new THREE.Vector3();
const _footTmp = new THREE.Vector3();
const _footMove = new THREE.Vector3();

const HOME_BASE_STORAGE_KEY = 'indian-road-trip:home-base:v1';

function readHomeBaseStorage(): string | null {
  try {
    return globalThis.localStorage?.getItem(HOME_BASE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function persistHomeBaseStorage(state: HomeBaseState): void {
  try {
    globalThis.localStorage?.setItem(HOME_BASE_STORAGE_KEY, serializeHomeBaseState(state));
  } catch {
    // Storage can be blocked in private/embedded contexts; the session keeps the in-memory home.
  }
}

/** Vehicle controls are ignored while the traveller walks around the resort. */
const FOOT_DRIVE_INPUT: DriveControlsInput = {
  throttle: false,
  brake: true,
  steerLeft: false,
  steerRight: false,
  handbrake: true,
  trackpadSteerBias: 0,
  autopilot: false,
};

function stepCriticallyDampedScalar(
  current: number,
  target: number,
  velocity: number,
  omega0: number,
  dt: number
): { value: number; velocity: number } {
  const safeDt = Math.min(Math.max(dt, 0), 0.05);
  if (safeDt <= 0) return { value: current, velocity };
  const x = current - target;
  const exp = Math.exp(-omega0 * safeDt);
  const tmp = (velocity + omega0 * x) * safeDt;
  const nextVel = (velocity - omega0 * tmp) * exp;
  const nextVal = target + (x + tmp) * exp;
  return { value: nextVal, velocity: nextVel };
}

function stepCriticallyDampedVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  omega0: number,
  dt: number
): void {
  const sx = stepCriticallyDampedScalar(current.x, target.x, velocity.x, omega0, dt);
  const sy = stepCriticallyDampedScalar(current.y, target.y, velocity.y, omega0, dt);
  const sz = stepCriticallyDampedScalar(current.z, target.z, velocity.z, omega0, dt);
  current.set(sx.value, sy.value, sz.value);
  velocity.set(sx.velocity, sy.velocity, sz.velocity);
}

export class DriveSimulation extends xb.Script {
  private network = new RouteNetwork();
  private mats!: MaterialLibrary;
  private worldEnv!: WorldEnvironment;
  private playerCar!: PlayerCarMesh;
  private cockpit!: PlayerCockpit;
  private playerState!: PlayerVehicleState;
  private trafficStates: TrafficVehicleState[] = [];
  private trafficMeshes = new Map<number, THREE.Group>();
  private sharedMatSet = new Set<THREE.Material>();
  private nextTrafficId = 1;
  private activePanStartId = 'gurugram';
  private activePanEndId = 'kasauli';
  private activePanMinutes = 7;
  /** Pan plan resolved onto the one detailed world (null when off-corridor). */
  private activeUnifiedPlan: CustomPanRoutePlan | null = null;
  private frameGovernor: AdaptiveFrameGovernor | null = null;
  private lastGovernorApplyMs = 0;
  private lastGovernorHudMs = 0;

  private config: VehicleConfig = {
    speedLimitEnforced: true,
    customMaxSpeedKmh: 125,
    weatherMode: 'auto',
    season: 'auto',
    weatherSeed: 137,
    destinationId: 'kasauli_ridge',
    timeOfDay: timeHoursToPresetMode(DEFAULT_START_TIME_HOURS),
    hillVisibility: 'auto',
    autopilot: false,
    vehicleId: 'suv',
  };
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private sound = new SoundEngine();
  private hud!: GameHud;

  private staticColliders: StaticBoxCollider[] = [];
  private clearanceViolations: FlyoverClearanceViolation[] = [];
  private adaptationTracker: SilentAdaptationTracker = createSilentAdaptationTracker();
  private autoCalAccumulator: AutoCalibrationAccumulator = createAutoCalibrationAccumulator();
  private autoCalModeLabel: AutonomyModeLabel | null = null;
  private autoCalApplied = false;
  private lastCollisionToastMs = -10000;
  private roadsideSession = createRoadsideSession();
  private driverScore = createDriverScore();
  private cameraWarnedIds = new Set<string>();
  private gameplayStore = new ResilientStore({ namespace: 'ncr_gameplay', schemaVersion: 1 });
  private journeyStorage = createResilientJourneyStorage();
  private expeditionHud: ExpeditionCommandHud | null = null;
  private lastAnalyticsCollisionMs = -10000;
  private totalCollisionCount = 0;
  private drivingClashes: Array<{ kind: string; severity: number }> = [];

  private keysHeld = new Set<string>();
  private xrPinching = false;
  private titleOrbitAngle = 0;
  private lastClockMs = performance.now();
  private frameDeltaSamplesMs: number[] = [];
  private lastAltFactor = -1;
  private lastWeatherTimeHours = -999;
  private lastBiomeZone = '';
  private lastWeatherSyncMs = 0;
  private currentMicroClimate: GeofencedMicroClimate | null = null;
  private headlightsActive = false;
  private headlightBeamMode: HeadlightBeamMode = 'auto';
  private cameraInitialized = false;
  private camPosVel = new THREE.Vector3();
  private camLookVel = new THREE.Vector3();
  private camFovVel = 0;
  private liveWeatherData: LiveShivalikWeather | null = null;
  private liveWeatherOverride: LiveWeatherOverride | null = null;
  private isExploring = false;

  // Minecraft-style touchpad / pointer-lock look & steering state
  private cameraLookYaw = 0;
  private cameraLookPitch = 0;
  private chaseZoomScale = 1;
  private trackpadSteerBias = 0;
  private pointerDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastPointerMoveMs = 0;
  private pointerJustUnlockedMs = 0;
  private lastTurnCueKey = '';
  private lastCamCueKey = '';
  private gpsEmitter = new GpsEventEmitter();
  private voiceAlertsEnabled = true;
  private lastVoiceGuidanceMs = -10000;

  // World Save, Coordinates, Photo Journal & Experiment Lab state
  private discoveredWaypoints = new Set<string>(['gurugram_start']);
  private savedMarkers: SavedPinMarker[] = [];
  private journalEntries: JournalEntry[] = [];
  private evBatteryPct = 92;
  private activeExperimentId: ExperimentId | null = null;
  private experimentBaseline: {
    weatherMode: WeatherMode;
    season: SeasonId;
    destinationId: SelectableDestinationId;
    timeOfDay: TimeOfDayMode;
    timeOfDayHours: number;
    hillVisibility: HillVisibilityMode;
    speedLimitEnforced: boolean;
    customMaxSpeedKmh: number;
  } | null = null;
  private lastAutosaveMs = 0;

  // Math Models, World Discovery Events & Uncluttered HUD State
  private ekf = new EkfLocalizer();
  private bayesianPrefs: BayesianPreferenceState = createInitialBayesianPreferences();
  private activeDiscoveryEvent: WorldDiscoveryEvent | null = null;
  private dismissedDiscoveryIds = new Set<string>();
  private hudViewMode: HudViewMode = 'driving';
  private lastBayesianSampleMs = 0;

  // XR Spatial UI Dashboard (for WebXR mode)
  private xrDashCard?: xb.UICard;
  private xrDashText?: xb.UIText;

  // Phase 1 OSM route.json validation + 3D centreline/lane-count debug view & Phase 2-6 OSM road/terrain/sign/prop meshes
  private routeDebugView = new OsmRouteDebugView();
  private osmRoadBuild: OsmRoadBuildResult | null = null;
  private osmTerrainBuild: OsmTerrainBuildResult | null = null;
  private osmSignsBuild: OsmSignBuildResult | null = null;
  private osmPropsBuild: OsmPropBuildResult | null = null;
  private loadedOsmRoute: NormalizedRouteData | null = null;
  private routeDebugCameraOverride = false;
  private legacyWorldVisible = true;
  private debugElevationOverrideM: number | null = null;
  private lastAtmosphere: AtmosphereSolution | null = null;

  // Cabin Climate / Defroster, Night Shield OLED & Mathematical Telemetry Engine
  private cabinClimate: CabinClimateState = createInitialCabinClimateState(26);
  private routeMathState: RouteMathInspectorState = createInitialRouteMathState();
  private nightShieldEnabled = false;
  private pitStopRecoverUntilMs = 0;
  private brakeTempC = 35;
  private lastEffectiveElevM = -999;
  private lastWeatherModeForSync: WeatherMode = 'auto';

  // Live AI Highway Traffic Simulation Cameras ([Q])
  private trafficCamActive = false;
  private trafficCamIndex = 0;
  private trafficCamPose: TrafficCameraPose | null = null;
  private trafficCamInitialized = false;

  // Turn Indicator / Hazard Signal State ([ / ] / \)
  private turnSignalState = createTurnSignalState();
  private lastSignalHudSync = {
    mode: 'off' as TurnSignalMode,
    leftLit: false,
    rightLit: false,
  };
  private triggeredMilestones = new Set<AtmosphereMilestoneId>();

  // Himalayan expedition drawer: weather optics, BRO slide control, ghost trial
  private expeditionDrawer!: ExpeditionDrawer;
  private expeditionElapsedS = 0;
  private expeditionZone = BRO_LANDSLIDE_ZONES[0];
  private expeditionGhostSector: GhostSectorId = 'parwanoo_dharampur_climb';
  private ghostReferenceTrace: GhostTrace = createEmptyGhostTrace('parwanoo_dharampur_climb');
  private ghostReferenceCommitment: GhostCommitmentRecord | null = null;
  private ghostReferenceVerified = false;
  private playerGhostTrace: GhostTrace = createEmptyGhostTrace('parwanoo_dharampur_climb');
  private ghostRecordStartOdoM = 0;
  private lastGhostRecordMs = 0;
  private lastExpeditionUiMs = 0;

  // Hill-station life: on-foot exploration, resort check-in and trek discovery
  private footState: FootExplorationState = createFootExplorationState();
  private footLodge: DestinationLodge | null = null;
  private footHub: DestinationHubHandle | null = null;
  private footAvatar: FootAvatarHandle | null = null;
  private destinationDrawer: DestinationDrawer | null = null;
  private readonly footPos = new THREE.Vector3();
  private footVelY = 0;
  private footGrounded = true;
  private footJumpHeld = false;
  private footWalkPhase = 0;
  private footFirstPerson = false;
  private footElapsedS = 0;
  private lastFootDrawerUiMs = 0;

  // Home base, compressed trip clock and the 12-hour return rule
  private homeState: HomeBaseState = createDefaultHomeBaseState();
  private tripClock: TripClockState = {
    active: false,
    startWorldHours: DEFAULT_START_TIME_HOURS,
    elapsedGameHours: 0,
    context: 'stopped',
  };
  private tripWindow: TripWindowState = createTripWindowState();
  private homeBaseModal: HomeBaseModal | null = null;
  private unifiedAtlas: UnifiedAtlas | null = null;
  private tripWindowHud: TripWindowHud | null = null;
  private lastTripHudMs = 0;
  private postcardShown = false;
  private tripStats = {
    startKm: 0,
    dhabaStops: 0,
    lastDhaba: '',
    peaks: new Set<string>(),
    destinations: new Set<string>(),
  };

  constructor(private isSoftwareGl: boolean) {
    super();
  }

  init(): void {
    const renderer = xb.core.renderer as THREE.WebGLRenderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const hardwareProbe = probeHardwareCapabilities(renderer.domElement);
    this.frameGovernor = new AdaptiveFrameGovernor({
      probe: classifyHardware({
        renderer: hardwareProbe.renderer,
        vendor: hardwareProbe.vendor,
        hardwareConcurrency: hardwareProbe.hardwareConcurrency,
        deviceMemoryGb: hardwareProbe.deviceMemoryGb,
        isSoftwareGl: this.isSoftwareGl || hardwareProbe.isSoftwareGl,
      }),
      basePixelRatio: this.isSoftwareGl ? 0.75 : undefined,
    });
    const bootBudget = this.frameGovernor.budget;
    renderer.setPixelRatio(bootBudget.preferredPixelRatio);
    renderer.shadowMap.enabled = !this.isSoftwareGl && bootBudget.shadowMapSize > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = xb.core.scene;
    this.mats = setupEnvironmentAndMaterials(renderer, scene, this.isSoftwareGl);
    for (const val of Object.values(this.mats)) {
      if (val instanceof THREE.Material) this.sharedMatSet.add(val);
    }

    this.worldEnv = buildWorldEnvironment(
      scene,
      this.network,
      this.mats,
      this.isSoftwareGl,
      this.environmentQuality()
    );
    this.staticColliders = buildStaticCollidersFromNetwork(this.network);
    this.clearanceViolations = validateFlyoverClearances(this.network);
    if (this.clearanceViolations.length > 0) {
      console.warn('Flyover clearance violations detected:', this.clearanceViolations);
    }

    this.playerCar = createPlayerCar(this.mats);
    this.add(this.playerCar.group);
    this.add(this.routeDebugView.group);

    this.cockpit = createPlayerCockpit(this.mats, this.isSoftwareGl, this.config.vehicleId);
    this.playerCar.group.add(this.cockpit.group);

    const searchParams = new URLSearchParams(window.location.search);
    const camParam = searchParams.get('cam');
    if (camParam === 'cockpit' || camParam === 'hood' || camParam === 'chase') {
      this.cameraMode = camParam;
    } else {
      this.cameraMode = 'cockpit';
    }
    const vehicleParam = searchParams.get('vehicle');
    if (vehicleParam && VEHICLE_IDS.includes(vehicleParam as PlayerVehicleId)) {
      this.config.vehicleId = vehicleParam as PlayerVehicleId;
      this.playerCar.setVehicle(this.config.vehicleId);
      this.rebuildPlayerCockpit(this.config.vehicleId);
    }

    this.playerState = createInitialPlayerState(this.network);
    this.driverScore = this.gameplayStore.get('driver_score', createDriverScore());

    const weatherParam = searchParams.get('weather');
    if (
      weatherParam === 'auto' ||
      weatherParam === 'summer' ||
      weatherParam === 'monsoon' ||
      weatherParam === 'winter' ||
      weatherParam === 'golden' ||
      weatherParam === 'live'
    ) {
      this.config.weatherMode = weatherParam;
    }
    const seasonParam = searchParams.get('season');
    if (
      seasonParam === 'auto' ||
      seasonParam === 'winter' ||
      seasonParam === 'spring_premonsoon' ||
      seasonParam === 'monsoon' ||
      seasonParam === 'post_monsoon'
    ) {
      this.config.season = seasonParam;
    }
    const destParam = searchParams.get('dest');
    if (
      destParam &&
      SELECTABLE_DESTINATIONS.some((d) => d.id === destParam)
    ) {
      this.config.destinationId = destParam as SelectableDestinationId;
    }
    const timeParam = searchParams.get('time');
    if (timeParam) {
      const parsedHours = parseTimeCommandValue(timeParam);
      if (parsedHours !== null) {
        this.playerState.timeOfDayHours = parsedHours;
        this.config.timeOfDay = timeHoursToPresetMode(parsedHours);
      }
    }

    this.xrDashText = new xb.UIText({
      text: 'SPR · 0 km/h · 0.0 km',
      style: {
        fontSize: 22,
        fontWeight: 'bold',
        textAlign: 'center',
        color: '#f8fafc',
      },
    });
    this.xrDashCard = new xb.UICard({
      size: { width: 0.44, height: 0.1 },
      style: {
        padding: 8,
        backgroundColor: 'rgba(11, 17, 26, 0.88)',
        borderRadius: 12,
      },
      children: [this.xrDashText],
    });
    this.xrDashCard.position.set(0, 1.15, -0.78);
    this.xrDashCard.rotation.x = -0.35;
    this.xrDashCard.visible = false;
    this.playerCar.group.add(this.xrDashCard);

    this.hud = new GameHud(this.network, {
      onStartDrive: () => this.startDrive(),
      onSelectVehicle: (id) => {
        this.config.vehicleId = id;
        this.playerCar.setVehicle(id);
        this.rebuildPlayerCockpit(id);
        if (this.playerCar.bikeRider) {
          this.playerCar.bikeRider.visible = this.cameraMode !== 'cockpit';
        }
      },
      onResume: () => this.resumeDrive(),
      onPause: () => this.pauseDrive(),
      onRestart: () => this.restartDrive(),
      onReturnToTitle: () => this.returnToTitle(),
      onKeepExploring: () => this.keepExploringDestination(),
      onReverseDirection: () => this.reverseDirection(),
      onSpawnCar: () => this.spawnCar(),
      onClearCars: () => this.clearCars(),
      onToggleSpeedLimit: () => this.toggleSpeedLimit(),
      onMaxSpeedChange: (kmh) => {
        this.config.customMaxSpeedKmh = kmh;
        this.hud.syncControls(
          this.trafficStates.length,
          this.config,
          this.cameraMode,
          this.sound.isMuted
        );
      },
      onWeatherChange: (weather) => this.setWeatherMode(weather),
      onTimeOfDayChange: (timeOfDay) => this.setTimeOfDayMode(timeOfDay),
      onHillVisibilityChange: (mode) => this.setHillVisibilityMode(mode),
      onCycleCamera: () => this.cycleCamera(),
      onToggleExplore: () => this.toggleExploreMode(),
      onToggleMute: () => {
        const muted = this.sound.toggleMute();
        this.hud.syncControls(
          this.trafficStates.length,
          this.config,
          this.cameraMode,
          muted
        );
      },
      onToggleAmbient: () => this.toggleAmbientAudio(),
      onToggleVoiceAlerts: () => this.toggleVoiceAlerts(),
      onToggleRadio: () => {
        const st = this.sound.toggleRadio();
        this.hud.syncRadio(st);
      },
      onSelectRadioStation: (stationId) => {
        const st = this.sound.setRadioStation(stationId);
        this.hud.syncRadio(st);
      },
      onRadioVolumeChange: (vol) => {
        const st = this.sound.setRadioVolume(vol / 100);
        this.hud.syncRadio(st);
      },
      onJumpToLandmark: (segId, t, odoHint) =>
        this.jumpToLandmark(segId, t, odoHint),
      onTeleportByQuery: (query) => this.teleportByQuery(query),
      onAskAiCopilot: (question) => this.askAiCopilot(question),
      onExecuteCommand: (raw) => this.executeCommand(raw),
      onContinueSaved: () => this.continueSavedJourney(),
      onGetCoordsSnapshot: () => this.getCoordsSnapshot(),
      onGetSaveSnapshot: () => ({
        discoveredWaypoints: Array.from(this.discoveredWaypoints),
        savedMarkers: [...this.savedMarkers],
        journalEntries: [...this.journalEntries],
        evBatteryPct: this.evBatteryPct,
        activeExperimentId: this.activeExperimentId,
      }),
      onSaveCheckpoint: () => this.saveCheckpointNow(),
      onLoadSavedCheckpoint: () => this.continueSavedJourney(),
      onClearSavedCheckpoint: () => this.clearSavedCheckpoint(),
      onSavePinMarker: (label, overrideTarget) =>
        this.addSavedPinMarker(label, overrideTarget),
      onDeletePinMarker: (id) => this.deleteSavedPinMarker(id),
      onAddJournalEntry: (title, note, capturePhoto) =>
        this.addJournalEntry(title, note, capturePhoto),
      onApplyExperiment: (id) => this.applyExperimentScenario(id),
      onRevertExperiment: () => this.revertExperimentScenario(),
      onGetHudViewMode: () => this.hudViewMode,
      onSetHudViewMode: (mode) => {
        this.hudViewMode = mode;
        this.hud.setHudViewMode(mode);
      },
      onCycleHudMode: () => this.cycleHudMode(),
      onSelectDestination: (destId) => this.setDestinationId(destId),
      onSelectAndJumpDestination: (destId) => this.selectAndJumpDestination(destId),
      onToggleAutopilot: () => this.toggleAutopilot(),
      onGetDestinationId: () => this.config.destinationId ?? 'kasauli_ridge',
      onSelectSeason: (season) => this.setSeasonMode(season),
      onGetSeason: () => this.config.season ?? 'auto',
      onSetTimeHours: (hours) => this.setTimeHours(hours),
      onGetUpcomingDestinations: () => this.getUpcomingDestinations(),
      onRateDiscoveryEvent: (eventId, liked) => this.rateDiscoveryEvent(eventId, liked),
      onDismissDiscoveryEvent: (eventId) => this.dismissDiscoveryEvent(eventId),
      onExploreDiscoveryEvent: (eventId) => this.exploreDiscoveryEvent(eventId),
      onCaptureDiscoveryPhoto: (eventId) => this.captureDiscoveryPhoto(eventId),
      onSolveAStarRoute: (priority) => this.solveAStarCorridor(priority),
      onGetBayesianRecommendation: () => buildPersonalizedRecommendation(this.bayesianPrefs),
      onEvaluateDriveDecision: () => this.evaluateDriveDecision(),
      onToggleTrafficCamera: () => this.toggleTrafficCamera(),
      onSelectTrafficCamera: (idx) => this.selectTrafficCamera(idx),
      onStepTrafficCamera: (delta) => this.stepTrafficCamera(delta),
      onToggleTurnSignal: (requested) => this.toggleTurnSignal(requested),
      onToggleStereo: () => {
        const st = this.sound.toggleStereo();
        this.hud.syncStereoState(st);
        this.hud.showToast(
          st.enabled ? 'Escape Stereo ON — 808 & Tumbi Groove' : 'Escape Stereo OFF'
        );
        return st;
      },
      onLoadStereoFile: async (file) => {
        const st = await this.sound.loadStereoFile(file);
        this.hud.syncStereoState(st);
        return st;
      },
      onToggleWindowsDown: () => {
        const st = this.sound.toggleWindowsDown();
        this.hud.syncStereoState(st);
        this.hud.showToast(
          st.windowsDown
            ? 'Windows Down — Mountain Wind & Canyon Echo'
            : 'Windows Up — Sealed Cabin Bass'
        );
        return st;
      },
      onToggleNightShield: () => this.setNightShield(!this.nightShieldEnabled),
      onSetNightShield: (enabled) => this.setNightShield(enabled),
      onGetNightShield: () => this.nightShieldEnabled,
      onApplyClimateAction: (action) => this.applyClimateAction(action),
      onGetCabinClimate: () => this.cabinClimate,
      onGetMathInspectorState: () => this.routeMathState,
      onToggleRampAlign: () => {
        this.routeMathState = {
          ...this.routeMathState,
          rampAligned: !this.routeMathState.rampAligned,
        };
        this.hud.showToast(
          this.routeMathState.rampAligned
            ? 'Interchange Ramp Signal Aligned'
            : 'Ramp Signal Cleared'
        );
        return this.routeMathState;
      },
      onTriggerHornDipper: () => {
        this.sound.unlock();
        this.sound.playHorn();
        this.routeMathState = {
          ...this.routeMathState,
          hornDipperActiveUntilMs: performance.now() + 1400,
        };
        this.hud.showToast('Horn & Headlight Dipper Flashed for Blind Curve');
      },
      onTriggerPitStopRecover: () => {
        this.pitStopRecoverUntilMs = performance.now() + 12000;
        this.routeMathState = {
          ...this.routeMathState,
          cognitiveAlertnessPct: evaluatePlateauSaturation(
            this.routeMathState.cognitiveAlertnessPct,
            100,
            0.85,
            2.5
          ),
        };
        this.hud.showToast('Murthal 12s Recovery Pit Stop — Cognitive Alertness Restored');
        return this.routeMathState;
      },
      onSetPanRoute: (startId, endId, targetMinutes, autoStart, route) =>
        this.setActivePanRoute(startId, endId, targetMinutes, autoStart, route),
      onGetPanRouteInfo: () => ({
        startId: this.activePanStartId,
        endId: this.activePanEndId,
        targetMinutes: this.activePanMinutes,
        isCustom: this.network.isCustomPanRoute,
        plan: this.network.customPanPlan ?? this.activeUnifiedPlan,
      }),
      onScrubRouteProgress: (u01) => this.scrubRouteProgress(u01),
    });

    const existingSave =
      loadJourneyFromStorage(this.journeyStorage);
    if (existingSave) {
      for (const wpId of existingSave.discoveredWaypoints) {
        this.discoveredWaypoints.add(wpId);
      }
      this.savedMarkers = [...existingSave.savedMarkers];
      this.journalEntries = [...existingSave.journalEntries];
      this.hud.setSavedResumeInfo(existingSave);
    }

    this.bindInputListeners();
    this.syncWeatherEnvironment(true);
    this.syncPlayerMesh();
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    if (searchParams.get('hud') === 'photo') {
      this.hudViewMode = 'photo';
    }
    this.hud.setCameraMode(this.cameraMode);
    this.hud.setHudViewMode(this.hudViewMode);
    this.hud.syncVoiceAlerts(this.voiceAlertsEnabled);
    this.hud.syncAmbientAudio(this.sound.isAmbientEnabled);
    this.hud.syncStereoState(this.sound.getStereoState());
    this.hud.syncNightShield(this.nightShieldEnabled);
    this.hud.syncCabinClimate(this.cabinClimate);

    if (searchParams.get('legacy') === '0') {
      this.setLegacyWorldVisibility(false);
    }

    const autostart = searchParams.get('autostart') === '1';
    if (autostart) {
      this.startDrive(false);
      this.updateFollowCamera(0.016);
      this.hud.updateLiveHud(performance.now(), this.playerState, this.trafficStates);
      if (!xb.core.renderer?.xr?.isPresenting) {
        renderer.render(scene, xb.core.camera);
      }
    } else {
      this.hud.setPhase('title', this.playerState);
      this.positionTitleCamera(0);
      if (!xb.core.renderer?.xr?.isPresenting) {
        renderer.render(scene, xb.core.camera);
      }
    }

    if (!this.isSoftwareGl) {
      try {
        renderer.compile(scene, xb.core.camera);
      } catch {
        // Safe fallback if shader compile encounters optional extensions
      }
    }

    if (typeof window !== 'undefined') {
      const win = window as Window & {
        __SIM_DEBUG__?: {
          getState: () => Record<string, unknown>;
          teleport: (query: string) => ReturnType<DriveSimulation['teleportByQuery']>;
          jumpToSegment: (segId: string, t: number, speedKmh?: number) => void;
          setSpeedKmh: (kmh: number) => void;
          setTimeOfDay: (hours: number) => void;
          setSeason: (season: SeasonId) => void;
          setHudMode: (mode: HudViewMode) => void;
          setDestination: (destId: SelectableDestinationId) => void;
          setAutopilot: (enabled: boolean) => boolean;
          getVelocityDisplaySpeedKmh: () => number;
          validateClearances: () => FlyoverClearanceViolation[];
          loadOsmRouteJson: (
            raw: unknown,
            opts?: {
              visible?: boolean;
              focusCamera?: boolean;
              debugVisible?: boolean;
              hideLegacyWorld?: boolean;
            }
          ) => {
            ok: boolean;
            error?: string;
            stats: RouteDebugStats;
            osmRoadStats: OsmRoadStats | null;
            osmTerrainStats: OsmTerrainStats | null;
            osmSignStats: OsmSignStats | null;
            osmPropStats: OsmPropStats | null;
          };
          setRouteDebugVisible: (
            visible: boolean,
            focusCamera?: boolean
          ) => RouteDebugStats;
          clearRouteDebugCamera: () => void;
          getRouteDebugStats: () => RouteDebugStats;
          getOsmRoadStats: () => OsmRoadStats | null;
          getOsmTerrainStats: () => OsmTerrainStats | null;
          getOsmSignStats: () => OsmSignStats | null;
          getOsmPropStats: () => OsmPropStats | null;
          toggleTrafficCamera: () => boolean;
          selectTrafficCamera: (index: number) => TrafficCameraPose | null;
          getTrafficCameraState: () => {
            active: boolean;
            index: number;
            pose: TrafficCameraPose | null;
          };
          focusCameraOnOsmFeature: (
            target: OsmFeatureFocusTarget
          ) => { ok: boolean; label?: string };
          focusCameraOnOsmSign: (
            target: OsmSignFocusTarget
          ) => { ok: boolean; label?: string; signId?: string };
          setLegacyWorldVisible: (visible: boolean) => void;
          setWeather: (weather: WeatherMode) => void;
          setElevationOverrideM: (elevM: number | null) => void;
          getAtmosphereState: () => AtmosphereSolution | null;
          getRenderStats: () => {
            isSoftwareGl: boolean;
            calls: number;
            triangles: number;
            geometries: number;
            textures: number;
            avgFrameMs: number;
            fps: number;
          };
          getRouteStats: () => DetailedRouteStatistics;
          getAudioTelemetry: () => SoundEngineTelemetry;
          setTurnSignal: (mode: TurnSignalMode) => TurnSignalMode;
          getStereoState: () => CarStereoState;
          setStereoEnabled: (enabled: boolean) => CarStereoState;
          setWindowsDown: (windowsDown: boolean) => CarStereoState;
          getGearPillState: () => CockpitGearPillState;
          getCameraFov: () => number;
          setCameraMode: (mode: CameraMode) => void;
          setNightShield: (enabled: boolean) => boolean;
          getNightShield: () => boolean;
          getCabinClimate: () => CabinClimateState;
          runVoiceCommand: (phrase: string) => {
            parsedType: string;
            cabinClimate: CabinClimateState;
            nightShieldEnabled: boolean;
          };
          getMathInspectorState: () => RouteMathInspectorState;
          setRampAligned: (aligned: boolean) => RouteMathInspectorState;
          triggerPitStopRecover: () => RouteMathInspectorState;
          stepPhysicsFrames: (
            frames: number,
            controls: Partial<DriveControlsInput>,
            maintainMinKmh?: number
          ) => { brakeTempC: number; speedKmh: number };
          setPanRoute: (
            startId: string,
            endId: string,
            targetMinutes?: number,
            autoStart?: boolean
          ) => CustomPanRoutePlan;
          scrubProgress: (u01: number) => void;
          getPanRouteInfo: () => {
            startId: string;
            endId: string;
            targetMinutes: number;
            isCustom: boolean;
            plan: CustomPanRoutePlan | null;
          };
        };
      };
      win.__SIM_DEBUG__ = {
        getState: () => ({
          phase: this.phase,
          segmentId: this.playerState.segmentId,
          s: this.playerState.s,
          odometerKm: this.playerState.odometerKm,
          speedKmh: this.playerState.speedKmh,
          velocityDisplaySpeedKmh: computeVelocityDisplaySpeedKmh(this.playerState),
          autopilot: Boolean(this.config.autopilot),
          elevationM: this.playerState.gps.elevationM,
          timeOfDayHours: this.playerState.timeOfDayHours,
          season: this.config.season ?? 'auto',
          destinationId: this.config.destinationId ?? 'kasauli_ridge',
          hudMode: this.hudViewMode,
          cameraMode: this.cameraMode,
          colliderCount: this.staticColliders.length,
          microClimate: this.currentMicroClimate,
          isCustomPanRoute: this.network.isCustomPanRoute,
          panStartId: this.activePanStartId,
          panEndId: this.activePanEndId,
        }),
        teleport: (query: string) => this.teleportByQuery(query),
        jumpToSegment: (segId: string, t: number, speedKmh?: number) => {
          if (!this.network.segments.has(segId)) return;
          this.jumpToLandmark(segId, t, this.computeOdometerHint(segId, t));
          if (typeof speedKmh === 'number') {
            this.config.speedLimitEnforced = false;
            this.playerState.speedKmh = speedKmh;
            const yaw = this.getPlayerYawRad();
            const ms = speedKmh / 3.6;
            this.playerState.velocityVec.set(-Math.sin(yaw) * ms, 0, -Math.cos(yaw) * ms);
            this.syncTurnNotification(false);
            this.hud.updateLiveHud(performance.now(), this.playerState, this.trafficStates, true);
          }
        },
        setSpeedKmh: (kmh: number) => {
          this.config.speedLimitEnforced = false;
          this.playerState.speedKmh = kmh;
          const yaw = this.getPlayerYawRad();
          const ms = kmh / 3.6;
          this.playerState.velocityVec.set(-Math.sin(yaw) * ms, 0, -Math.cos(yaw) * ms);
          this.syncTurnNotification(false);
          this.hud.updateLiveHud(performance.now(), this.playerState, this.trafficStates, true);
        },
        setTimeOfDay: (hours: number) => this.setTimeHours(hours),
        setSeason: (season: SeasonId) => this.setSeasonMode(season),
        setHudMode: (mode: HudViewMode) => {
          this.hudViewMode = mode;
          this.hud.setHudViewMode(mode);
        },
        setDestination: (destId: SelectableDestinationId) => this.setDestinationId(destId),
        setAutopilot: (enabled: boolean) => {
          this.config.autopilot = enabled;
          this.playerState.autopilot = enabled;
          this.hud.syncControls(
            this.trafficStates.length,
            this.config,
            this.cameraMode,
            this.sound.isMuted
          );
          return enabled;
        },
        getVelocityDisplaySpeedKmh: () => computeVelocityDisplaySpeedKmh(this.playerState),
        validateClearances: () => [...this.clearanceViolations],
        loadOsmRouteJson: (
          raw: unknown,
          opts?: {
            visible?: boolean;
            focusCamera?: boolean;
            debugVisible?: boolean;
            hideLegacyWorld?: boolean;
          }
        ) => {
          const parsed = safeValidateRouteJson(raw);
          if (!parsed.ok) {
            return {
              ok: false,
              error: parsed.error,
              stats: this.routeDebugView.getStats(),
              osmRoadStats: this.osmRoadBuild?.stats ?? null,
              osmTerrainStats: this.osmTerrainBuild?.stats ?? null,
              osmSignStats: this.osmSignsBuild?.stats ?? null,
              osmPropStats: this.osmPropsBuild?.stats ?? null,
            };
          }
          this.applyLoadedOsmRoute(parsed.data, {
            debugVisible: opts?.debugVisible ?? false,
            roadVisible: opts?.visible ?? true,
            focusCamera: opts?.focusCamera ?? false,
            hideLegacyWorld: opts?.hideLegacyWorld ?? true,
          });
          return {
            ok: true,
            stats: this.routeDebugView.getStats(),
            osmRoadStats: this.osmRoadBuild?.stats ?? null,
            osmTerrainStats: this.osmTerrainBuild?.stats ?? null,
            osmSignStats: this.osmSignsBuild?.stats ?? null,
            osmPropStats: this.osmPropsBuild?.stats ?? null,
          };
        },
        setRouteDebugVisible: (visible: boolean, focusCamera?: boolean) => {
          this.routeDebugView.setVisible(visible);
          if (!visible) {
            this.routeDebugCameraOverride = false;
          } else if (focusCamera) {
            this.focusCameraOnRouteDebug();
          }
          this.renderImmediateFrame();
          return this.routeDebugView.getStats();
        },
        clearRouteDebugCamera: () => {
          this.routeDebugCameraOverride = false;
          this.cameraInitialized = false;
          this.updateFollowCamera(0.016);
          this.renderImmediateFrame();
        },
        getRouteDebugStats: () => this.routeDebugView.getStats(),
        getOsmRoadStats: () => this.osmRoadBuild?.stats ?? null,
        getOsmTerrainStats: () => this.osmTerrainBuild?.stats ?? null,
        getOsmSignStats: () => this.osmSignsBuild?.stats ?? null,
        getOsmPropStats: () => this.osmPropsBuild?.stats ?? null,
        toggleTrafficCamera: () => {
          this.toggleTrafficCamera();
          return this.trafficCamActive;
        },
        selectTrafficCamera: (index: number) => {
          if (!this.trafficCamActive) {
            this.trafficCamActive = true;
          }
          this.selectTrafficCamera(index);
          return this.trafficCamPose;
        },
        getTrafficCameraState: () => ({
          active: this.trafficCamActive,
          index: this.trafficCamIndex,
          pose: this.trafficCamPose,
        }),
        focusCameraOnOsmFeature: (target: OsmFeatureFocusTarget) => {
          const pose = this.osmRoadBuild?.getCameraPose(target) ?? null;
          if (!pose || xb.core.renderer?.xr?.isPresenting) {
            return { ok: false };
          }
          this.routeDebugCameraOverride = true;
          const cam = xb.core.camera;
          cam.position.copy(pose.position);
          cam.lookAt(pose.lookAt);
          cam.updateMatrixWorld();
          this.renderImmediateFrame();
          return { ok: true, label: pose.label };
        },
        focusCameraOnOsmSign: (target: OsmSignFocusTarget) => {
          const pose = this.osmSignsBuild?.getCameraPose(target) ?? null;
          if (!pose || xb.core.renderer?.xr?.isPresenting) {
            return { ok: false };
          }
          this.routeDebugCameraOverride = true;
          const cam = xb.core.camera;
          cam.position.copy(pose.position);
          cam.lookAt(pose.lookAt);
          cam.updateMatrixWorld();
          this.renderImmediateFrame();
          return { ok: true, label: pose.label, signId: pose.signId };
        },
        setLegacyWorldVisible: (visible: boolean) => {
          this.setLegacyWorldVisibility(visible);
          this.renderImmediateFrame();
        },
        setWeather: (weather: WeatherMode) => this.setWeatherMode(weather),
        setElevationOverrideM: (elevM: number | null) => {
          this.debugElevationOverrideM =
            elevM === null || !Number.isFinite(elevM) ? null : elevM;
          this.syncWeatherEnvironment(true);
          this.renderImmediateFrame();
        },
        getAtmosphereState: () => this.lastAtmosphere,
        getRenderStats: () => {
          const r = xb.core.renderer as THREE.WebGLRenderer | undefined;
          const samples = this.frameDeltaSamplesMs;
          const avgFrameMs =
            samples.length > 0
              ? samples.reduce((a, b) => a + b, 0) / samples.length
              : 0;
          return {
            isSoftwareGl: this.isSoftwareGl,
            calls: r?.info?.render?.calls ?? 0,
            triangles: r?.info?.render?.triangles ?? 0,
            geometries: r?.info?.memory?.geometries ?? 0,
            textures: r?.info?.memory?.textures ?? 0,
            avgFrameMs: Number(avgFrameMs.toFixed(1)),
            fps: avgFrameMs > 0 ? Number((1000 / avgFrameMs).toFixed(2)) : 0,
          };
        },
        getRouteStats: () =>
          computeDetailedRouteStats({
            odometerKm: this.playerState.odometerKm,
            aerialKm: this.playerState.aerialKm,
            elapsedSeconds: this.playerState.elapsedSeconds,
            movingSeconds: this.playerState.movingSeconds,
            speedKmh: this.playerState.speedKmh,
            topSpeedKmh: this.playerState.topSpeedKmh,
            currentElevationM: this.playerState.gps.elevationM,
            peakElevationM: this.playerState.peakElevationM,
            totalElevationClimbedM: this.playerState.totalElevationClimbedM,
            totalElevationDescendedM: this.playerState.totalElevationDescendedM,
            gradientPct: this.playerState.gradientPct,
            fuelUsedLiters: this.playerState.fuelUsedLiters,
            instantFuelEffKmPerL: this.playerState.instantFuelEffKmPerL,
            weatherMode: this.config.weatherMode,
            destinationId: this.config.destinationId ?? 'kasauli_ridge',
            tripDirection: this.playerState.tripDirection,
          }),
        getAudioTelemetry: () => this.sound.getSynthTelemetry(),
        setTurnSignal: (mode: TurnSignalMode) => {
          if (mode !== 'off') this.sound.unlock();
          const next = setTurnSignalMode(
            this.turnSignalState,
            mode,
            performance.now(),
            this.playerState.segmentId
          );
          this.stepTurnSignalEffects(performance.now());
          return next;
        },
        getStereoState: () => this.sound.getStereoState(),
        setStereoEnabled: (enabled: boolean) => {
          const st = this.sound.setStereoEnabled(enabled);
          this.hud.syncStereoState(st);
          return st;
        },
        setWindowsDown: (windowsDown: boolean) => {
          const st = this.sound.setWindowsDown(windowsDown);
          this.hud.syncStereoState(st);
          return st;
        },
        getGearPillState: () =>
          computeCockpitGearPillState(
            this.playerState.speedKmh,
            this.playerState.gradientPct,
            this.playerState.engineLoad
          ),
        getCameraFov: () => xb.core.camera?.fov ?? 62,
        setCameraMode: (mode: CameraMode) => {
          this.cameraMode = mode;
          this.cameraInitialized = false;
          this.syncPlayerMesh();
          this.hud.syncControls(
            this.trafficStates.length,
            this.config,
            this.cameraMode,
            this.sound.isMuted
          );
          this.hud.setCameraMode(mode, this.isExploring);
          this.updateFollowCamera(0.016);
          this.hud.updateLiveHud(
            performance.now(),
            this.playerState,
            this.trafficStates,
            true
          );
          this.renderImmediateFrame();
        },
        setNightShield: (enabled: boolean) => this.setNightShield(enabled),
        getNightShield: () => this.nightShieldEnabled,
        getCabinClimate: () => this.cabinClimate,
        runVoiceCommand: (phrase: string) => this.runProgrammaticVoiceCommand(phrase),
        getMathInspectorState: () => this.routeMathState,
        setRampAligned: (aligned: boolean) => {
          this.routeMathState = { ...this.routeMathState, rampAligned: aligned };
          return this.routeMathState;
        },
        triggerPitStopRecover: () => {
          this.pitStopRecoverUntilMs = performance.now() + 12000;
          this.routeMathState = {
            ...this.routeMathState,
            cognitiveAlertnessPct: evaluatePlateauSaturation(
              this.routeMathState.cognitiveAlertnessPct,
              100,
              0.85,
              2.5
            ),
          };
          return this.routeMathState;
        },
        stepPhysicsFrames: (
          frames: number,
          controls: Partial<DriveControlsInput>,
          maintainMinKmh?: number
        ) => {
          const input: DriveControlsInput = {
            throttle: Boolean(controls.throttle),
            brake: Boolean(controls.brake),
            steerLeft: Boolean(controls.steerLeft),
            steerRight: Boolean(controls.steerRight),
            handbrake: Boolean(controls.handbrake),
            autopilot: Boolean(controls.autopilot),
            trackpadSteerBias: controls.trackpadSteerBias ?? 0,
          };
          const count = Math.max(1, Math.min(600, Math.round(frames)));
          for (let i = 0; i < count; i++) {
            if (typeof maintainMinKmh === 'number' && this.playerState.speedKmh < maintainMinKmh) {
              this.playerState.speedKmh = maintainMinKmh;
            }
            stepPlayerVehicle(
              this.network,
              this.playerState,
              input,
              this.config,
              0.05,
              { staticColliders: this.staticColliders, traffic: this.trafficStates }
            );
          }
          this.brakeTempC = this.playerState.brakeTempC;
          this.hud.updateLiveHud(performance.now(), this.playerState, this.trafficStates, true);
          this.renderImmediateFrame();
          return {
            brakeTempC: this.playerState.brakeTempC,
            speedKmh: this.playerState.speedKmh,
          };
        },
        setPanRoute: (
          startId: string,
          endId: string,
          targetMinutes = 7,
          autoStart = false
        ) => this.setActivePanRoute(startId, endId, targetMinutes, autoStart),
        scrubProgress: (u01: number) => this.scrubRouteProgress(u01),
        getPanRouteInfo: () => ({
          startId: this.activePanStartId,
          endId: this.activePanEndId,
          targetMinutes: this.activePanMinutes,
          isCustom: this.network.isCustomPanRoute,
          plan: this.network.customPanPlan ?? this.activeUnifiedPlan,
        }),
      };
    }

    const routeUrlParam = searchParams.get('routeUrl');
    const routeDebugParam = searchParams.get('routeDebug') === '1';
    if (routeUrlParam) {
      void this.loadExternalRouteFromUrl(routeUrlParam, routeDebugParam);
    }

    this.initExpeditionSystems();
    this.initTripLifeSystems();
    if (searchParams.get('tripDebug') === '1') this.installTripDebugHooks();
    this.lastClockMs = performance.now();
    void this.fetchLiveEnvironmentTelemetry();
  }

  private applyLoadedOsmRoute(
    route: NormalizedRouteData,
    opts: {
      debugVisible: boolean;
      roadVisible: boolean;
      focusCamera: boolean;
      hideLegacyWorld: boolean;
    }
  ): void {
    this.loadedOsmRoute = route;
    this.osmRoadBuild?.dispose();
    this.osmTerrainBuild?.dispose();
    this.osmSignsBuild?.dispose();
    this.osmPropsBuild?.dispose();
    this.osmRoadBuild = buildRoadFromRouteData(route, {
      isSoftwareGl: this.isSoftwareGl,
      heightFogUniforms: this.mats.heightFogUniforms,
    });
    this.osmRoadBuild.group.visible = opts.roadVisible;
    this.add(this.osmRoadBuild.group);
    this.osmTerrainBuild = buildTerrainFromRouteData(route, this.osmRoadBuild.paths, {
      isSoftwareGl: this.isSoftwareGl,
      skyDomeUniforms: this.mats.skyDomeUniforms,
      heightFogUniforms: this.mats.heightFogUniforms,
    });
    this.osmTerrainBuild.group.visible = opts.roadVisible;
    this.add(this.osmTerrainBuild.group);
    this.osmSignsBuild = buildOsmSignsFromRouteData(route, this.osmRoadBuild.paths, {
      isSoftwareGl: this.isSoftwareGl,
    });
    this.osmSignsBuild.group.visible = opts.roadVisible;
    this.add(this.osmSignsBuild.group);
    this.osmPropsBuild = buildPropsFromRouteData(
      route,
      this.osmRoadBuild.paths,
      this.mats,
      { isSoftwareGl: this.isSoftwareGl }
    );
    this.osmPropsBuild.group.visible = opts.roadVisible;
    this.add(this.osmPropsBuild.group);
    this.syncWeatherEnvironment(true);
    this.routeDebugView.setRoute(route, opts.debugVisible);

    if (opts.hideLegacyWorld) {
      this.setLegacyWorldVisibility(false);
    }

    if (opts.focusCamera) {
      const startPose = this.osmRoadBuild.getCameraPose('start');
      if (startPose && !xb.core.renderer?.xr?.isPresenting) {
        this.routeDebugCameraOverride = true;
        xb.core.camera.position.copy(startPose.position);
        xb.core.camera.lookAt(startPose.lookAt);
        xb.core.camera.updateMatrixWorld();
        this.renderImmediateFrame();
      } else {
        this.focusCameraOnRouteDebug();
      }
    } else {
      this.renderImmediateFrame();
    }
  }

  private setLegacyWorldVisibility(visible: boolean): void {
    this.legacyWorldVisible = visible;
    this.worldEnv.setSceneryVisible(visible);
    this.playerCar.group.visible = visible;
    for (const mesh of this.trafficMeshes.values()) {
      mesh.visible = visible;
    }
  }

  private async loadExternalRouteFromUrl(
    url: string,
    focusDebug: boolean
  ): Promise<void> {
    try {
      const normalized = await loadRouteJsonFromUrl(url);
      this.applyLoadedOsmRoute(normalized, {
        debugVisible: focusDebug,
        roadVisible: true,
        focusCamera: focusDebug,
        hideLegacyWorld: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Failed to validate external route JSON (${url}):`, msg);
      this.hud.showToast(`Route JSON rejected: ${msg}`);
    }
  }

  private focusCameraOnRouteDebug(): void {
    const view = this.routeDebugView.getRecommendedCameraView();
    if (!view || xb.core.renderer?.xr?.isPresenting) return;
    this.routeDebugCameraOverride = true;
    const cam = xb.core.camera;
    cam.position.copy(view.position);
    cam.lookAt(view.lookAt);
    cam.updateMatrixWorld();
    this.renderImmediateFrame();
  }

  private async fetchLiveEnvironmentTelemetry(): Promise<void> {
    try {
      const weatherRes = await fetch('/api/weather/live').catch(() => null);
      if (weatherRes) {
        if (weatherRes.status === 429) {
          window.dispatchEvent(
            new CustomEvent('gmp-quota-exceeded', { detail: { source: 'live-weather' } })
          );
        }
        if (weatherRes.ok) {
          const data = (await weatherRes.json().catch(() => null)) as LiveShivalikWeather | null;
          if (data) {
            if (data.quotaExceeded) {
              window.dispatchEvent(
                new CustomEvent('gmp-quota-exceeded', { detail: { source: 'live-weather' } })
              );
            }
            this.liveWeatherData = data;
            this.hud.setLiveWeatherInfo(data.tempC, data.conditionLabel);
            if (this.config.weatherMode === 'live') {
              this.syncWeatherEnvironment(true);
            }
          }
        }
      }
    } catch {
      // Offline / non-blocking telemetry enhancement
    }
  }

  private setNightShield(enabled: boolean): boolean {
    this.nightShieldEnabled = enabled;
    this.hud.syncNightShield(enabled);
    this.hud.showToast(
      enabled
        ? 'OLED Night Shield ON — Ultra-low-light glare filter active'
        : 'OLED Night Shield OFF'
    );
    return enabled;
  }

  private applyClimateAction(action: CabinClimateAction): CabinClimateState {
    this.cabinClimate = applyCabinClimateAction(this.cabinClimate, action);
    this.hud.syncCabinClimate(this.cabinClimate);
    this.hud.showToast(`Climate: ${this.cabinClimate.lastCommandLabel}`);
    return this.cabinClimate;
  }

  private runProgrammaticVoiceCommand(phrase: string): {
    parsedType: string;
    cabinClimate: CabinClimateState;
    nightShieldEnabled: boolean;
  } {
    const parsed = parseCockpitVoiceCommand(phrase);
    if (parsed.type === 'defroster') {
      this.applyClimateAction({
        type: 'defroster',
        enabled: parsed.enabled,
        label: parsed.label,
      });
    } else if (parsed.type === 'climate_temp') {
      if (typeof parsed.tempC === 'number') {
        this.applyClimateAction({
          type: 'set_temp',
          targetTempC: parsed.tempC,
          label: parsed.label,
        });
      } else if (parsed.mode === 'off') {
        this.applyClimateAction({ type: 'set_mode', mode: 'off', label: parsed.label });
      } else if (typeof parsed.deltaC === 'number') {
        this.applyClimateAction({
          type: 'delta_temp',
          deltaC: parsed.deltaC,
          label: parsed.label,
        });
      } else {
        this.applyClimateAction({
          type: 'set_mode',
          mode: parsed.mode ?? 'auto',
          label: parsed.label,
        });
      }
    } else if (parsed.type === 'night_shield') {
      this.setNightShield(
        typeof parsed.enabled === 'boolean' ? parsed.enabled : !this.nightShieldEnabled
      );
    } else if (parsed.type === 'teleport') {
      this.teleportByQuery(parsed.query);
    }
    return {
      parsedType: parsed.type,
      cabinClimate: this.cabinClimate,
      nightShieldEnabled: this.nightShieldEnabled,
    };
  }

  private applyCopilotClimatePayload(
    climateCommand?: string,
    targetTempC?: number,
    question?: string
  ): { climateApplied?: string; nightShieldApplied?: boolean } {
    let climateApplied: string | undefined;
    let nightShieldApplied: boolean | undefined;

    if (climateCommand && climateCommand !== 'none') {
      if (climateCommand === 'defrost_on') {
        this.applyClimateAction({ type: 'defroster', enabled: true });
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (climateCommand === 'defrost_off') {
        this.applyClimateAction({ type: 'defroster', enabled: false });
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (climateCommand === 'set_temp' && typeof targetTempC === 'number') {
        this.applyClimateAction({ type: 'set_temp', targetTempC });
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (climateCommand === 'cool') {
        this.applyClimateAction({ type: 'delta_temp', deltaC: -2 });
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (climateCommand === 'heat') {
        this.applyClimateAction({ type: 'delta_temp', deltaC: 2 });
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (climateCommand === 'ac_off') {
        this.applyClimateAction({ type: 'set_mode', mode: 'off' });
        climateApplied = this.cabinClimate.lastCommandLabel;
      }
    }

    if (question) {
      const lowerQ = question.toLowerCase();
      if (
        !climateApplied &&
        /\b(defrost|defroster|defog|demist|clear windshield|clear glass)\b/.test(lowerQ)
      ) {
        const off = /\b(off|stop|disable)\b/.test(lowerQ);
        this.applyClimateAction({ type: 'defroster', enabled: !off });
        climateApplied = this.cabinClimate.lastCommandLabel;
      }
      const parsed = parseCockpitVoiceCommand(question);
      if (parsed.type === 'climate_temp' && !climateApplied) {
        this.runProgrammaticVoiceCommand(question);
        climateApplied = this.cabinClimate.lastCommandLabel;
      } else if (parsed.type === 'night_shield') {
        const next =
          typeof parsed.enabled === 'boolean' ? parsed.enabled : !this.nightShieldEnabled;
        this.setNightShield(next);
        nightShieldApplied = next;
      }
      // Compound phrases like "Turn on windshield defroster and set AC to 19"
      const multiTempMatch = lowerQ.match(/(?:ac|climate|temp|temperature|set)\s*(?:to|at)?\s*(\d{2})\b/);
      if (multiTempMatch) {
        const tempVal = Number(multiTempMatch[1]);
        if (tempVal >= 16 && tempVal <= 28) {
          this.applyClimateAction({ type: 'set_temp', targetTempC: tempVal });
          climateApplied = climateApplied
            ? `${climateApplied} · AC ${tempVal}°C`
            : this.cabinClimate.lastCommandLabel;
        }
      }
    }

    return { climateApplied, nightShieldApplied };
  }

  private async askAiCopilot(question?: string): Promise<AiCopilotReply> {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const routePlan = this.network.customPanPlan ?? this.activeUnifiedPlan;
    const destination = SELECTABLE_DESTINATIONS.find((item) => item.id === this.config.destinationId);
    const totalRouteKm = routePlan?.roadKm ?? destination?.targetKm ?? this.network.segmentList.reduce((sum, item) => sum + item.realKm, 0);
    const resp = await fetch('/api/ai/copilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roadName: seg.name,
        routeName: routePlan ? routePlan.start.name + ' to ' + routePlan.end.name : 'Gurugram to Kasauli',
        region: seg.region,
        lat: this.playerState.gps.lat,
        lon: this.playerState.gps.lon,
        elevationM: this.playerState.gps.elevationM,
        speedKmh: this.playerState.speedKmh,
        odometerKm: this.playerState.odometerKm,
        aerialKm: this.playerState.aerialKm,
        weather: this.config.weatherMode,
        totalRouteKm,
        diagnostics: {
          distanceKm: this.playerState.odometerKm,
          totalDistanceKm: totalRouteKm,
          clashes: this.drivingClashes.slice(-32),
          reasoningClaims: [],
          telemetry: {
            collisionCount: this.totalCollisionCount,
          },
        },
        question,
      }),
    });

    const payload = (await resp.json().catch(() => ({}))) as {
      headline?: string;
      commentary?: string;
      routeTip?: string;
      action?: string;
      teleportTargetId?: string;
      climateCommand?: string;
      targetTempC?: number;
      provider?: string;
      diagnostics?: AiCopilotReply['diagnostics'];
      error?: string;
    };

    if (!resp.ok) {
      const localEffects = this.applyCopilotClimatePayload(undefined, undefined, question);
      if (localEffects.climateApplied || localEffects.nightShieldApplied !== undefined) {
        return {
          ok: true,
          headline: localEffects.climateApplied ?? (localEffects.nightShieldApplied ? 'Night Shield OLED ON' : 'Night Shield OFF'),
          commentary: `Executed hands-free cabin control locally: ${localEffects.climateApplied ?? ''}${localEffects.nightShieldApplied !== undefined ? ` Night Shield ${localEffects.nightShieldApplied ? 'enabled' : 'disabled'}` : ''}.`.trim(),
          routeTip: `Cabin is adjusting toward ${this.cabinClimate.targetTempC}°C (Defroster ${this.cabinClimate.defrosterActive ? 'ON' : 'Standby'}).`,
          climateApplied: localEffects.climateApplied,
          nightShieldApplied: localEffects.nightShieldApplied,
        };
      }
      if (resp.status === 503 && question && hasExplicitTeleportIntent(question)) {
        const localTp = this.teleportByQuery(question);
        if (localTp.ok && localTp.label) {
          return {
            ok: true,
            headline: `Fast Travel: ${localTp.label}`,
            commentary: `The server AI is unavailable, so local navigation executed your Fast Travel jump directly to ${localTp.label}.`,
            routeTip: 'Use [Y] Journey Map anytime or retry when a server-side AI provider is available.',
            teleportedTo: {
              id: localTp.id ?? localTp.label,
              label: localTp.label,
              km: localTp.km ?? Math.round(this.playerState.odometerKm),
              elevationM: localTp.elevationM ?? Math.round(this.playerState.gps.elevationM),
            },
          };
        }
      }
      return {
        ok: false,
        error:
          payload.error ||
          `AI Co-Pilot returned HTTP ${resp.status}. Configure a server-side model provider and try again.`,
      };
    }

    const effects = this.applyCopilotClimatePayload(
      payload.climateCommand,
      payload.targetTempC,
      question
    );

    let teleportedTo: AiCopilotReply['teleportedTo'];
    if (payload.action === 'teleport' && payload.teleportTargetId) {
      const dest = TELEPORT_DESTINATIONS.find((d) => d.id === payload.teleportTargetId);
      if (dest) {
        this.jumpToLandmark(dest.segmentId, dest.t, dest.odometerKmHint);
        teleportedTo = {
          id: dest.id,
          label: dest.label,
          km: dest.odometerKmHint,
          elevationM: dest.elevationM,
        };
      }
    } else if (question && hasExplicitTeleportIntent(question)) {
      const localTp = this.teleportByQuery(question);
      if (localTp.ok && localTp.label) {
        teleportedTo = {
          id: localTp.id ?? localTp.label,
          label: localTp.label,
          km: localTp.km ?? Math.round(this.playerState.odometerKm),
          elevationM: localTp.elevationM ?? Math.round(this.playerState.gps.elevationM),
        };
      }
    }

    return {
      ok: true,
      headline: payload.headline,
      commentary: payload.commentary,
      routeTip: payload.routeTip,
      provider: payload.provider,
      diagnostics: payload.diagnostics,
      climateApplied: effects.climateApplied,
      nightShieldApplied: effects.nightShieldApplied,
      teleportedTo,
    };
  }

  private async evaluateDriveDecision(): Promise<{
    ok: boolean;
    answers?: Record<string, unknown>;
    error?: string;
  }> {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const resp = await fetch('/api/decisions/evaluate-drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roadName: seg.name,
        speedKmh: Math.round(this.playerState.speedKmh),
        elevationM: Math.round(this.playerState.gps.elevationM),
        weather: this.config.weatherMode,
      }),
    });

    const payload = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      answers?: Record<string, unknown>;
      error?: string;
    };

    if (!resp.ok || !payload.answers) {
      return {
        ok: false,
        error:
          payload.error ||
          `AI Risk Check returned HTTP ${resp.status}. Ensure GEMINI_API_KEY is configured.`,
      };
    }

    return {
      ok: true,
      answers: payload.answers,
    };
  }

  private getPlayerYawRad(): number {
    _lookEuler.setFromQuaternion(this.playerState.worldQuaternion, 'YXZ');
    return _lookEuler.y;
  }

  private computeCurrentMicroClimate(): GeofencedMicroClimate {
    const camPose = this.trafficCamActive ? this.trafficCamPose : null;
    const x = camPose ? camPose.position.x : this.playerState.worldPosition.x;
    const z = camPose ? camPose.position.z : this.playerState.worldPosition.z;
    const terrainSample = sampleBakedTerrain(x, z);
    return resolveGeofencedMicroClimate({
      lat: this.playerState.gps.lat,
      lon: this.playerState.gps.lon,
      elevationM:
        this.debugElevationOverrideM ??
        (camPose ? camPose.elevationM : this.playerState.gps.elevationM),
      segmentId: camPose ? camPose.segmentId : this.playerState.segmentId,
      worldZ: z,
      timeOfDayHours: this.playerState.timeOfDayHours,
      season: this.config.season ?? 'auto',
      weatherSeed: this.config.weatherSeed ?? 137,
      slopeAspectRad: terrainSample.aspectRad,
    });
  }

  private initExpeditionSystems(): void {
    this.setGhostSector(resolveGhostSectorForSegment(this.playerState.segmentId), true);
    this.expeditionDrawer = new ExpeditionDrawer({
      host: document.body,
      onSetTimeHours: (hours) => this.setExpeditionTimeHours(hours),
      onResetGhost: () => this.resetGhostRecording(),
    });
  }

  private setGhostSector(sectorId: GhostSectorId, force = false): void {
    if (!force && sectorId === this.expeditionGhostSector) return;
    this.expeditionGhostSector = sectorId;
    this.ghostReferenceTrace = buildReferenceGhostTrace(getGhostSector(sectorId));
    this.ghostReferenceCommitment = createGhostCommitment(this.ghostReferenceTrace);
    this.ghostReferenceVerified = verifyGhostTrace(
      this.ghostReferenceTrace,
      this.ghostReferenceCommitment
    );
    this.resetGhostRecording();
  }

  private resetGhostRecording(): void {
    this.playerGhostTrace = createEmptyGhostTrace(this.expeditionGhostSector);
    this.ghostRecordStartOdoM = this.playerState.odometerKm * 1000;
    this.lastGhostRecordMs = 0;
  }

  private setExpeditionTimeHours(hours: number): void {
    const clamped = ((hours % 24) + 24) % 24;
    this.playerState.timeOfDayHours = clamped;
    this.rebaseTripClockTo(clamped);
    this.config.timeOfDay = timeHoursToPresetMode(clamped);
    this.syncWeatherEnvironment(true);
    this.renderImmediateFrame();
  }

  private buildOncomingConvoy(): BroConvoyVehicle[] {
    const cycle = broCyclePhase(this.expeditionZone, this.expeditionElapsedS);
    const playerDirection: BroDirection = this.playerState.tripDirection >= 0 ? 'up' : 'down';
    const opposite: BroDirection = playerDirection === 'up' ? 'down' : 'up';
    if (cycle.openDirection !== opposite) return [];
    const phase = this.expeditionElapsedS;
    return [
      {
        id: 'hrtc_volvo_1',
        kind: 'hrtc_volvo',
        direction: opposite,
        distanceToZoneM: 260 + Math.sin(phase / 9) * 140,
        speedKmh: 34,
        lengthM: 12,
        massTonnes: 16,
      },
      {
        id: 'apple_truck_1',
        kind: 'apple_truck',
        direction: opposite,
        distanceToZoneM: 420 + Math.cos(phase / 13) * 120,
        speedKmh: 26,
        lengthM: 9,
        massTonnes: 24,
      },
    ];
  }

  private buildExpeditionSnapshot(): ExpeditionSnapshot {
    const micro = this.currentMicroClimate;
    const condition = evaluateHimalayanConditions({
      hours: this.playerState.timeOfDayHours,
      rainIntensity:
        micro?.rainIntensity ??
        (this.config.weatherMode === 'monsoon'
          ? 0.62
          : this.config.weatherMode === 'winter'
            ? 0.12
            : 0),
      mistBandStrength:
        micro?.mistBandStrength ??
        (this.config.weatherMode === 'winter'
          ? 0.72
          : this.config.weatherMode === 'monsoon'
            ? 0.5
            : 0.12),
      speedKmh: Math.abs(this.playerState.speedKmh),
      altitudeM: this.playerState.gps.elevationM,
    });
    const zone = this.expeditionZone;
    const zoneSegLength = this.network.getSegment(zone.segmentId).worldLength;
    const playerDistanceToZoneM =
      this.playerState.segmentId === zone.segmentId
        ? Math.abs(zone.t * zoneSegLength - this.playerState.s)
        : 900;
    const passage = planBroPassage({
      zone,
      playerDirection: this.playerState.tripDirection >= 0 ? 'up' : 'down',
      playerDistanceToZoneM,
      playerSpeedKmh: Math.abs(this.playerState.speedKmh),
      oncoming: this.buildOncomingConvoy(),
      elapsedInCycleS: this.expeditionElapsedS,
    });
    const commitment = this.ghostReferenceCommitment;
    return {
      condition,
      speedKmh: Math.abs(this.playerState.speedKmh),
      altitudeM: this.playerState.gps.elevationM,
      zone,
      passage,
      ghostSectorId: this.expeditionGhostSector,
      ghostSectorLabel: getGhostSector(this.expeditionGhostSector).label,
      ghostVerified: this.ghostReferenceVerified,
      ghostDigestShort: commitment
        ? `${commitment.digestHex.slice(0, 10)}…${commitment.digestHex.slice(-6)}`
        : '--',
      ghostComparison: compareGhostTelemetry(
        this.playerGhostTrace.frames,
        this.ghostReferenceTrace
      ),
      ghostFrameCount: this.playerGhostTrace.frames.length,
    };
  }

  private recordGhostFrame(brakeActive: boolean): void {
    const speed = Math.abs(this.playerState.speedKmh);
    const lateralG = Math.min(
      2.4,
      Math.pow(speed / Math.max(12, this.playerState.recommendedCurveSpeedKmh), 2) * 0.3
    );
    const wetSlip = this.currentMicroClimate
      ? (1 - this.currentMicroClimate.gripMultiplier) * 0.6
      : 0;
    this.playerGhostTrace = appendGhostFrame(this.playerGhostTrace, {
      tS: this.playerState.elapsedSeconds,
      distanceM: Math.max(0, this.playerState.odometerKm * 1000 - this.ghostRecordStartOdoM),
      speedKmh: speed,
      brake: brakeActive ? 1 : 0,
      lateralG,
      tireSlip: Math.min(1, Math.max(0, (lateralG - 0.25) * 0.45 + wetSlip)),
    });
  }

  private stepExpeditionSystems(rawDt: number, nowMs: number, brakeActive: boolean): void {
    this.expeditionElapsedS += rawDt;
    const sector = resolveGhostSectorForSegment(this.playerState.segmentId);
    if (sector !== this.expeditionGhostSector) this.setGhostSector(sector);
    if (nowMs - this.lastGhostRecordMs >= 500) {
      this.lastGhostRecordMs = nowMs;
      this.recordGhostFrame(brakeActive);
    }
    if (nowMs - this.lastExpeditionUiMs >= 250) {
      this.lastExpeditionUiMs = nowMs;
      this.expeditionDrawer.update(this.buildExpeditionSnapshot(), nowMs);
    }
  }

  private initTripLifeSystems(): void {
    this.homeState = deserializeHomeBaseState(readHomeBaseStorage());
    this.homeBaseModal = new HomeBaseModal({
      host: document.body,
      state: this.homeState,
      onSave: (state: HomeBaseState) => {
        this.homeState = state;
        persistHomeBaseStorage(state);
        this.homeBaseModal?.update(state);
        this.hud.showToast(`Home base saved · ${formatHomeAddress(state.config)}`);
      },
      onDepart: (state: HomeBaseState, departureHour: number) => {
        this.homeState = state;
        persistHomeBaseStorage(state);
        this.setExpeditionTimeHours(departureHour);
        this.homeBaseModal?.close();
        if (this.phase === 'title') this.startDrive();
      },
    });
    this.unifiedAtlas = new UnifiedAtlas({
      host: document.body,
      snapshot: this.buildAtlasSnapshot(),
      onOpenRoutePlanner: () => {
        this.unifiedAtlas?.close();
        this.exitPointerLockIfActive();
        this.hud.openGarage('route');
      },
      onEditHome: () => {
        this.unifiedAtlas?.close();
        this.homeBaseModal?.openModal();
      },
    });
    this.tripWindowHud = new TripWindowHud({
      host: document.body,
      onOpenAtlas: () => this.unifiedAtlas?.openAtlas(),
      onStartReturn: () => {
        this.hud.showToast(`Return waypoint locked · ${formatHomeAddress(this.homeState.config)}`);
        this.unifiedAtlas?.openAtlas();
      },
      onNewTrip: () => {
        this.restartDrive();
        this.beginTripClock();
      },
    });
  }

  /** Query-gated demo hooks (?tripDebug=1) used by the visual audit only. */
  private installTripDebugHooks(): void {
    (
      globalThis as unknown as {
        __tripDebug?: {
          forceCurfew(): void;
          completePostcard(): void;
          setPanRoute(startId: string, endId: string): void;
          routeInfo(): Record<string, unknown>;
        };
      }
    ).__tripDebug = {
      forceCurfew: () => {
        this.tripClock = { ...this.tripClock, elapsedGameHours: 12.05 };
      },
      completePostcard: () => {
        this.tripWindow = { ...this.tripWindow, returnLegStarted: true };
        this.tripClock = { ...this.tripClock, elapsedGameHours: 12.05 };
        this.playerState.segmentId = this.homeState.config.segmentId;
        this.playerState.s = this.homeState.config.drivewayS;
        this.playerState.speedKmh = 0;
      },
      setPanRoute: (startId: string, endId: string) => {
        this.setActivePanRoute(startId, endId, 7, false);
      },
      routeInfo: () => ({
        segmentId: this.playerState.segmentId,
        segmentCount: this.network.segmentList.length,
        isCustom: this.network.isCustomPanRoute,
        destinationId: this.config.destinationId,
        unified: this.activeUnifiedPlan
          ? {
              start: this.activeUnifiedPlan.start.id,
              end: this.activeUnifiedPlan.end.id,
              km: this.activeUnifiedPlan.roadKm,
              firstSegment: this.activeUnifiedPlan.segments[0]?.id,
              lastSegment: this.activeUnifiedPlan.segments[this.activeUnifiedPlan.segments.length - 1]?.id,
              segmentIds: this.activeUnifiedPlan.segments.map((s) => s.id),
            }
          : null,
      }),
    };
  }

  private currentRouteKm(): number {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const t = Math.max(0, Math.min(1, this.playerState.s / Math.max(1, seg.worldLength)));
    return computeRouteCumulativeKm(seg.id, t);
  }

  private homeRouteKm(): number {
    return computeRouteCumulativeKm(this.homeState.config.segmentId, 0);
  }

  private buildAtlasSnapshot(): AtlasSnapshot {
    const currentKm = this.currentRouteKm();
    const distanceHomeKm = homeDistanceKm(this.homeRouteKm(), currentKm);
    return {
      homeLabel: formatHomeAddress(this.homeState.config),
      homeCityId:
        this.homeState.config.cityId === 'custom'
          ? 'gurugram'
          : this.homeState.config.cityId,
      currentKm,
      destinationLabel: 'Rampur Bushahr',
      destinationKm: 465,
      weatherZone: this.currentMicroClimate?.conditionLabel ?? 'Shivalik micro-climate',
      worldClock: formatClock(this.playerState.timeOfDayHours),
      returnEtaMinutes: estimateReturnEtaMinutes(distanceHomeKm),
      returnDistanceKm: distanceHomeKm,
      curfewActive: this.tripWindow.curfewActive,
    };
  }

  private beginTripClock(): void {
    this.tripClock = startTripClock(this.playerState.timeOfDayHours);
    this.tripWindow = createTripWindowState();
    this.postcardShown = false;
    this.tripStats = {
      startKm: this.currentRouteKm(),
      dhabaStops: 0,
      lastDhaba: '',
      peaks: new Set<string>(),
      destinations: new Set<string>(),
    };
    this.tripWindowHud?.beginTrip(formatHomeAddress(this.homeState.config));
  }

  private rebaseTripClockTo(hours: number): void {
    this.tripClock = rebaseTripClock(this.tripClock, hours);
  }

  private stepTripLife(rawDt: number, nowMs: number): void {
    if (!this.tripClock.active || this.phase !== 'playing') return;
    const seg = this.network.getSegment(this.playerState.segmentId);
    const speed = Math.abs(this.playerState.speedKmh);
    const atStop = seg.features.some(
      (f) =>
        (f.kind === 'dhaba' || f.kind === 'rest_stop') &&
        Math.abs(f.t * seg.worldLength - this.playerState.s) < 18
    );
    const context: TripContext = resolveTripContext({
      speedKmh: speed,
      onFoot: this.footState.mode === 'on_foot',
      dialogOpen: Boolean(
        this.destinationDrawer?.isOpen ||
          this.homeBaseModal?.isOpen ||
          this.unifiedAtlas?.isOpen
      ),
      roadClass: seg.roadClass,
      atDhaba: atStop && speed < 5,
      atResort: this.footState.mode === 'on_foot' && Boolean(this.footHub),
      atTrek: this.footState.mode === 'on_foot' && Boolean(this.footHub?.trailhead),
    });
    const stepped = stepTripClock(this.tripClock, rawDt, context);
    this.tripClock = stepped.state;
    this.playerState.timeOfDayHours = stepped.worldHours;

    const currentKm = this.currentRouteKm();
    const distanceHomeKm = homeDistanceKm(this.homeRouteKm(), currentKm);
    const atHome = distanceHomeKm < 0.8 && speed < 8;
    const windowStep = stepTripWindow(
      this.tripWindow,
      this.tripClock.elapsedGameHours,
      distanceHomeKm,
      { driving: speed > 2 || this.footState.mode === 'on_foot', atHome }
    );
    this.tripWindow = windowStep.state;
    const status = windowStep.status;

    if (atStop && speed < 5) {
      const stop = seg.features.find(
        (f) =>
          (f.kind === 'dhaba' || f.kind === 'rest_stop') &&
          Math.abs(f.t * seg.worldLength - this.playerState.s) < 18
      );
      if (stop && stop.name !== this.tripStats.lastDhaba) {
        this.tripStats.dhabaStops += 1;
        this.tripStats.lastDhaba = stop.name;
      }
    } else {
      this.tripStats.lastDhaba = '';
    }
    if (this.playerState.gps.elevationM > 2000) {
      this.tripStats.peaks.add(
        `${Math.round(this.playerState.gps.elevationM / 100) * 100} m`
      );
    }
    if (seg.roadClass.startsWith('hill') && speed > 5) {
      this.tripStats.destinations.add(seg.name);
    }

    if (nowMs - this.lastTripHudMs >= 250) {
      this.lastTripHudMs = nowMs;
      this.tripWindowHud?.update({
        status,
        worldClock: formatClock(stepped.worldHours),
        context,
        homeLabel: formatHomeAddress(this.homeState.config),
      });
      this.unifiedAtlas?.update(this.buildAtlasSnapshot());
    }

    if (status.postcardUnlocked && !this.postcardShown) {
      this.postcardShown = true;
      this.tripWindowHud?.showPostcard(
        buildTripPostcard({
          homeLabel: formatHomeAddress(this.homeState.config),
          elapsedGameHours: this.tripClock.elapsedGameHours,
          distanceKm: Math.abs(currentKm - this.tripStats.startKm),
          dhabaStops: this.tripStats.dhabaStops,
          treksWalkedM: this.footState.distanceWalkedM,
          peaksVisited: this.tripStats.peaks.size,
          destinations: [...this.tripStats.destinations],
        })
      );
    }
  }

  private enterFootMode(): void {
    if (this.footState.mode === 'on_foot') return;
    if (!canExitVehicle(this.playerState.speedKmh)) {
      this.hud.showToast('Slow below 6 km/h to step out of the car');
      return;
    }
    this.playerState.speedKmh = 0;
    const seg = this.network.getSegment(this.playerState.segmentId);
    const lodge = resolveDestinationLodge(seg.id);
    const sample = this.network.sampleAtS(seg.id, this.playerState.s);
    const sideA = sample.position.clone().addScaledVector(sample.right, 22);
    const sideB = sample.position.clone().addScaledVector(sample.right, -22);
    const side =
      sampleBakedTerrainHeightM(sideA.x, sideA.z) >= sampleBakedTerrainHeightM(sideB.x, sideB.z)
        ? 1
        : -1;
    const origin = sample.position.clone().addScaledVector(sample.right, side * 22);
    const hub = createDestinationHub(lodge);
    hub.group.position.set(
      origin.x,
      Math.max(sample.position.y, sampleBakedTerrainHeightM(origin.x, origin.z)) + 0.05,
      origin.z
    );
    hub.group.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);
    this.add(hub.group);
    hub.group.updateMatrixWorld(true);
    positionTrekMarkersOnTerrain(hub, sampleBakedTerrainHeightM);

    const avatar = createFootAvatar();
    this.add(avatar.group);
    const start = hub.group.localToWorld(new THREE.Vector3(9, 0, -3));
    start.y = sampleBakedTerrainHeightM(start.x, start.z);
    this.footPos.copy(start);
    this.footVelY = 0;
    this.footGrounded = true;
    this.footJumpHeld = false;
    this.footWalkPhase = 0;
    this.footElapsedS = 0;
    this.footFirstPerson = false;
    this.footLodge = lodge;
    this.footHub = hub;
    this.footAvatar = avatar;
    this.footState = enterFootMode(this.footState);

    const receptionWorld = hub.reception.getWorldPosition(new THREE.Vector3());
    const dir = receptionWorld.sub(start);
    this.cameraLookYaw = Math.atan2(-dir.x, -dir.z);
    this.cameraLookPitch = 0;

    this.destinationDrawer = new DestinationDrawer({
      host: document.body,
      lodge,
      state: this.footState,
      callbacks: {
        onCheckIn: (roomId: RoomTypeId) => {
          if (!this.footLodge) return;
          const res = checkInToRoom(this.footState, this.footLodge, roomId);
          this.footState = res.state;
          this.hud.showToast(res.message);
          this.destinationDrawer?.update(this.footState);
        },
        onOrderCafe: (itemId: CafeItemId) => {
          if (!this.footLodge) return;
          const res = orderCafeItem(this.footState, this.footLodge, itemId);
          this.footState = res.state;
          this.hud.showToast(res.message);
          this.destinationDrawer?.update(this.footState);
        },
        onSetTimePreset: (preset: DestinationTimePreset) => {
          this.footState = applyTimePreset(this.footState, preset);
          this.setExpeditionTimeHours(advanceDestinationTime(preset));
          this.destinationDrawer?.update(this.footState);
        },
      },
    });
    this.cameraInitialized = false;
    this.hud.showToast(
      `${lodge.destinationLabel} · walk to reception (E) · WASD move · F back to car`
    );
  }

  private exitFootMode(): void {
    this.footState = returnToVehicle(this.footState);
    this.destinationDrawer?.close();
    this.destinationDrawer?.el.remove();
    this.destinationDrawer = null;
    if (this.footHub) {
      this.remove(this.footHub.group);
      this.footHub = null;
    }
    if (this.footAvatar) {
      this.remove(this.footAvatar.group);
      this.footAvatar = null;
    }
    this.footLodge = null;
    this.footVelY = 0;
    this.footGrounded = true;
    this.cameraInitialized = false;
    this.hud.showToast('Back in the driver seat · F to step out at the next stop');
  }

  private footSpots(): Array<{
    obj: THREE.Object3D;
    tab: DestinationTab;
    label: string;
    radius: number;
  }> {
    if (!this.footHub) return [];
    return [
      { obj: this.footHub.reception, tab: 'stay', label: 'Check in at reception', radius: 10 },
      { obj: this.footHub.cafe, tab: 'cafe', label: 'Order at the terrace cafe', radius: 10 },
      { obj: this.footHub.trailhead, tab: 'trek', label: 'Read the trek trailhead', radius: 11 },
      { obj: this.footHub.bonfire, tab: 'promenade', label: 'Warm up at the bonfire', radius: 9 },
      { obj: this.footHub.balcony, tab: 'stay', label: 'Admire the balcony view', radius: 8 },
    ];
  }

  private updateFootPrompt(): void {
    if (!this.destinationDrawer) return;
    if (this.destinationDrawer.isOpen) {
      this.destinationDrawer.setPrompt(null);
      return;
    }
    let best: { label: string; d2: number } | null = null;
    for (const spot of this.footSpots()) {
      spot.obj.getWorldPosition(_footTmp);
      const dx = _footTmp.x - this.footPos.x;
      const dz = _footTmp.z - this.footPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= spot.radius * spot.radius && (!best || d2 < best.d2)) {
        best = { label: spot.label, d2 };
      }
    }
    this.destinationDrawer.setPrompt(best ? best.label : null);
  }

  private interactFootMode(): void {
    let best: { tab: DestinationTab; d2: number } | null = null;
    for (const spot of this.footSpots()) {
      spot.obj.getWorldPosition(_footTmp);
      const dx = _footTmp.x - this.footPos.x;
      const dz = _footTmp.z - this.footPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= spot.radius * spot.radius && (!best || d2 < best.d2)) {
        best = { tab: spot.tab, d2 };
      }
    }
    if (!best) {
      this.hud.showToast('Walk closer to reception, the cafe, the bonfire or the trailhead');
      return;
    }
    this.exitPointerLockIfActive();
    this.destinationDrawer?.openDialog(best.tab);
  }

  private stepFootMode(dt: number, nowMs: number): void {
    if (
      this.footState.mode !== 'on_foot' ||
      !this.footHub ||
      !this.footAvatar ||
      !this.footLodge
    ) {
      return;
    }
    this.footElapsedS += dt;
    const k = this.keysHeld;
    const forwardAxis =
      (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) -
      (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const strafeAxis =
      (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) -
      (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const sprintKey = k.has('ShiftLeft') || k.has('ShiftRight');
    const yaw = this.cameraLookYaw;
    _footDir.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _footRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
    _footMove
      .copy(_footDir)
      .multiplyScalar(forwardAxis)
      .addScaledVector(_footRight, strafeAxis);
    const moving = _footMove.lengthSq() > 1e-6;
    if (moving) _footMove.normalize();

    this.footState = stepFootStamina(this.footState, {
      sprinting: sprintKey,
      moving,
      dtS: dt,
      grounded: this.footGrounded,
    });
    const speed = this.footState.sprinting ? 8.1 : 4.3;
    if (moving) {
      this.footPos.addScaledVector(_footMove, speed * dt);
      this.footState = addWalkedDistance(this.footState, speed * dt);
    }

    const groundY = sampleBakedTerrainHeightM(this.footPos.x, this.footPos.z);
    const jumpKey = k.has('Space');
    if (jumpKey && !this.footJumpHeld && this.footGrounded) {
      this.footVelY = 5.2;
      this.footGrounded = false;
      this.footState = { ...this.footState, jumpCount: this.footState.jumpCount + 1 };
    }
    this.footJumpHeld = jumpKey;
    if (!this.footGrounded) {
      this.footVelY -= 9.81 * dt;
      this.footPos.y += this.footVelY * dt;
      if (this.footPos.y <= groundY) {
        this.footPos.y = groundY;
        this.footVelY = 0;
        this.footGrounded = true;
      }
    } else {
      this.footPos.y = groundY;
    }

    this.footWalkPhase += dt * (moving ? (this.footState.sprinting ? 11.5 : 7.2) : 1.6);
    animateFootAvatar(
      this.footAvatar,
      this.footWalkPhase,
      moving ? (this.footState.sprinting ? 1 : 0.6) : 0
    );
    this.footAvatar.group.position.copy(this.footPos);
    this.footAvatar.group.rotation.y = yaw;
    this.footAvatar.group.visible = !this.footFirstPerson;

    for (const marker of this.footHub.waypointMarkers) {
      if (this.footState.discoveredWaypointIds.includes(marker.id)) continue;
      _footTmp
        .set(marker.localX, 0, marker.localZ)
        .applyMatrix4(this.footHub.group.matrixWorld);
      const dx = _footTmp.x - this.footPos.x;
      const dz = _footTmp.z - this.footPos.z;
      if (dx * dx + dz * dz > 81) continue;
      const res = discoverTrekWaypoint(this.footState, this.footLodge, marker.id);
      this.footState = res.state;
      if (res.discovered && res.waypoint) {
        this.hud.showToast(
          `Trek: ${res.waypoint.label} · ${Math.round(res.progress01 * 100)}%`
        );
        this.destinationDrawer?.update(this.footState);
      }
      if (res.summitReached) {
        this.sound.playArrivalFanfare();
        this.hud.showToast(`Summit postcard unlocked · ${this.footLodge.trail.name}`);
      }
    }

    const condition = evaluateHimalayanConditions({
      hours: this.playerState.timeOfDayHours,
      rainIntensity: this.currentMicroClimate?.rainIntensity ?? 0,
      mistBandStrength: this.currentMicroClimate?.mistBandStrength ?? 0.12,
      speedKmh: 0,
    });
    updateDestinationHub(
      this.footHub,
      dt,
      condition.nightGlow.dhabaStringLights,
      this.footElapsedS
    );
    this.updateFootPrompt();
    if (this.destinationDrawer?.isOpen && nowMs - this.lastFootDrawerUiMs > 500) {
      this.lastFootDrawerUiMs = nowMs;
      this.destinationDrawer.update(this.footState);
    }
  }

  private updateFootCamera(_dt: number): void {
    const cam = xb.core.camera;
    const yaw = this.cameraLookYaw;
    const pitch = THREE.MathUtils.clamp(this.cameraLookPitch, -0.85, 0.85);
    _footDir.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    );
    if (this.footFirstPerson) {
      cam.position.set(this.footPos.x, this.footPos.y + 1.66, this.footPos.z);
      cam.lookAt(
        this.footPos.x + _footDir.x * 12,
        this.footPos.y + 1.66 + _footDir.y * 12,
        this.footPos.z + _footDir.z * 12
      );
    } else {
      _footTmp.copy(this.footPos).addScaledVector(_footDir, -5.4);
      _footTmp.y = Math.max(
        this.footPos.y + 1.5,
        sampleBakedTerrainHeightM(_footTmp.x, _footTmp.z) + 1.3
      );
      cam.position.lerp(_footTmp, 0.4);
      cam.lookAt(
        this.footPos.x + _footDir.x * 4,
        this.footPos.y + 1.35,
        this.footPos.z + _footDir.z * 4
      );
    }
    if (Math.abs(cam.fov - 62) > 0.2) {
      cam.fov = 62;
      cam.updateProjectionMatrix();
    }
  }

  private renderImmediateFrame(): void {
    const anchorPos =
      (this.routeDebugCameraOverride || this.trafficCamActive) && xb.core?.camera
        ? xb.core.camera.position
        : this.playerState.worldPosition;
    this.worldEnv.updateDynamic(
      0,
      anchorPos,
      this.config.weatherMode,
      this.currentMicroClimate,
      this.playerState.speedKmh,
      this.getPlayerYawRad()
    );
    if (!xb.core.renderer?.xr?.isPresenting) {
      xb.core.renderer?.render?.(xb.core.scene, xb.core.camera);
    }
  }

  private setWeatherMode(weather: WeatherMode): void {
    this.config.weatherMode = weather;
    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    const labels: Record<WeatherMode, string> = {
      auto: 'Geofenced Micro-Climate (Auto Terrain Weather)',
      live: 'Live Shivalik (Real API)',
      summer: 'Clear (Sunny & Dry Grip)',
      monsoon: 'Monsoon Rain (82% Wet Grip)',
      golden: 'Golden Sunset Drive',
      winter: 'Thick Mist (90% Mist Grip)',
    };
    this.hud.showToast(`Weather: ${labels[weather]}`);
  }

  private outwardTripsLocked(): boolean {
    return this.tripWindow.curfewActive && !this.tripWindow.homeArrived;
  }

  private blockOutwardTrip(): boolean {
    if (!this.outwardTripsLocked()) return false;
    this.hud.showToast(
      'All Good Things End · drive home before starting a new trip'
    );
    return true;
  }

  private setDestinationId(destId: SelectableDestinationId): void {
    if (this.blockOutwardTrip()) return;
    const def = SELECTABLE_DESTINATIONS.find((d) => d.id === destId);
    if (!def) return;
    this.config.destinationId = destId;
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.hud.showToast(`Destination: ${def.label}`);
  }

  private selectAndJumpDestination(destId: SelectableDestinationId): void {
    if (this.blockOutwardTrip()) return;
    const def = SELECTABLE_DESTINATIONS.find((d) => d.id === destId);
    if (!def) return;
    this.config.destinationId = destId;
    // Place the driver cleanly on an active approach to the chosen North India city
    const approachT =
      destId === 'gurugram_cyberhub'
        ? 0.06
        : destId === 'delhi_ncr'
          ? 0.25
          : destId === 'amritsar_golden'
            ? 0.48
            : destId === 'chandigarh_s17'
              ? 0.25
              : destId === 'shimla_ridge'
                ? 0.22
                : Math.max(0.15, def.targetT - 0.14);
    this.jumpToLandmark(
      def.segmentId,
      approachT,
      computeRouteCumulativeKm(def.segmentId, approachT)
    );
    this.hud.showToast(`Route Set: ${def.label}`);
  }

  private toggleAutopilot(): boolean {
    const next = !Boolean(this.config.autopilot);
    this.config.autopilot = next;
    this.playerState.autopilot = next;
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.showToast(
      next
        ? 'Autopilot Cruise ON — Manual keys override anytime'
        : 'Autopilot OFF — Full Manual Drive'
    );
    return next;
  }

  private setSeasonMode(season: SeasonId): void {
    this.config.season = season;
    this.syncWeatherEnvironment(true);
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    const labels: Record<SeasonId, string> = {
      auto: 'Auto (Current Season)',
      winter: 'Winter (Dec–Feb)',
      spring_premonsoon: 'Spring / Pre-Monsoon',
      monsoon: 'Monsoon (Jul–Sep)',
      post_monsoon: 'Post-Monsoon (Oct–Nov)',
    };
    this.hud.showToast(`Season: ${labels[season]}`);
  }

  private setTimeHours(hours: number): void {
    const clamped = ((hours % 24) + 24) % 24;
    this.playerState.timeOfDayHours = clamped;
    this.rebaseTripClockTo(clamped);
    this.config.timeOfDay = timeHoursToPresetMode(clamped);
    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    this.hud.showToast(`Time: ${formatClockAmPm(clamped)}`);
  }

  private setTimeOfDayMode(timeOfDay: TimeOfDayMode): void {
    this.config.timeOfDay = timeOfDay;
    this.playerState.timeOfDayHours = presetModeToTimeHours(timeOfDay);
    this.rebaseTripClockTo(this.playerState.timeOfDayHours);
    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    const labels: Record<TimeOfDayMode, string> = {
      dawn: 'Dawn First Light',
      day: 'Midday Sun',
      golden: 'Golden Hour',
      dusk: 'Blue Hour Dusk',
      night: 'Night Highway Beams',
    };
    this.hud.showToast(
      `Time of Day: ${labels[timeOfDay]} (${formatClockAmPm(this.playerState.timeOfDayHours)})`
    );
  }

  private setHillVisibilityMode(mode: HillVisibilityMode): void {
    this.config.hillVisibility = mode;
    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.renderImmediateFrame();
    const labels: Record<HillVisibilityMode, string> = {
      auto: 'Hills Visibility: Auto (Elevation-based)',
      far: 'Hills Visibility: Far Horizon Peaks Visible',
      near: 'Hills Visibility: Near Foothills Only',
    };
    this.hud.showToast(labels[mode]);
  }

  private syncWeatherEnvironment(force = false): void {
    const camPose = this.trafficCamActive ? this.trafficCamPose : null;
    const effectiveElevM =
      this.debugElevationOverrideM ??
      (camPose ? camPose.elevationM : this.playerState.gps.elevationM);
    const altFactor = THREE.MathUtils.clamp((effectiveElevM - 250) / 1100, 0, 1);
    const micro = this.computeCurrentMicroClimate();
    const prevZone = this.lastBiomeZone;
    // Ease visual weather fields over ~14 s so geofence crossings never flip
    // between rain and dry in two seconds.
    const nowSyncMs = performance.now();
    const dtWeatherS = this.lastWeatherSyncMs > 0 ? (nowSyncMs - this.lastWeatherSyncMs) / 1000 : 0;
    this.lastWeatherSyncMs = nowSyncMs;
    this.currentMicroClimate = smoothMicroClimate(
      this.currentMicroClimate ?? null,
      micro,
      dtWeatherS
    );

    const timeDelta = Math.abs(
      this.playerState.timeOfDayHours - this.lastWeatherTimeHours
    );
    if (
      force ||
      micro.biomeZone !== prevZone ||
      this.config.weatherMode !== this.lastWeatherModeForSync ||
      Math.abs(effectiveElevM - this.lastEffectiveElevM) > 15 ||
      Math.abs(altFactor - this.lastAltFactor) > 0.025 ||
      timeDelta >= 0.015
    ) {
      this.lastAltFactor = altFactor;
      this.lastEffectiveElevM = effectiveElevM;
      this.lastWeatherModeForSync = this.config.weatherMode;
      this.lastWeatherTimeHours = this.playerState.timeOfDayHours;
      this.lastBiomeZone = micro.biomeZone;

      if (this.config.weatherMode === 'auto' && prevZone && prevZone !== micro.biomeZone && this.phase === 'playing') {
        this.hud?.showToast(micro.conditionLabel);
      }

      if (this.liveWeatherData) {
        const profile = mapLiveWeatherToVisualProfile(this.liveWeatherData, altFactor);
        this.liveWeatherOverride = {
          outsideTempC: profile.outsideTempC,
          isRaining: profile.isRaining,
          rainIntensity: profile.rainIntensity,
          fogDensityBoost: profile.fogDensityBoost,
          cloudOpacity: profile.cloudOpacity,
          sunIntensityScale: profile.sunIntensityScale,
          asphaltWetness: profile.asphaltWetness,
          mistBandStrength: profile.mistBandStrength,
          conditionLabel: this.liveWeatherData.conditionLabel,
        };
      }
      if (this.config.weatherMode === 'auto') {
        this.config.liveGripMultiplier = micro.gripMultiplier;
      } else if (this.config.weatherMode === 'live' && this.liveWeatherOverride) {
        this.config.liveGripMultiplier = this.liveWeatherOverride.isRaining
          ? 0.82
          : this.liveWeatherOverride.mistBandStrength > 0.6
            ? 0.9
            : 1.0;
      } else {
        this.config.liveGripMultiplier = undefined;
      }
      this.hud?.setMicroClimateState(micro, this.liveWeatherOverride);
      const curSegLen = Math.max(
        1,
        this.network.getSegment(this.playerState.segmentId).worldLength
      );
      const routeProgress01 = this.network.isCustomPanRoute
        ? this.network.getPanProgressAt(
            this.playerState.segmentId,
            this.playerState.s / curSegLen
          )
        : THREE.MathUtils.clamp(this.playerState.odometerKm / 400, 0, 1);
      const lighting = this.worldEnv.applyWeather(
        this.config.weatherMode,
        this.playerState.timeOfDayHours,
        altFactor,
        this.config.hillVisibility,
        this.liveWeatherOverride,
        micro,
        routeProgress01,
        effectiveElevM
      );
      this.lastAtmosphere = lighting.atmosphere;
      const renderer = xb.core.renderer as THREE.WebGLRenderer | undefined;
      if (renderer) {
        // Clamp auto-exposure so golden-hour sun and headlight glare never blow
        // out to pure white or crush the night scene to black.
        renderer.toneMappingExposure = THREE.MathUtils.clamp(lighting.exposure, 0.55, 1.35);
      }
      const cam = xb.core.camera;
      if (cam) {
        const desiredFar =
          this.config.hillVisibility === 'far'
            ? 5400
            : this.config.hillVisibility === 'near'
              ? 2200
              : 3800;
        if (Math.abs(cam.far - desiredFar) > 10) {
          cam.far = desiredFar;
          cam.updateProjectionMatrix();
        }
      }
      this.headlightsActive = lighting.headlightsOn;
      this.syncAdaptiveHeadlights(micro, lighting.headlightsOn);
      this.syncOsmSignNightIllumination();
      this.osmRoadBuild?.setAtmosphereState({
        asphaltWetness: lighting.atmosphere.mountainWeather.asphaltWetness,
        nightIllumination: this.computeOsmNightFactor(),
      });
      this.osmPropsBuild?.setAtmosphereState({
        nightIllumination: this.computeOsmNightFactor(),
      });
    }
  }

  private computeOsmNightFactor(): number {
    const h = ((this.playerState.timeOfDayHours % 24) + 24) % 24;
    let nightFactor = 0;
    if (h < 5.5 || h >= 19.2) {
      nightFactor = 1;
    } else if (h < 6.8) {
      nightFactor = 1 - (h - 5.5) / 1.3;
    } else if (h >= 17.5) {
      nightFactor = (h - 17.5) / 1.7;
    }
    return THREE.MathUtils.clamp(nightFactor, 0, 1);
  }

  private syncOsmSignNightIllumination(): void {
    if (!this.osmSignsBuild) return;
    this.osmSignsBuild.setNightIllumination(this.computeOsmNightFactor());
  }

  private syncAdaptiveHeadlights(
    micro: GeofencedMicroClimate | null,
    headlightsOn: boolean
  ): void {
    if (!this.playerCar) return;
    const seg = this.network.getSegment(this.playerState.segmentId);
    const isHillTerrain =
      seg.roadClass === 'hill_nahan' ||
      seg.roadClass === 'hill_myst' ||
      seg.id === 'pinjore_nh5' ||
      seg.id === 'himalayan_expy_dharampur' ||
      this.playerState.gps.elevationM >= 550;

    // Look ahead 18m along the road spline to estimate crest/dip slope change for headlight leveling
    const curSample = this.network.sampleAtS(this.playerState.segmentId, this.playerState.s);
    const aheadS = THREE.MathUtils.clamp(
      this.playerState.s + this.playerState.tripDirection * 18,
      0,
      seg.worldLength
    );
    const aheadSample = this.network.sampleAtS(this.playerState.segmentId, aheadS);
    const slopeNow = Math.asin(THREE.MathUtils.clamp(curSample.tangent.y * this.playerState.tripDirection, -0.5, 0.5));
    const slopeAhead = Math.asin(THREE.MathUtils.clamp(aheadSample.tangent.y * this.playerState.tripDirection, -0.5, 0.5));
    const roadSlopeDeltaRad = slopeAhead - slopeNow;

    const fogDensity =
      xb.core.scene.fog instanceof THREE.FogExp2 ? xb.core.scene.fog.density : 0.0003;
    const visibilityMeters =
      this.config.weatherMode === 'auto' && micro
        ? micro.visibilityMeters
        : this.config.weatherMode === 'winter'
          ? 140
          : this.config.weatherMode === 'monsoon'
            ? 620
            : 2400;
    const isAmbientDark =
      this.playerState.timeOfDayHours < 6.4 ||
      this.playerState.timeOfDayHours >= 18.0 ||
      this.config.timeOfDay === 'night' ||
      this.config.timeOfDay === 'dusk';

    const segT = this.playerState.s / Math.max(1, seg.worldLength);
    const inTunnel = Boolean(
      seg.tunnels?.some((tn) => segT >= tn.tStart && segT <= tn.tEnd)
    );
    const effectiveOn =
      headlightsOn || this.headlightBeamMode !== 'auto' || inTunnel;
    const hl = evaluateAdaptiveHeadlights({
      headlightsOn: effectiveOn,
      beamMode: this.headlightBeamMode,
      visibilityMeters,
      fogDensity,
      vehiclePitchRad: this.playerState.pitch,
      roadSlopeDeltaRad,
      speedKmh: this.playerState.speedKmh,
      isHillTerrain,
      isAmbientDark,
    });

    this.playerCar.headlightRigPivot.rotation.x = hl.pitchStabilizationRad;
    for (const lowSpot of this.playerCar.headlightSpots) {
      lowSpot.angle = hl.lowBeamAngleRad;
      lowSpot.distance = hl.lowBeamDistanceM;
      lowSpot.intensity = hl.lowBeamIntensity * 9.5;
    }
    for (const highSpot of this.playerCar.highBeamSpots) {
      highSpot.angle = hl.highBeamAngleRad;
      highSpot.distance = hl.highBeamDistanceM;
      highSpot.intensity = hl.highBeamIntensity * 9.5;
    }

    this.playerCar.headlightMat.emissiveIntensity =
      hl.activeBeam === 'high' ? 3.4 : hl.activeBeam === 'low' ? 2.15 : 1.0;

    const lightsVisible = hl.activeBeam !== 'off';
    const coneSpreadScale = isHillTerrain ? 1.24 : 1.05;
    const coneLengthScale = hl.activeBeam === 'high' ? 1.55 : 1.0;
    for (const cone of this.playerCar.headlightCones) {
      cone.visible = lightsVisible;
      cone.scale.set(coneSpreadScale, 1.0, coneLengthScale);
      const coneMat = cone.material as THREE.MeshBasicMaterial;
      const mistBoost = 1 + hl.fogDipFactor * 1.4;
      coneMat.opacity = THREE.MathUtils.clamp(
        (isAmbientDark ? 0.14 : 0.045) * mistBoost,
        0.02,
        0.24
      );
    }

    this.playerCar.headlightPool.visible = lightsVisible;
    this.playerCar.headlightPool.scale.set(
      isHillTerrain ? 1.28 : 1.08,
      1.0,
      hl.activeBeam === 'high' ? 1.52 : 1.04
    );
    const poolMat = this.playerCar.headlightPool.material as THREE.MeshBasicMaterial;
    poolMat.opacity = THREE.MathUtils.clamp(
      (isAmbientDark ? 0.68 : 0.24) * (1 - hl.fogDipFactor * 0.35),
      0.12,
      0.74
    );
  }

  private bindInputListeners(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleClearInputs);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);

    const canvas = xb.core.renderer?.domElement;
    if (canvas) {
      canvas.addEventListener('click', this.handleCanvasClick);
      canvas.addEventListener('pointerdown', this.handleCanvasPointerDown);
      canvas.addEventListener('wheel', this.handleCanvasWheel, { passive: true });
    }
  }

  private handleClearInputs = (): void => {
    this.keysHeld.clear();
    this.xrPinching = false;
    this.pointerDragging = false;
    this.trackpadSteerBias = 0;
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.handleClearInputs();
    }
  };

  private handlePointerLockChange = (): void => {
    const canvas = xb.core.renderer?.domElement;
    if (document.pointerLockElement !== canvas) {
      this.pointerJustUnlockedMs = performance.now();
      this.pointerDragging = false;
    }
  };

  private handleCanvasClick = (): void => {
    if (this.phase !== 'playing' || this.hud?.isTextInputFocused) return;
    if (document.pointerLockElement) return;
    const canvas = xb.core.renderer?.domElement as
      | (HTMLCanvasElement & { requestPointerLock?: () => Promise<void> | void })
      | undefined;
    if (!canvas?.requestPointerLock) return;
    try {
      const maybePromise = canvas.requestPointerLock();
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        void (maybePromise as Promise<void>).catch(() => {
          // Safe fallback: unlocked pointer dragging remains active
        });
      }
    } catch {
      // Safe fallback when pointer lock is unavailable (e.g. headless)
    }
  };

  private handleCanvasPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing' || this.hud?.isTextInputFocused) return;
    this.sound.unlock();
    this.pointerDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.phase !== 'playing' || this.hud?.isTextInputFocused) return;
    const canvas = xb.core.renderer?.domElement;
    const isLocked = Boolean(canvas && document.pointerLockElement === canvas);
    let dx = 0;
    let dy = 0;
    if (isLocked) {
      dx = e.movementX || 0;
      dy = e.movementY || 0;
    } else if (this.pointerDragging) {
      dx = e.clientX - this.lastPointerX;
      dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    } else {
      return;
    }
    if (dx === 0 && dy === 0) return;
    this.applyTouchpadLookDelta(dx, dy);
  };

  private handlePointerUp = (): void => {
    this.pointerDragging = false;
  };

  private handleCanvasWheel = (e: WheelEvent): void => {
    if (this.phase !== 'playing') return;
    this.chaseZoomScale = THREE.MathUtils.clamp(
      this.chaseZoomScale + e.deltaY * 0.0007,
      0.65,
      1.65
    );
  };

  private applyTouchpadLookDelta(dx: number, dy: number): void {
    this.lastPointerMoveMs = performance.now();
    this.cameraLookYaw = THREE.MathUtils.clamp(
      this.cameraLookYaw - dx * 0.0026,
      -0.95,
      0.95
    );
    this.cameraLookPitch = THREE.MathUtils.clamp(
      this.cameraLookPitch - dy * 0.002,
      -0.35,
      0.42
    );

    const keySteeringActive =
      this.keysHeld.has('KeyA') ||
      this.keysHeld.has('ArrowLeft') ||
      this.keysHeld.has('KeyD') ||
      this.keysHeld.has('ArrowRight');
    if (!keySteeringActive) {
      this.trackpadSteerBias = THREE.MathUtils.clamp(
        this.trackpadSteerBias + dx * 0.0045,
        -1,
        1
      );
    }
  }

  private exitPointerLockIfActive(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.hud?.isTextInputFocused) return;
    const code = e.code;
    this.keysHeld.add(code);

    if (this.phase === 'title' && (code === 'Enter' || code === 'Space')) {
      e.preventDefault();
      this.startDrive();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing') {
        if (
          code === 'Escape' &&
          performance.now() - this.pointerJustUnlockedMs < 350
        ) {
          return;
        }
        e.preventDefault();
        if (code === 'Escape' && this.hud.closeActiveSubModal()) {
          return;
        }
        this.pauseDrive();
        return;
      }
      if (this.phase === 'paused') {
        e.preventDefault();
        this.resumeDrive();
        return;
      }
    }

    if (code === 'KeyH' && e.shiftKey) {
      e.preventDefault();
      this.homeBaseModal?.toggle();
      return;
    }

    if (this.phase !== 'playing') return;

    if (this.footState.mode === 'on_foot') {
      if (code === 'KeyF') {
        e.preventDefault();
        this.exitFootMode();
        return;
      }
      if (code === 'KeyE') {
        e.preventDefault();
        this.interactFootMode();
        return;
      }
      if (code === 'KeyV') {
        e.preventDefault();
        this.footFirstPerson = !this.footFirstPerson;
        this.hud.showToast(
          this.footFirstPerson ? 'On foot · first person' : 'On foot · third person'
        );
        return;
      }
    }

    if (code === 'Slash' || e.key === '/') {
      e.preventDefault();
      this.hud.openCommandConsole('/');
      return;
    }

    if (code === 'KeyE') {
      this.toggleExploreMode();
    } else if (code === 'KeyB') {
      const st = this.sound.toggleStereo();
      this.hud.syncStereoState(st);
      this.hud.showToast(
        st.enabled ? 'Escape Stereo ON — 808 & Tumbi Groove' : 'Escape Stereo OFF'
      );
    } else if (code === 'KeyC') {
      this.spawnCar();
    } else if (code === 'KeyV') {
      this.cycleCamera();
    } else if (code === 'KeyH') {
      this.hud.toggleDock();
    } else if (code === 'KeyG' && e.shiftKey) {
      e.preventDefault();
      this.exitPointerLockIfActive();
      this.hud.openGarage('garage');
    } else if (code === 'KeyG') {
      this.hud.toggleAiDrawer();
    } else if (code === 'KeyM' && !e.shiftKey) {
      e.preventDefault();
      this.exitPointerLockIfActive();
      this.unifiedAtlas?.toggle();
    } else if (code === 'Tab') {
      e.preventDefault();
      const next: HudViewMode =
        this.hudViewMode === 'planning' ? 'driving' : 'planning';
      if (next === 'planning') {
        this.exitPointerLockIfActive();
        this.handleClearInputs();
      }
      this.hudViewMode = next;
      this.hud.setHudViewMode(next);
    } else if (code === 'KeyM' && e.shiftKey) {
      const muted = this.sound.toggleMute();
      this.hud.syncControls(
        this.trafficStates.length,
        this.config,
        this.cameraMode,
        muted
      );
    } else if (code === 'KeyF') {
      if (canExitVehicle(this.playerState.speedKmh)) {
        this.enterFootMode();
      } else {
        this.sound.unlock();
        this.sound.playHorn();
      }
    } else if (code === 'KeyL' && !e.shiftKey) {
      e.preventDefault();
      this.exitPointerLockIfActive();
      this.hud.toggleRouteDirectoryModal();
    } else if (code === 'KeyL' && e.shiftKey) {
      this.toggleSpeedLimit();
    } else if (code === 'KeyN' && e.shiftKey) {
      e.preventDefault();
      this.setNightShield(!this.nightShieldEnabled);
    } else if (code === 'KeyN') {
      const next: TimeOfDayMode =
        this.config.timeOfDay === 'night' ? 'day' : 'night';
      this.setTimeOfDayMode(next);
    } else if (code === 'KeyR') {
      this.reverseDirection();
    } else if (code === 'KeyU') {
      e.preventDefault();
      this.hud.toggleElevationModal();
    } else if (code === 'KeyI') {
      e.preventDefault();
      this.hud.toggleExperimentLabModal();
    } else if (code === 'KeyJ') {
      e.preventDefault();
      this.hud.toggleSaveJournalModal();
    } else if (code === 'KeyY') {
      e.preventDefault();
      this.hud.toggleTeleportModal();
    } else if (code === 'KeyX') {
      e.preventDefault();
      this.toggleVoiceAlerts();
    } else if (code === 'KeyO') {
      e.preventDefault();
      const st = this.sound.toggleWindowsDown();
      this.hud.syncStereoState(st);
      this.hud.showToast(
        st.windowsDown
          ? 'Windows Down — Mountain Wind & Canyon Echo'
          : 'Windows Up — Sealed Cabin Bass'
      );
    } else if (code === 'KeyK') {
      e.preventDefault();
      const order: HeadlightBeamMode[] = ['auto', 'low', 'high'];
      this.headlightBeamMode =
        order[(order.indexOf(this.headlightBeamMode) + 1) % order.length];
      this.syncAdaptiveHeadlights(this.currentMicroClimate, this.headlightsActive);
      const labels: Record<HeadlightBeamMode, string> = {
        auto: 'Headlights: Auto Terrain-Adaptive (Wide Hill Low / 275m Hwy High)',
        low: 'Headlights: Wide Low Beam (120–128° Curbs & Hairpins)',
        high: 'Headlights: Long-Range High Beam (275m+ Throw)',
      };
      this.hud.showToast(labels[this.headlightBeamMode]);
    } else if (code === 'KeyT') {
      const order: TimeOfDayMode[] = ['day', 'golden', 'dusk', 'night', 'dawn'];
      const next = order[(order.indexOf(this.config.timeOfDay) + 1) % order.length];
      this.setTimeOfDayMode(next);
    } else if (code === 'KeyQ') {
      e.preventDefault();
      this.toggleTrafficCamera();
    } else if (code === 'BracketLeft') {
      e.preventDefault();
      this.toggleTurnSignal('left');
    } else if (code === 'BracketRight') {
      e.preventDefault();
      this.toggleTurnSignal('right');
    } else if (code === 'Backslash') {
      e.preventDefault();
      this.toggleTurnSignal('hazard');
    } else if (code === 'KeyZ') {
      e.preventDefault();
      this.hud.toggleRouteStatsModal();
    } else if (code === 'Backquote') {
      e.preventDefault();
      this.hud.toggleTelemetry();
    } else if (code === 'Period') {
      e.preventDefault();
      this.toggleAutopilot();
    }
  };

  private toggleTurnSignal(requested: Exclude<TurnSignalMode, 'off'>): void {
    this.sound.unlock();
    const nowMs = performance.now();
    const nextMode = toggleTurnSignalMode(
      this.turnSignalState,
      requested,
      nowMs,
      this.playerState.segmentId
    );
    this.stepTurnSignalEffects(nowMs);
    const labels: Record<TurnSignalMode, string> = {
      off: 'Turn Signal OFF',
      left: 'Left Turn Signal ON ([)',
      right: 'Right Turn Signal ON (])',
      hazard: 'Hazard Flashers ON (\\)',
    };
    this.hud.showToast(labels[nextMode]);
  }

  private stepTurnSignalEffects(nowMs: number): void {
    const res = stepTurnSignalState(
      this.turnSignalState,
      nowMs,
      this.playerState.steerAngle,
      this.playerState.segmentId
    );
    if (res.tickEdge) {
      this.sound.playTurnIndicatorPulse(res.tickEdge === 'tick');
    }
    if (this.playerCar) {
      this.playerCar.leftIndicatorMat.emissiveIntensity = res.leftLit ? 3.2 : 0.08;
      this.playerCar.rightIndicatorMat.emissiveIntensity = res.rightLit ? 3.2 : 0.08;
    }
    if (
      this.lastSignalHudSync.mode !== this.turnSignalState.mode ||
      this.lastSignalHudSync.leftLit !== res.leftLit ||
      this.lastSignalHudSync.rightLit !== res.rightLit
    ) {
      this.lastSignalHudSync = {
        mode: this.turnSignalState.mode,
        leftLit: res.leftLit,
        rightLit: res.rightLit,
      };
      this.hud.setTurnSignalHudState(
        this.turnSignalState.mode,
        res.leftLit,
        res.rightLit
      );
    }
  }

  private toggleAmbientAudio(): void {
    const enabled = this.sound.toggleAmbient();
    this.hud.syncAmbientAudio(enabled);
    this.hud.showToast(
      enabled
        ? 'Spatial Ambient Audio Enabled (Wind / Hill Rain / Urban Traffic)'
        : 'Spatial Ambient Audio Muted'
    );
  }

  private toggleVoiceAlerts(): void {
    this.voiceAlertsEnabled = !this.voiceAlertsEnabled;
    if (!this.voiceAlertsEnabled && typeof window !== 'undefined') {
      try {
        window.speechSynthesis?.cancel?.();
      } catch {
        // ignore
      }
    }
    this.hud.syncVoiceAlerts(this.voiceAlertsEnabled);
    this.hud.showToast(
      this.voiceAlertsEnabled
        ? 'GPS Exit Voice Alerts Enabled'
        : 'GPS Exit Voice Alerts Muted (Visual Alerts Active)'
    );
  }

  private toggleExploreMode(): void {
    this.isExploring = !this.isExploring;
    const seg = this.network.getSegment(this.playerState.segmentId);
    this.hud.syncExploreMode(this.isExploring, seg.name);
    this.hud.setCameraMode(this.cameraMode, this.isExploring);
    this.hud.showToast(
      this.isExploring
        ? 'Stepped out of car · On-foot exploration mode'
        : 'Re-entered car · Drive safely'
    );
  }

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  onSelectStart(): void {
    this.xrPinching = true;
  }

  onSelectEnd(): void {
    this.xrPinching = false;
  }

  private resetAutoCalibration(): void {
    this.autoCalAccumulator = createAutoCalibrationAccumulator();
    this.autoCalModeLabel = null;
    this.autoCalApplied = false;
    this.config.steeringSensitivityScale = 1;
    this.hud?.setAutoCalibrationMode(null);
  }

  private startDrive(withAudio = true): void {
    if (withAudio) this.sound.unlock();
    this.handleClearInputs();
    this.resetAutoCalibration();
    this.phase = 'playing';
    this.beginTripClock();
    this.cameraInitialized = false;
    if (this.trafficStates.length === 0) {
      this.seedAmbientTraffic();
    }
    this.syncPlayerMesh();
    this.hud.setPhase('playing', this.playerState);
    if (this.activeUnifiedPlan) {
      const p = this.activeUnifiedPlan;
      this.hud.showToast(`Start: ${p.start.name} → ${p.end.name} (${p.roadKm} km)`);
    } else if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      const p = this.network.customPanPlan;
      this.hud.showToast(`Start: ${p.start.name} → ${p.end.name} (${p.roadKm} km)`);
    } else {
      this.hud.showToast('Start: White Building, Gurugram → SPR');
    }
  }

  private pauseDrive(): void {
    this.exitPointerLockIfActive();
    this.handleClearInputs();
    this.phase = 'paused';
    this.sound.updateEngine(0, false, false);
    this.sound.updateAmbient({
      roadClass: 'expressway',
      segmentId: this.playerState.segmentId,
      speedKmh: 0,
      weatherMode: this.config.weatherMode,
      elevationM: this.playerState.gps.elevationM,
      active: false,
    });
    this.hud.setPhase('paused', this.playerState);
  }

  private resumeDrive(): void {
    this.sound.unlock();
    this.handleClearInputs();
    this.phase = 'playing';
    this.hud.setPhase('playing', this.playerState);
  }

  private restartDrive(): void {
    this.roadsideSession = createRoadsideSession();
    this.cameraWarnedIds.clear();
    this.sound.unlock();
    this.handleClearInputs();
    this.resetAutoCalibration();
    this.cameraLookYaw = 0;
    this.cameraLookPitch = 0;
    this.lastTurnCueKey = '';
    this.lastCamCueKey = '';
    this.triggeredMilestones.clear();
    this.totalCollisionCount = 0;
    this.drivingClashes = [];
    this.gpsEmitter.reset();
    this.hud.showGpsExitAlert(null);
    this.clearCars();
    this.playerState = createInitialPlayerState(this.network);
    setTurnSignalMode(this.turnSignalState, 'off', performance.now(), this.playerState.segmentId);
    this.stepTurnSignalEffects(performance.now());
    this.ekf.reset(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      this.getPlayerYawRad()
    );
    this.activeDiscoveryEvent = null;
    this.dismissedDiscoveryIds.clear();
    this.hud.setDiscoveryEvent(null);
    this.seedAmbientTraffic();
    this.syncWeatherEnvironment(true);
    this.syncPlayerMesh();
    this.cameraInitialized = false;
    this.phase = 'playing';
    this.hud.setPhase('playing', this.playerState);
    this.hud.showToast('Restarted at White Building, Gurugram');
  }

  private returnToTitle(): void {
    this.exitPointerLockIfActive();
    this.handleClearInputs();
    this.phase = 'title';
    this.tripClock = { ...this.tripClock, active: false };
    this.tripWindowHud?.reset();
    setTurnSignalMode(this.turnSignalState, 'off', performance.now(), this.playerState.segmentId);
    this.stepTurnSignalEffects(performance.now());
    this.sound.updateEngine(0, false, false);
    this.sound.updateAmbient({
      roadClass: 'expressway',
      segmentId: this.playerState.segmentId,
      speedKmh: 0,
      weatherMode: this.config.weatherMode,
      elevationM: this.playerState.gps.elevationM,
      active: false,
    });
    this.hud.setPhase('title', this.playerState);
  }

  private keepExploringDestination(): void {
    this.playerState.keepExploring = true;
    this.phase = 'playing';
    this.hud.setPhase('playing', this.playerState);
    this.hud.showToast(
      this.playerState.destinationReached === 'white_building'
        ? 'Free roam around White Building, Sector 72 Gurugram'
        : this.playerState.destinationReached === 'pan_custom' && this.network.customPanPlan
          ? `Free roam around ${this.network.customPanPlan.end.name}, ${this.network.customPanPlan.end.state}`
          : 'Free roam around Tata Myst Villas, Clubhouse & Orchards'
    );
  }

  private reverseDirection(): void {
    this.sound.unlock();
    this.handleClearInputs();
    this.cameraLookYaw = 0;
    this.cameraLookPitch = 0;
    this.lastTurnCueKey = '';
    this.lastCamCueKey = '';
    this.gpsEmitter.reset();
    this.hud.showGpsExitAlert(null);
    reversePlayerDirection(this.network, this.playerState);
    setTurnSignalMode(this.turnSignalState, 'off', performance.now(), this.playerState.segmentId);
    this.stepTurnSignalEffects(performance.now());
    this.ekf.reset(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      this.getPlayerYawRad()
    );
    this.activeDiscoveryEvent = null;
    this.hud.setDiscoveryEvent(null);
    this.phase = 'playing';
    this.cameraInitialized = false;
    this.syncPlayerMesh();
    this.syncWeatherEnvironment(true);
    this.hud.setPhase('playing', this.playerState);
    this.hud.showToast(
      this.playerState.tripDirection === -1
        ? 'Turned around → Driving South to White Building, Gurugram'
        : 'Turned around → Driving North to Tata Myst, Kasauli'
    );
  }

  private addTrafficState(options?: SpawnTrafficOptions): void {
    const carState = spawnTrafficVehicle(
      this.network,
      this.playerState,
      this.nextTrafficId++,
      1.0,
      options
    );
    const tooClose = this.trafficStates.some(
      (existing) =>
        existing.segmentId === carState.segmentId &&
        Math.abs(existing.s - carState.s) < 16 &&
        Math.sign(existing.laneOffset) === Math.sign(carState.laneOffset)
    );
    if (tooClose) return;

    this.trafficStates.push(carState);
    const mesh = createTrafficCar(carState.colorHex, carState.kind, this.mats);
    mesh.position.copy(carState.worldPosition);
    mesh.quaternion.copy(carState.worldQuaternion);
    this.trafficMeshes.set(carState.id, mesh);
    this.add(mesh);
  }

  private seedAmbientTraffic(): void {
    const segId = this.playerState.segmentId;
    const isHill =
      segId === 'kumarhatti_nahan_joharji' ||
      segId === 'joharji_tata_myst' ||
      segId === 'kasauli_old_mall' ||
      segId === 'himalayan_expy_dharampur';

    if (isHill) {
      // Showcase realistic Himachal mountain encounters: oncoming Tata Ace + helmeted rider + uphill SUV
      this.addTrafficState({ kind: 'motorcycle', aheadMeters: 44, oncoming: true });
      this.addTrafficState({ kind: 'tata_ace', aheadMeters: 74, oncoming: true });
      this.addTrafficState({ kind: 'suv', aheadMeters: 105, oncoming: false });
      this.addTrafficState({ kind: 'hatch', aheadMeters: 145, oncoming: true });
      this.addTrafficState({ kind: 'sedan', aheadMeters: 185, oncoming: false });
    } else {
      const presets: SpawnTrafficOptions[] = [
        { kind: 'suv', aheadMeters: 52, oncoming: false },
        { kind: 'tata_ace', aheadMeters: 86, oncoming: false },
        { kind: 'sedan', aheadMeters: 118, oncoming: true },
        { kind: 'truck', aheadMeters: 150, oncoming: false },
        { kind: 'motorcycle', aheadMeters: 70, oncoming: true },
        { kind: 'hatch', aheadMeters: 190, oncoming: false },
        { kind: 'auto', aheadMeters: 132, oncoming: false },
      ];
      for (const preset of presets) {
        this.addTrafficState(preset);
      }
    }
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
  }

  private spawnCar(): void {
    const before = this.trafficStates.length;
    this.addTrafficState();
    if (this.trafficStates.length === before) {
      // Fallback spawn at wider spacing if slot overlapped
      this.addTrafficState({ aheadMeters: 75 + (this.nextTrafficId % 5) * 42 });
    }
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.showToast(
      `Spawned traffic vehicle (${this.trafficStates.length} on road)`
    );
  }

  private disposeTrafficGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const matsList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of matsList) {
          if (m && !this.sharedMatSet.has(m)) {
            m.dispose();
          }
        }
      }
    });
  }

  private clearCars(): void {
    for (const mesh of this.trafficMeshes.values()) {
      this.remove(mesh);
      this.disposeTrafficGroup(mesh);
    }
    this.trafficMeshes.clear();
    this.trafficStates = [];
    this.hud.syncControls(0, this.config, this.cameraMode, this.sound.isMuted);
  }

  private toggleSpeedLimit(): void {
    this.config.speedLimitEnforced = !this.config.speedLimitEnforced;
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.showToast(
      this.config.speedLimitEnforced
        ? 'Zone Speed Limits Enforced'
        : `Free Speed Mode (Max ${this.config.customMaxSpeedKmh} km/h)`
    );
  }

  private cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'hood', 'cockpit'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.cameraMode = next;
    this.cameraInitialized = false;
    this.syncPlayerMesh();
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.setCameraMode(next);
    this.updateFollowCamera(0.016);
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    if (!xb.core.renderer?.xr?.isPresenting) {
      xb.core.renderer?.render?.(xb.core.scene, xb.core.camera);
    }
    const camNames: Record<CameraMode, string> = {
      chase: 'Chase View',
      hood: 'Hood View',
      cockpit: 'RHD SUV Cockpit View',
    };
    this.hud.showToast(`Camera: ${camNames[next]}`);
  }

  private jumpToLandmark(segId: string, t: number, odoHint: number): void {
    this.handleClearInputs();
    this.clearCars();
    this.isExploring = false;
    this.hud.syncExploreMode(false);
    this.cameraLookYaw = 0;
    this.cameraLookPitch = 0;
    this.trackpadSteerBias = 0;
    this.lastTurnCueKey = '';
    this.lastCamCueKey = '';
    this.lastBiomeZone = '';
    if (odoHint < 2) {
      this.triggeredMilestones.clear();
    } else {
      const initialMilestone = evaluateAtmosphereMilestone(segId, this.playerState.gps.elevationM, odoHint);
      if (initialMilestone) {
        this.triggeredMilestones.add(initialMilestone.id);
      }
    }
    this.gpsEmitter.reset();
    this.hud.showGpsExitAlert(null);
    jumpPlayerToSegment(this.network, this.playerState, segId, t, odoHint);
    this.ekf.reset(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      this.getPlayerYawRad()
    );
    this.activeDiscoveryEvent = null;
    this.hud.setDiscoveryEvent(null);
    this.seedAmbientTraffic();
    this.syncWeatherEnvironment(true);
    this.syncMathAndWorldEvents(0, performance.now());
    this.syncPlayerMesh();
    this.cameraInitialized = false;
    this.phase = 'playing';
    this.hud.setPhase('playing', this.playerState);
    this.hud.setCameraMode(this.cameraMode, false);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.updateFollowCamera(0.016);
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.syncTurnNotification(false);
    this.renderImmediateFrame();
    const seg = this.network.getSegment(segId);
    this.hud.showToast(`Jumped to ${seg.name}`);
  }

  private teleportByQuery(rawQuery: string): {
    ok: boolean;
    id?: string;
    label?: string;
    message: string;
    km?: number;
    elevationM?: number;
  } {
    if (this.outwardTripsLocked()) {
      const message = 'All Good Things End · drive home before starting a new trip';
      this.hud.showToast(message);
      return { ok: false, message };
    }
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: 'Specify a destination (e.g. Gurugram, KMP, Sector 17, Dharampur, Tata Myst)',
      };
    }

    const norm = trimmed.toLowerCase();
    const pinMatch = this.savedMarkers.find((m) =>
      m.label.toLowerCase().includes(norm)
    );
    if (pinMatch) {
      this.jumpToLandmark(pinMatch.segmentId, 0.25, pinMatch.km);
      return {
        ok: true,
        id: pinMatch.id,
        label: pinMatch.label,
        message: `Teleported to saved pin: ${pinMatch.label}`,
        km: pinMatch.km,
        elevationM: pinMatch.elevationM,
      };
    }

    if (this.network.isCustomPanRoute) {
      const panMatch = norm.match(/\b(?:leg\s*)?([1-4])\b/);
      if (panMatch) {
        const segId = `pan_leg_${panMatch[1]}`;
        if (this.network.segments.has(segId)) {
          const odo = this.computeOdometerHint(segId, 0.15);
          this.jumpToLandmark(segId, 0.15, odo);
          return {
            ok: true,
            id: segId,
            label: this.network.getSegment(segId).name,
            message: `Teleported to ${this.network.getSegment(segId).name}`,
            km: odo,
            elevationM: Math.round(this.playerState.gps.elevationM),
          };
        }
      }
      if (/\b(start|origin)\b/.test(norm)) {
        this.scrubRouteProgress(0.01);
        return {
          ok: true,
          id: 'pan_leg_1',
          label: this.network.customPanPlan?.start.name ?? 'Origin',
          message: `Teleported to ${this.network.customPanPlan?.start.name ?? 'Origin'}`,
          km: 0,
          elevationM: Math.round(this.playerState.gps.elevationM),
        };
      }
      if (/\b(end|dest|destination|finish|arrival)\b/.test(norm)) {
        this.scrubRouteProgress(0.92);
        return {
          ok: true,
          id: 'pan_leg_4',
          label: this.network.customPanPlan?.end.name ?? 'Destination',
          message: `Teleported near ${this.network.customPanPlan?.end.name ?? 'Destination'}`,
          km: Math.round(this.playerState.odometerKm),
          elevationM: Math.round(this.playerState.gps.elevationM),
        };
      }
    }

    const resolved = resolveTeleportTarget(trimmed, this.network.segmentList);
    if (!resolved) {
      return {
        ok: false,
        message: this.network.isCustomPanRoute
          ? `Unknown place "${trimmed}". Try: leg 1, leg 2, leg 3, leg 4, start, or destination`
          : `Unknown place "${trimmed}". Try: primanti, kmp, sector 17, dharampur, kumarhatti, myst, narkanda`,
      };
    }

    if (
      resolved.kind !== 'checkpoint' &&
      !this.network.segments.has(
        resolved.kind === 'destination' ? resolved.destination.segmentId : resolved.segmentId
      )
    ) {
      return {
        ok: false,
        message: `Canonical landmark "${trimmed}" is outside the active custom Pan-India corridor. Use the Scrubber or Route Planner.`,
      };
    }

    if (resolved.kind === 'checkpoint') {
      const ok = this.continueSavedJourney();
      if (!ok) {
        return {
          ok: false,
          message: 'No saved checkpoint found yet — save one in Save [J] first.',
        };
      }
      return {
        ok: true,
        id: 'checkpoint',
        label: 'Saved Checkpoint',
        message: `Restored checkpoint at Km ${this.playerState.odometerKm.toFixed(1)}`,
        km: this.playerState.odometerKm,
        elevationM: Math.round(this.playerState.gps.elevationM),
      };
    }

    if (resolved.kind === 'destination') {
      const d = resolved.destination;
      this.jumpToLandmark(d.segmentId, d.t, d.odometerKmHint);
      return {
        ok: true,
        id: d.id,
        label: d.label,
        message: `Teleported to ${d.label}`,
        km: d.odometerKmHint,
        elevationM: d.elevationM,
      };
    }

    const odoHint = Math.round(computeRouteCumulativeKm(resolved.segmentId, 0.2));
    this.jumpToLandmark(resolved.segmentId, 0.2, odoHint);
    return {
      ok: true,
      id: resolved.segmentId,
      label: resolved.name,
      message: `Teleported to ${resolved.name}`,
      km: odoHint,
      elevationM: Math.round(this.playerState.gps.elevationM),
    };
  }

  private executeCommand(raw: string): CommandResult {
    const parsed = parseMinecraftCommand(raw);
    if (!parsed.success || !parsed.action) {
      return parsed;
    }

    const action = parsed.action;
    switch (action.type) {
      case 'tp': {
        const res = this.teleportByQuery(action.arg || 'white_building');
        return {
          success: res.ok,
          message: res.message,
        };
      }
      case 'time': {
        const rawTime =
          action.arg ??
          (action.value !== undefined ? String(action.value) : '1200');
        const hours = parseTimeCommandValue(rawTime);
        if (hours === null) {
          return {
            success: false,
            message: `Invalid time "${rawTime}". Try /time set 5pm, 1830, 22:00, or night`,
          };
        }
        this.playerState.timeOfDayHours = hours;
        this.rebaseTripClockTo(hours);
        const mode = timeHoursToPresetMode(hours);
        this.config.timeOfDay = mode;
        this.syncWeatherEnvironment(true);
        this.hud.syncControls(
          this.trafficStates.length,
          this.config,
          this.cameraMode,
          this.sound.isMuted
        );
        this.hud.updateLiveHud(
          performance.now(),
          this.playerState,
          this.trafficStates,
          true
        );
        this.renderImmediateFrame();
        return {
          success: true,
          message: `Clock set to ${formatClockAmPm(hours)} (${mode})`,
        };
      }
      case 'weather': {
        this.setWeatherMode(action.arg as WeatherMode);
        return parsed;
      }
      case 'speed': {
        const clamped = Math.round(Math.max(60, Math.min(180, action.value ?? 125)));
        this.config.customMaxSpeedKmh = clamped;
        if (clamped > 125) {
          this.config.speedLimitEnforced = false;
        }
        this.hud.syncControls(
          this.trafficStates.length,
          this.config,
          this.cameraMode,
          this.sound.isMuted
        );
        return {
          success: true,
          message: `Max speed set to ${clamped} km/h (${this.config.speedLimitEnforced ? 'Limit ON' : 'Free Speed'})`,
        };
      }
      case 'spawn': {
        const rawKind = (action.arg || 'suv').toLowerCase();
        const allowed: TrafficVehicleKind[] = [
          'suv',
          'sedan',
          'hatch',
          'truck',
          'motorcycle',
          'tata_ace',
          'auto',
        ];
        const kind: TrafficVehicleKind = allowed.includes(rawKind as TrafficVehicleKind)
          ? (rawKind as TrafficVehicleKind)
          : rawKind === 'bike'
            ? 'motorcycle'
            : rawKind === 'ace'
              ? 'tata_ace'
              : 'suv';
        this.addTrafficState({ kind, aheadMeters: 58, oncoming: false });
        this.hud.syncControls(
          this.trafficStates.length,
          this.config,
          this.cameraMode,
          this.sound.isMuted
        );
        return {
          success: true,
          message: `Spawned ${kind} ahead (${this.trafficStates.length} active)`,
        };
      }
      case 'clear': {
        this.clearCars();
        return parsed;
      }
      case 'climate': {
        if (action.arg === 'set_temp' && typeof action.value === 'number') {
          this.applyClimateAction({ type: 'set_temp', targetTempC: action.value });
        } else if (action.arg === 'defrost_on') {
          this.applyClimateAction({ type: 'defroster', enabled: true });
        } else if (action.arg === 'defrost_off') {
          this.applyClimateAction({ type: 'defroster', enabled: false });
        } else if (
          action.arg === 'cool' ||
          action.arg === 'heat' ||
          action.arg === 'auto' ||
          action.arg === 'off'
        ) {
          this.applyClimateAction({ type: 'set_mode', mode: action.arg });
        }
        return {
          success: true,
          message: `Cabin Climate: ${this.cabinClimate.lastCommandLabel}`,
        };
      }
      case 'nightshield': {
        const next =
          action.arg === 'on'
            ? true
            : action.arg === 'off'
              ? false
              : !this.nightShieldEnabled;
        this.setNightShield(next);
        return {
          success: true,
          message: `Night Shield OLED ${next ? 'ON' : 'OFF'}`,
        };
      }
      case 'help':
      default:
        return parsed;
    }
  }

  private readControls(): DriveControlsInput {
    const k = this.keysHeld;
    const keySteerActive =
      k.has('KeyA') || k.has('ArrowLeft') || k.has('KeyD') || k.has('ArrowRight');
    return {
      throttle: k.has('KeyW') || k.has('ArrowUp') || this.xrPinching,
      brake: k.has('KeyS') || k.has('ArrowDown'),
      steerLeft: k.has('KeyA') || k.has('ArrowLeft'),
      steerRight: k.has('KeyD') || k.has('ArrowRight'),
      handbrake: k.has('Space'),
      trackpadSteerBias: keySteerActive ? 0 : this.trackpadSteerBias,
      autopilot: Boolean(this.config.autopilot),
    };
  }

  /**
   * Active speed-camera governor: approaching an ANPR zone above the posted
   * limit cuts throttle and applies the brakes, mirroring the e-challan that
   * would otherwise be issued. Disabled when speed-limit enforcement is off.
   */
  private applyCameraGovernor(input: DriveControlsInput): DriveControlsInput {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const alert = findUpcomingSpeedCamera(
      this.network,
      {
        segmentId: this.playerState.segmentId,
        s: this.playerState.s,
        tripDirection: this.playerState.tripDirection,
        steeredDirection: input.steerLeft ? 'left' : input.steerRight ? 'right' : 'straight',
        speedKmh: this.playerState.speedKmh,
        paceScale: seg.simSpeedScale ?? 1,
      },
      240
    );
    if (!alert) return input;
    const governor = computeCameraGovernor({
      distanceM: alert.distanceM,
      speedKmh: this.playerState.speedKmh,
      limitKmh: alert.speedLimitKmh ?? seg.speedLimitKmh,
      enabled: this.config.speedLimitEnforced,
    });
    if (!governor.active || !governor.brake) return input;
    return { ...input, throttle: false, brake: true };
  }

  private environmentQuality(): {
    terrainDetail: number;
    particleScale: number;
    foliageDensity: number;
    rainParticles: number;
  } {
    const budget = this.frameGovernor?.budget;
    return {
      terrainDetail: budget?.terrainDetail ?? 1,
      particleScale: budget ? Math.min(1, budget.rainParticles / 1800) : 1,
      foliageDensity: budget?.foliageDensity ?? 1,
      rainParticles: budget?.rainParticles ?? 1800,
    };
  }

  /**
   * Feeds real frame time to the governor and applies the smoothed render
   * scale at most twice a second (avoids resize thrash). Tier budgets are
   * applied at world-build time; the PID trims DPR inside the tier live.
   */
  private updateFrameGovernor(frameMs: number, nowMs: number): void {
    if (!this.frameGovernor) return;
    const sample = this.frameGovernor.sample(frameMs);
    if (sample.changed && nowMs - this.lastGovernorApplyMs > 500) {
      const renderer = xb.core.renderer as THREE.WebGLRenderer | undefined;
      if (renderer) renderer.setPixelRatio(sample.pixelRatio);
      this.lastGovernorApplyMs = nowMs;
    }
    if (this.expeditionHud && nowMs - this.lastGovernorHudMs > 300) {
      this.lastGovernorHudMs = nowMs;
      this.expeditionHud.updateQuality(sample);
    }
  }

  update(): void {
    const nowMs = performance.now();
    const wallDeltaMs = nowMs - this.lastClockMs;
    if (wallDeltaMs > 0 && wallDeltaMs < 10000) {
      this.frameDeltaSamplesMs.push(wallDeltaMs);
      if (this.frameDeltaSamplesMs.length > 30) {
        this.frameDeltaSamplesMs.shift();
      }
    }
    const rawDt = Math.min(wallDeltaMs / 1000, 0.05);
    this.lastClockMs = nowMs;
    this.updateFrameGovernor(wallDeltaMs, nowMs);

    this.mats.streamUniforms.uTime.value += rawDt;
    const anchorPos =
      this.routeDebugCameraOverride && xb.core?.camera
        ? xb.core.camera.position
        : this.playerState.worldPosition;
    this.worldEnv.updateDynamic(
      rawDt,
      anchorPos,
      this.config.weatherMode,
      this.currentMicroClimate,
      this.playerState.speedKmh,
      this.getPlayerYawRad()
    );

    if (this.phase === 'title') {
      this.positionTitleCamera(rawDt);
      return;
    }

    if (this.phase !== 'playing') {
      return;
    }

    const onFoot = this.footState.mode === 'on_foot';
    const input = onFoot
      ? FOOT_DRIVE_INPUT
      : this.applyCameraGovernor(this.readControls());
    if (onFoot) this.stepFootMode(rawDt, nowMs);
    const stepRes = stepPlayerVehicle(
      this.network,
      this.playerState,
      input,
      this.config,
      rawDt,
      {
        staticColliders: this.staticColliders,
        traffic: this.trafficStates,
      }
    );
    const road = this.network.getSegment(this.playerState.segmentId);
    const roadSample = this.network.sampleAtS(road.id, this.playerState.s);
    const atStop = road.features.some((feature) =>
      (feature.kind === 'dhaba' || feature.kind === 'rest_stop') &&
      Math.abs(feature.t * road.worldLength - this.playerState.s) < 16
    );
    if (stepPitService(this.roadsideSession, atStop, this.playerState.speedKmh, rawDt)) {
      this.playerState.fuelUsedLiters = 0;
      this.playerState.brakeTempC = 35;
      this.hud.showToast('Dhaba service complete · tank refilled · brakes cooled');
    }
    const trafficProximity = this.trafficStates.filter((car) => car.segmentId === road.id).map((car) => {
      const delta = car.worldPosition.clone().sub(this.playerState.worldPosition);
      return { id: car.id, longitudinalM: delta.dot(roadSample.tangent), lateralM: delta.dot(roadSample.right) };
    });
    const bonus = stepNearMiss(this.roadsideSession, trafficProximity, this.playerState.speedKmh, Boolean(stepRes.collision?.collided), nowMs);
    if (bonus) this.hud.showToast(`Close pass +${bonus} · ${this.roadsideSession.nearMisses} clean passes`);
    if (stepRes.collision?.collided) {
      this.sound.playCollisionScrape(stepRes.collision.impactIntensity);
      if (nowMs - this.lastAnalyticsCollisionMs > 900) {
        this.lastAnalyticsCollisionMs = nowMs;
        this.totalCollisionCount += 1;
        this.drivingClashes.push({
          kind: stepRes.collision.colliderKind ?? 'unknown',
          severity: Math.max(0, Math.min(1, stepRes.collision.impactIntensity)),
        });
        if (this.drivingClashes.length > 64) this.drivingClashes.shift();
      }
      if (
        stepRes.collision.impactIntensity > 0.35 &&
        nowMs - this.lastCollisionToastMs > 2200
      ) {
        this.lastCollisionToastMs = nowMs;
        const label =
          stepRes.collision.colliderKind === 'traffic'
            ? 'Traffic Contact'
            : stepRes.collision.colliderKind === 'pier'
              ? 'Bridge Pier'
              : stepRes.collision.colliderKind === 'toll_island'
                ? 'Toll Island'
                : stepRes.collision.colliderKind === 'retaining_wall'
                  ? 'Rock / Compound Wall'
                  : stepRes.collision.colliderKind === 'building'
                    ? 'Estate Structure'
                    : stepRes.collision.colliderKind === 'median'
                      ? 'Median Barrier'
                      : 'Guardrail Scrape';
        this.hud.showToast(`Collision: ${label}`);
      }
    }

    stepSilentAdaptation(this.adaptationTracker, {
      speedKmh: this.playerState.speedKmh,
      speedLimitKmh: this.playerState.activeZoneLimitKmh,
      gradientPct: this.playerState.gradientPct,
      brakeActive: input.brake || input.handbrake,
      absSteerAngleRad: Math.abs(this.playerState.steerAngle),
      dt: rawDt,
    });
    if (this.autoCalModeLabel === null) {
      stepAutoCalibrationAccumulator(
        this.autoCalAccumulator,
        {
          speedKmh: Math.abs(this.playerState.speedKmh),
          brakeActive: input.brake || input.handbrake,
          absSteerAngleRad: Math.abs(this.playerState.steerAngle),
        },
        rawDt
      );
      if (this.autoCalAccumulator.elapsedSeconds >= 25) {
        const label = autoCalibrationModeFromAccumulator(this.autoCalAccumulator);
        this.autoCalModeLabel = label;
        this.autoCalApplied = true;
        this.config.steeringSensitivityScale = label === 'MODE: APEX FLOW' ? 1.12 : 0.92;
        this.hud.setAutoCalibrationMode(label);
      }
    }
    stepTrafficVehicles(
      this.network,
      this.trafficStates,
      this.config,
      rawDt,
      this.playerState
    );

    // Decay touchpad steering bias cleanly & softly re-center look when driving hands-off
    if (input.steerLeft || input.steerRight) {
      this.trackpadSteerBias = 0;
    } else {
      this.trackpadSteerBias *= Math.exp(-3.6 * rawDt);
      if (Math.abs(this.trackpadSteerBias) < 0.005) this.trackpadSteerBias = 0;
    }
    if (
      !this.pointerDragging &&
      !document.pointerLockElement &&
      nowMs - this.lastPointerMoveMs > 1200 &&
      Math.abs(this.playerState.speedKmh) > 12
    ) {
      const relax = Math.exp(-1.2 * rawDt);
      this.cameraLookYaw *= relax;
      this.cameraLookPitch *= relax;
    }

    this.syncWeatherEnvironment(false);
    this.syncAdaptiveHeadlights(this.currentMicroClimate, this.headlightsActive);
    const outsideTempC =
      this.config.weatherMode === 'auto' && this.currentMicroClimate
        ? this.currentMicroClimate.outsideTempC
        : THREE.MathUtils.clamp(34 - Math.max(0, this.playerState.gps.elevationM - 216) * 0.0065, 8, 36);
    const brakeActive = input.brake || input.handbrake;
    this.stepExpeditionSystems(rawDt, nowMs, brakeActive);
    this.stepTripLife(rawDt, nowMs);
    this.brakeTempC = this.playerState.brakeTempC;
    this.syncMathAndWorldEvents(rawDt, nowMs);
    this.cabinClimate = stepCabinClimateState(
      this.cabinClimate,
      outsideTempC,
      this.playerState.dewIntensity,
      rawDt
    );
    this.hud.syncCabinClimate(this.cabinClimate);
    const activeSeg = this.network.getSegment(this.playerState.segmentId);
    const bassEnergy = this.sound.getBassEnergy();
    this.hud.setBassEnergy(bassEnergy);
    const roadRoughness =
      Math.min(1, Math.abs(this.playerState.speedKmh) / 110) *
      (activeSeg.roadClass.startsWith('hill') ? 0.55 : 0.25);
    this.syncPlayerMesh(brakeActive, nowMs, bassEnergy, roadRoughness);
    this.syncTrafficMeshes();
    const newPreset = timeHoursToPresetMode(this.playerState.timeOfDayHours);
    if (newPreset !== this.config.timeOfDay) {
      this.config.timeOfDay = newPreset;
      this.hud.syncControls(
        this.trafficStates.length,
        this.config,
        this.cameraMode,
        this.sound.isMuted
      );
    }
    const activeSegT = this.playerState.s / Math.max(1, activeSeg.worldLength);
    const inTunnel = Boolean(
      activeSeg.tunnels?.some((tn) => activeSegT >= tn.tStart && activeSegT <= tn.tEnd)
    );
    const paceScale = activeSeg.simSpeedScale ?? 1;
    const autoRaining =
      this.config.weatherMode === 'auto' && Boolean(this.currentMicroClimate?.isRaining);
    const isWetEngine = this.config.weatherMode === 'monsoon' || autoRaining;
    this.sound.updateEngine(
      this.playerState.speedKmh,
      true,
      isWetEngine,
      this.playerState.engineLoad,
      this.playerState.gradientPct
    );
    this.stepTurnSignalEffects(nowMs);
    this.sound.updateAmbient({
      roadClass: activeSeg.roadClass,
      segmentId: activeSeg.id,
      speedKmh: this.playerState.speedKmh,
      weatherMode: this.config.weatherMode,
      elevationM: this.playerState.gps.elevationM,
      active: true,
      timeSec: nowMs * 0.001,
      inTunnel,
      rainIntensityOverride:
        this.config.weatherMode === 'auto'
          ? this.currentMicroClimate?.rainIntensity ?? 0
          : this.config.weatherMode === 'live'
            ? this.liveWeatherOverride?.rainIntensity
            : undefined,
    });

    const gpsAlert = this.gpsEmitter.evaluate(
      this.playerState.gps,
      this.playerState.speedKmh,
      this.playerState.segmentId,
      paceScale
    );
    if (gpsAlert) {
      this.hud.showGpsExitAlert(gpsAlert);
      if (speakGpsExitAlert(gpsAlert, this.voiceAlertsEnabled)) {
        this.lastVoiceGuidanceMs = nowMs;
      }
    }
    this.syncTurnNotification(true, nowMs);

    const atmosphereMilestone = evaluateAtmosphereMilestone(
      activeSeg.id,
      this.playerState.gps.elevationM,
      this.playerState.odometerKm
    );

    if (stepRes.hitTollName) {
      this.sound.playTollChime();
      this.hud.showToast(`FASTag Toll: ${stepRes.hitTollName}`);
    } else if (stepRes.hitBreakerName) {
      this.sound.playBump(true);
      this.hud.showToast(`Speed Breaker: ${stepRes.hitBreakerName}`);
    } else if (stepRes.hitBounceName) {
      this.sound.playBump(false);
    } else if (stepRes.hitDhabaOrStopName) {
      this.hud.showToast(`${stepRes.hitDhabaOrStopName} · stop here for fuel and brake cooling`);
    } else if (stepRes.enteredSegmentName) {
      this.hud.showToast(`Entering ${stepRes.enteredSegmentName}`);
    } else if (
      atmosphereMilestone &&
      !this.triggeredMilestones.has(atmosphereMilestone.id) &&
      this.playerState.odometerKm > 1 &&
      Math.abs(this.playerState.speedKmh) > 5
    ) {
      this.triggeredMilestones.add(atmosphereMilestone.id);
      this.hud.showToast(`${atmosphereMilestone.title} · ${atmosphereMilestone.subtitle}`);
    }

    if (stepRes.arrivedNow && !this.playerState.keepExploring) {
      this.exitPointerLockIfActive();
      this.sound.playArrivalFanfare();
      this.sound.updateEngine(0, false, false);
      this.sound.updateAmbient({
        roadClass: activeSeg.roadClass,
        segmentId: activeSeg.id,
        speedKmh: 0,
        weatherMode: this.config.weatherMode,
        elevationM: this.playerState.gps.elevationM,
        active: false,
      });
      this.phase = 'gameover';
      this.hud.setPhase('gameover', this.playerState);
      return;
    }

    if (this.trafficCamActive) {
      this.updateTrafficSimulationCamera(rawDt);
    } else {
      this.updateFollowCamera(rawDt);
    }
    this.updateWorldProgressAndAutosave(nowMs);
    this.syncExpeditionHud(nowMs);
    this.hud.updateLiveHud(nowMs, this.playerState, this.trafficStates);
  }

  /**
   * Lazily mounts the Expedition Command HUD (Pareto planner, GNC/atmosphere,
   * traffic, POMDP scouting and summit stages) and feeds it live GNC telemetry.
   * The scenario is computed in the background on first mount, so this adds no
   * per-frame engine cost.
   */
  private syncExpeditionHud(nowMs: number): void {
    if (!this.expeditionHud) {
      const host = document.getElementById('game-ui') ?? document.body;
      const segment = this.network.getSegment(this.playerState.segmentId);
      const samples = segment?.samples ?? [];
      const elevationSamplesM = samples.map((sample) => sample.position.y);
      const spacingM =
        samples.length > 1 ? Math.max(20, segment!.worldLength / (samples.length - 1)) : 120;
      this.expeditionHud = new ExpeditionCommandHud(host, {
        seed: 2026,
        altitudeM: this.playerState.gps.elevationM,
        elevationSamplesM,
        spacingM,
        weatherMode: this.config.weatherMode,
        timeOfDayHours: this.playerState.timeOfDayHours,
        // Engines are computed only when the console is opened: no background
        // TDCH/HJB/terrain work competing with the drive or the boot.
        autoCompute: false,
        initialQuality: this.frameGovernor?.snapshot(),
        onQualityModeChange: (mode) => {
          const snapshot = this.frameGovernor?.setMode(mode);
          if (snapshot) this.expeditionHud?.updateQuality(snapshot);
        },
        store: new ExpeditionStore({
          namespace: 'ncr_expedition',
          replicaId: `drive-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
    }
    const sample = this.network.sampleAtS(this.playerState.segmentId, this.playerState.s);
    const speedMs = Math.abs(this.playerState.speedKmh) / 3.6;
    const kappa = Math.abs(sample?.kappa ?? 0);
    const quaternion = this.playerState.worldQuaternion;
    const yaw = Math.atan2(
      2 * (quaternion.w * quaternion.y + quaternion.x * quaternion.z),
      1 - 2 * (quaternion.y * quaternion.y + quaternion.z * quaternion.z)
    );
    const headingDeg =
      Math.abs(this.playerState.speedKmh) > 2
        ? headingDegFromDirection(this.playerState.velocityVec.x, this.playerState.velocityVec.z)
        : ((-yaw * 180) / Math.PI + 360) % 360;
    this.expeditionHud.update(
      {
        speedKmh: this.playerState.speedKmh,
        altitudeM: this.playerState.gps.elevationM,
        headingDeg,
        gradePct: this.playerState.gradientPct,
        brakeTempC: this.playerState.brakeTempC,
        lateralG: (speedMs * speedMs * kappa) / 9.81,
      },
      nowMs
    );
  }

  private resolveCurrentTrafficCameraPose(): TrafficCameraPose {
    const idx =
      ((this.trafficCamIndex % HIGHWAY_TRAFFIC_CAMERAS.length) +
        HIGHWAY_TRAFFIC_CAMERAS.length) %
      HIGHWAY_TRAFFIC_CAMERAS.length;
    if (!this.legacyWorldVisible && this.osmRoadBuild && this.loadedOsmRoute) {
      const osmPose = computeOsmTrafficCameraPose(
        idx,
        this.osmRoadBuild.paths,
        this.loadedOsmRoute
      );
      if (osmPose) return osmPose;
    }
    const spec = HIGHWAY_TRAFFIC_CAMERAS[idx];
    if (!this.network.segments.has(spec.segmentId)) {
      const seg = this.network.segmentList[idx % this.network.segmentList.length];
      const sp = this.network.sampleAtS(seg.id, seg.worldLength * 0.5);
      const gps = this.network.getGpsAtPosition(seg.id, 0.5);
      const camPos = sp.position.clone().addScaledVector(sp.right, 11).add(new THREE.Vector3(0, 7.5, 0));
      const lookTarget = sp.position.clone().addScaledVector(sp.tangent, 28);
      return {
        id: spec.id,
        code: spec.code,
        label: seg.name,
        highwayTag: this.network.customPanPlan?.corridorHeadline ?? 'PAN-INDIA NH',
        segmentId: seg.id,
        s: seg.worldLength * 0.5,
        kmMark: this.computeOdometerHint(seg.id, 0.5),
        elevationM: gps.elevationM,
        position: { x: camPos.x, y: camPos.y, z: camPos.z },
        lookAt: { x: lookTarget.x, y: lookTarget.y, z: lookTarget.z },
        nearbyVehicleCount: this.trafficStates.length,
        avgFlowKmh: 76,
        trackedVehicleId: null,
      };
    }
    return computeTrafficCameraPose(
      spec,
      this.network,
      this.trafficStates
    );
  }

  private seedTrafficNearCamera(index: number): void {
    if (!this.legacyWorldVisible) return;
    const spec =
      HIGHWAY_TRAFFIC_CAMERAS[
        ((index % HIGHWAY_TRAFFIC_CAMERAS.length) +
          HIGHWAY_TRAFFIC_CAMERAS.length) %
          HIGHWAY_TRAFFIC_CAMERAS.length
      ];
    if (!this.network.segments.has(spec.segmentId)) return;
    const seg = this.network.getSegment(spec.segmentId);
    const camS = Math.max(20, Math.min(seg.worldLength - 20, spec.t * seg.worldLength));
    const nearCount = this.trafficStates.filter(
      (c) => c.segmentId === spec.segmentId && Math.abs(c.s - camS) < 160
    ).length;
    if (nearCount >= 3) return;

    const anchor: PlayerVehicleState = {
      ...this.playerState,
      segmentId: spec.segmentId,
      s: Math.max(15, camS - 72),
      tripDirection: 1,
    };
    const presets: SpawnTrafficOptions[] = [
      { kind: 'suv', aheadMeters: 28, oncoming: false },
      { kind: 'truck', aheadMeters: 62, oncoming: true },
      { kind: 'sedan', aheadMeters: 95, oncoming: false },
    ];
    for (const preset of presets) {
      const carState = spawnTrafficVehicle(
        this.network,
        anchor,
        this.nextTrafficId++,
        1.0,
        preset
      );
      const tooClose = this.trafficStates.some(
        (existing) =>
          existing.segmentId === carState.segmentId &&
          Math.abs(existing.s - carState.s) < 15 &&
          Math.sign(existing.laneOffset) === Math.sign(carState.laneOffset)
      );
      if (tooClose) continue;
      this.trafficStates.push(carState);
      const mesh = createTrafficCar(carState.colorHex, carState.kind, this.mats);
      mesh.position.copy(carState.worldPosition);
      mesh.quaternion.copy(carState.worldQuaternion);
      this.trafficMeshes.set(carState.id, mesh);
      this.add(mesh);
    }
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
  }

  private toggleTrafficCamera(): void {
    this.trafficCamActive = !this.trafficCamActive;
    if (this.trafficCamActive) {
      this.exitPointerLockIfActive();
      this.routeDebugCameraOverride = false;
      this.trafficCamInitialized = false;
      this.seedTrafficNearCamera(this.trafficCamIndex);
      this.trafficCamPose = this.resolveCurrentTrafficCameraPose();
      this.syncPlayerMesh();
      this.syncWeatherEnvironment(true);
      this.updateTrafficSimulationCamera(0.016);
      this.renderImmediateFrame();
      this.hud.showToast(
        `Live Traffic Camera ${this.trafficCamPose.code}: ${this.trafficCamPose.label}`
      );
    } else {
      this.trafficCamPose = null;
      this.trafficCamInitialized = false;
      this.cameraInitialized = false;
      this.syncPlayerMesh();
      this.syncWeatherEnvironment(true);
      this.updateFollowCamera(0.016);
      this.hud.setTrafficCameraHudState(false, this.trafficCamIndex, null);
      this.renderImmediateFrame();
      this.hud.showToast('Returned to Player Vehicle Camera');
    }
  }

  private selectTrafficCamera(index: number): void {
    const count = HIGHWAY_TRAFFIC_CAMERAS.length;
    this.trafficCamIndex = ((index % count) + count) % count;
    if (!this.trafficCamActive) {
      this.trafficCamActive = true;
      this.exitPointerLockIfActive();
    }
    this.routeDebugCameraOverride = false;
    this.trafficCamInitialized = false;
    this.seedTrafficNearCamera(this.trafficCamIndex);
    this.trafficCamPose = this.resolveCurrentTrafficCameraPose();
    this.syncPlayerMesh();
    this.syncWeatherEnvironment(true);
    this.updateTrafficSimulationCamera(0.016);
    this.renderImmediateFrame();
    this.hud.showToast(
      `Switched to ${this.trafficCamPose.code} (${this.trafficCamPose.label})`
    );
  }

  private stepTrafficCamera(delta: number): void {
    this.selectTrafficCamera(this.trafficCamIndex + delta);
  }

  private updateTrafficSimulationCamera(dt: number): void {
    if (xb.core.renderer?.xr?.isPresenting) return;
    const pose = this.resolveCurrentTrafficCameraPose();
    this.trafficCamPose = pose;
    this.hud.setTrafficCameraHudState(true, this.trafficCamIndex, pose);

    const cam = xb.core.camera;
    _camDesiredPos.set(pose.position.x, pose.position.y, pose.position.z);
    _camDesiredLook.set(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);

    if (!this.trafficCamInitialized) {
      cam.position.copy(_camDesiredPos);
      _curLook.copy(_camDesiredLook);
      cam.lookAt(_curLook);
      this.trafficCamInitialized = true;
    } else {
      const lookLambda = 1 - Math.exp(-5.5 * Math.max(dt, 0.016));
      cam.position.copy(_camDesiredPos);
      _curLook.lerp(_camDesiredLook, lookLambda);
      cam.lookAt(_curLook);
    }
    if (Math.abs(cam.fov - 56) > 0.1) {
      cam.fov += (56 - cam.fov) * (1 - Math.exp(-8 * Math.max(dt, 0.016)));
      cam.updateProjectionMatrix();
    }
  }

  private syncTurnNotification(withAudio: boolean, nowMs = performance.now()): void {
    const steeredDirection =
      this.playerState.steerAngle < -0.14
        ? 'left'
        : this.playerState.steerAngle > 0.14
          ? 'right'
          : 'straight';
    const activeSeg = this.network.getSegment(this.playerState.segmentId);
    const turnInput = {
      segmentId: this.playerState.segmentId,
      s: this.playerState.s,
      tripDirection: this.playerState.tripDirection,
      steeredDirection: steeredDirection as 'straight' | 'left' | 'right',
      speedKmh: this.playerState.speedKmh,
      paceScale: activeSeg.simSpeedScale ?? 1,
    };
    const turnAlert = evaluateNextTurnNotification(this.network, turnInput);
    const camLookaheadM = Math.min(
      MINIMAP_JUNCTION_CONFIG.speedCameraThresholdM,
      Math.round(360 * Math.max(1, Math.min(2.2, activeSeg.simSpeedScale ?? 1)))
    );
    const speedCamAlert = findUpcomingSpeedCamera(
      this.network,
      turnInput,
      camLookaheadM
    );

    this.hud.updateNextTurnBanner(turnAlert, speedCamAlert);

    if (speedCamAlert) {
      // Stakes warning before the camera: exactly what the pass would cost.
      const governor = computeCameraGovernor({
        distanceM: speedCamAlert.distanceM,
        speedKmh: this.playerState.speedKmh,
        limitKmh: speedCamAlert.speedLimitKmh ?? activeSeg.speedLimitKmh,
        enabled: this.config.speedLimitEnforced,
      });
      if (governor.warning && !this.cameraWarnedIds.has(speedCamAlert.id)) {
        this.cameraWarnedIds.add(speedCamAlert.id);
        this.hud.showToast(`${governor.warning} · auto-braking engaged`);
      }
      // Real consequences at the camera: e-challan + streak reset when over the
      // limit, XP bonus for a clean pass. Each camera counts once per trip.
      if (speedCamAlert.distanceM <= 70) {
        const outcome = evaluateSpeedCameraPass(
          this.driverScore,
          speedCamAlert.id,
          this.playerState.speedKmh,
          speedCamAlert.speedLimitKmh ?? activeSeg.speedLimitKmh
        );
        this.driverScore = outcome.state;
        if (outcome.event !== 'none') {
          this.gameplayStore.set('driver_score', this.driverScore);
          if (withAudio) this.hud.showToast(outcome.message);
        }
      }
      const overspeedChime = shouldPlaySpeedCameraChime(speedCamAlert);
      const camCueKey = `${speedCamAlert.id}:${speedCamAlert.urgency}:${overspeedChime}`;
      if (camCueKey !== this.lastCamCueKey) {
        this.lastCamCueKey = camCueKey;
        if (withAudio && turnAlert?.kind !== 'speed_camera' && overspeedChime) {
          this.sound.playSpeedCameraAlert(true);
          if (speedCamAlert.voiceText) {
            if (speakTurnVoiceGuidance(speedCamAlert.voiceText, this.voiceAlertsEnabled, 'urgent')) {
              this.lastVoiceGuidanceMs = nowMs;
            }
          }
        }
      }
    } else {
      this.lastCamCueKey = '';
    }

    if (turnAlert) {
      const overspeedChime =
        turnAlert.kind === 'speed_camera' && shouldPlaySpeedCameraChime(turnAlert);
      const cueKey = `${turnAlert.id}:${turnAlert.urgency}:${overspeedChime}`;
      if (cueKey !== this.lastTurnCueKey) {
        this.lastTurnCueKey = cueKey;
        if (withAudio) {
          if (turnAlert.kind === 'speed_camera') {
            if (overspeedChime) {
              this.sound.playSpeedCameraAlert(true);
            }
          } else {
            this.sound.playNextTurnCue(turnAlert.kind, turnAlert.urgency);
          }
          const isUrgentVoice =
            overspeedChime ||
            (turnAlert.urgency === 'imminent' && turnAlert.kind === 'switchback');
          const shouldSpeak =
            Boolean(turnAlert.voiceText) &&
            (turnAlert.kind !== 'speed_camera' || overspeedChime);
          if (
            shouldSpeak &&
            turnAlert.voiceText &&
            (isUrgentVoice || nowMs - this.lastVoiceGuidanceMs > 4200)
          ) {
            if (
              speakTurnVoiceGuidance(
                turnAlert.voiceText,
                this.voiceAlertsEnabled,
                isUrgentVoice ? 'urgent' : 'normal'
              )
            ) {
              this.lastVoiceGuidanceMs = nowMs;
            }
          }
        }
      }
    } else {
      this.lastTurnCueKey = '';
    }
  }

  private syncPlayerMesh(
    braking = false,
    nowMs = performance.now(),
    bassEnergy = 0,
    roadRoughness = 0
  ): void {
    this.playerCar.group.position.copy(this.playerState.worldPosition);
    this.playerCar.group.quaternion.copy(this.playerState.worldQuaternion);

    for (const wheel of this.playerCar.wheels) {
      wheel.rotation.x = -this.playerState.wheelSpin;
    }
    for (const pivot of this.playerCar.frontPivots) {
      pivot.rotation.y = -this.playerState.steerAngle;
    }
    this.playerCar.brakeLights.emissiveIntensity = braking ? 2.4 : 0.7;

    if (this.xrDashCard && this.xrDashText) {
      const showDash =
        Boolean(xb.core.renderer?.xr?.isPresenting) &&
        this.cameraMode !== 'cockpit';
      this.xrDashCard.visible = showDash;
      if (showDash) {
        const seg = this.network.getSegment(this.playerState.segmentId);
        this.xrDashText.text = `${seg.name.slice(0, 16)} · ${Math.round(this.playerState.speedKmh)} km/h · ${formatClockAmPm(this.playerState.timeOfDayHours)}`;
      }
    }

    if (this.cockpit) {
      const seg = this.network.getSegment(this.playerState.segmentId);
      const isHill =
        seg.roadClass === 'hill_nahan' ||
        seg.roadClass === 'hill_myst' ||
        seg.id === 'himalayan_expy_dharampur';
      const hasTrafficBehind = this.trafficStates.some((car) => {
        if (car.segmentId !== this.playerState.segmentId) return false;
        const relS = (car.s - this.playerState.s) * this.playerState.tripDirection;
        return relS < -3 && relS > -130;
      });
      const isXrPresenting = Boolean(xb.core.renderer?.xr?.isPresenting);
      const liveIsRaining =
        (this.config.weatherMode === 'auto' && Boolean(this.currentMicroClimate?.isRaining)) ||
        (this.config.weatherMode === 'live' && Boolean(this.liveWeatherOverride?.isRaining));
      const liveMist =
        (this.config.weatherMode === 'auto' &&
          Boolean(this.currentMicroClimate && this.currentMicroClimate.visibilityMeters <= 480)) ||
        (this.config.weatherMode === 'live' &&
          Boolean(this.liveWeatherOverride && this.liveWeatherOverride.mistBandStrength > 0.5));
      const effectiveCameraMode = this.trafficCamActive ? 'chase' : this.cameraMode;
      if (this.playerCar.bikeRider) {
        this.playerCar.bikeRider.visible = effectiveCameraMode !== 'cockpit';
      }
      updatePlayerCockpit(
        this.cockpit,
        effectiveCameraMode,
        xb.core.renderer as THREE.WebGLRenderer,
        xb.core.scene,
        this.playerCar.group,
        this.playerCar.exteriorCabinMeshes,
        this.playerState,
        seg.name,
        this.playerState.timeOfDayHours,
        this.config.weatherMode,
        this.headlightsActive || this.headlightBeamMode !== 'auto',
        isHill,
        hasTrafficBehind,
        nowMs,
        isXrPresenting,
        liveIsRaining,
        liveMist,
        roadRoughness,
        bassEnergy,
        this.cabinClimate.defrostProgress
      );
    }
  }

  private syncTrafficMeshes(): void {
    for (const car of this.trafficStates) {
      const mesh = this.trafficMeshes.get(car.id);
      if (mesh) {
        mesh.position.copy(car.worldPosition);
        mesh.quaternion.copy(car.worldQuaternion);
      }
    }
  }

  private positionTitleCamera(dt: number): void {
    this.titleOrbitAngle += dt * 0.14;
    const cam = xb.core.camera;
    if (this.network.isCustomPanRoute && this.network.segmentList.length > 0) {
      const seg = this.network.segmentList[0];
      const n = seg.samples.length;
      if (n > 2) {
        const p = seg.samples[Math.floor(n * 0.05)];
        const ahead = seg.samples[Math.floor(n * 0.32)];
        const side = 14 + Math.sin(this.titleOrbitAngle) * 6;
        const back = 18;
        cam.position.set(
          p.position.x + p.right.x * side - p.tangent.x * back,
          p.position.y + 11 + Math.cos(this.titleOrbitAngle) * 2.0,
          p.position.z + p.right.z * side - p.tangent.z * back
        );
        cam.lookAt(ahead.position.x, ahead.position.y + 3.5, ahead.position.z);
        return;
      }
    }
    const cx = 22 + Math.sin(this.titleOrbitAngle) * 8;
    const cz = 24 + Math.cos(this.titleOrbitAngle) * 6;
    cam.position.set(cx, 13, cz);
    cam.lookAt(-44, 10, -24);
  }

  private updateFollowCamera(dt: number): void {
    if (this.footState.mode === 'on_foot') {
      this.updateFootCamera(dt);
      return;
    }
    if (
      this.routeDebugCameraOverride ||
      this.trafficCamActive ||
      xb.core.renderer?.xr?.isPresenting
    ) {
      return;
    }
    const cam = xb.core.camera;

    if (this.cameraMode === 'chase') {
      _camOffset.set(0, 3.6 * this.chaseZoomScale, 8.6 * this.chaseZoomScale);
      _lookOffset.set(0, 1.5, -22);
      if (Math.abs(this.cameraLookYaw) > 0.001 || Math.abs(this.cameraLookPitch) > 0.001) {
        _camOffset.applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.cameraLookYaw * 0.55);
        _camOffset.y = Math.max(1.4, _camOffset.y - Math.sin(this.cameraLookPitch) * 2.2);
        _lookDirVec.copy(_lookOffset).sub(_camOffset);
        _lookEuler.set(this.cameraLookPitch, this.cameraLookYaw, 0, 'YXZ');
        _lookDirVec.applyEuler(_lookEuler);
        _lookOffset.copy(_camOffset).add(_lookDirVec);
      }
    } else if (this.cameraMode === 'hood') {
      _camOffset.set(0, 1.55, -0.4);
      _lookOffset.set(0, 1.35, -30);
      if (Math.abs(this.cameraLookYaw) > 0.001 || Math.abs(this.cameraLookPitch) > 0.001) {
        _lookDirVec.copy(_lookOffset).sub(_camOffset);
        _lookEuler.set(this.cameraLookPitch, this.cameraLookYaw, 0, 'YXZ');
        _lookDirVec.applyEuler(_lookEuler);
        _lookOffset.copy(_camOffset).add(_lookDirVec);
      }
    } else {
      // RHD driver eye framed over slim hood cowl with clear forward road horizon
      const camCfg = COCKPIT_VISUAL_CONFIG.camera;
      const cockpitProfile = getVehicleCockpitProfile(this.config.vehicleId);
      _camOffset.set(
        camCfg.offset.x + cockpitProfile.cameraX,
        camCfg.offset.y + cockpitProfile.cameraY,
        camCfg.offset.z + cockpitProfile.cameraZ
      );
      _lookOffset.set(
        camCfg.lookAt.x + cockpitProfile.cameraX,
        camCfg.lookAt.y + cockpitProfile.cameraY * 0.5,
        camCfg.lookAt.z
      );
      if (Math.abs(this.cameraLookYaw) > 0.001 || Math.abs(this.cameraLookPitch) > 0.001) {
        _lookDirVec.copy(_lookOffset).sub(_camOffset);
        _lookEuler.set(this.cameraLookPitch, this.cameraLookYaw, 0, 'YXZ');
        _lookDirVec.applyEuler(_lookEuler);
        _lookOffset.copy(_camOffset).add(_lookDirVec);
      }
    }

    _camDesiredPos
      .copy(_camOffset)
      .applyQuaternion(this.playerState.worldQuaternion)
      .add(this.playerState.worldPosition);
    _camDesiredLook
      .copy(_lookOffset)
      .applyQuaternion(this.playerState.worldQuaternion)
      .add(this.playerState.worldPosition);

    const escapeProgress = THREE.MathUtils.clamp(
      (Math.max(0, this.playerState.gps.elevationM - 240) / 700) * 0.7 +
        (Math.min(120, this.playerState.odometerKm) / 120) * 0.3,
      0,
      1
    );
    const cockpitBaseFov = THREE.MathUtils.lerp(62, 72, escapeProgress);
    const chaseBaseFov = THREE.MathUtils.lerp(68, 76, escapeProgress);
    const autoCalFovBias = this.autoCalApplied
      ? this.autoCalModeLabel === 'MODE: APEX FLOW'
        ? 2.5
        : -1.5
      : 0;
    const targetFov =
      (this.cameraMode === 'cockpit'
        ? cockpitBaseFov + Math.min(2.5, Math.abs(this.playerState.speedKmh) / 60)
        : chaseBaseFov + Math.min(12, (Math.abs(this.playerState.speedKmh) / 125) * 12)) +
      autoCalFovBias;

    if (!this.cameraInitialized) {
      cam.position.copy(_camDesiredPos);
      _curLook.copy(_camDesiredLook);
      this.camPosVel.set(0, 0, 0);
      this.camLookVel.set(0, 0, 0);
      this.camFovVel = 0;
      cam.lookAt(_curLook);
      if (Math.abs(cam.fov - targetFov) > 0.05) {
        cam.fov = targetFov;
        cam.updateProjectionMatrix();
      }
      this.cameraInitialized = true;
    } else if (this.cameraMode === 'chase') {
      // Critically damped harmonic oscillator (zeta = 1) eliminates overshoot and abrupt snap
      stepCriticallyDampedVec3(cam.position, _camDesiredPos, this.camPosVel, 9.6, dt);
      stepCriticallyDampedVec3(_curLook, _camDesiredLook, this.camLookVel, 12.8, dt);
      cam.lookAt(_curLook);
    } else {
      // Rigidly mount driver-eye cockpit & hood cameras so cabin framing never lags behind at speed
      cam.position.copy(_camDesiredPos);
      _curLook.copy(_camDesiredLook);
      this.camPosVel.set(0, 0, 0);
      this.camLookVel.set(0, 0, 0);
      cam.lookAt(_curLook);
    }

    if (Math.abs(cam.fov - targetFov) > 0.03 || Math.abs(this.camFovVel) > 0.05) {
      const fovStep = stepCriticallyDampedScalar(cam.fov, targetFov, this.camFovVel, 7.2, dt);
      cam.fov = fovStep.value;
      this.camFovVel = fovStep.velocity;
      cam.updateProjectionMatrix();
    }
  }

  dispose(): void {
    this.exitPointerLockIfActive();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleClearInputs);
    document.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChange
    );
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    const canvas = xb.core.renderer?.domElement;
    if (canvas) {
      canvas.removeEventListener('click', this.handleCanvasClick);
      canvas.removeEventListener('pointerdown', this.handleCanvasPointerDown);
      canvas.removeEventListener('wheel', this.handleCanvasWheel);
    }
    this.clearCars();
    if (typeof window !== 'undefined') {
      try {
        window.speechSynthesis?.cancel?.();
      } catch {
        // ignore
      }
    }
    this.osmPropsBuild?.dispose();
    this.osmSignsBuild?.dispose();
    this.osmTerrainBuild?.dispose();
    this.osmRoadBuild?.dispose();
    this.routeDebugView?.dispose();
    this.cockpit?.dispose();
    this.hud?.dispose();
    this.sound?.dispose();
    this.worldEnv?.dispose();
    this.mats?.dispose();
  }

  private rebuildPlayerCockpit(vehicleId: PlayerVehicleId): void {
    if (!this.cockpit) return;
    this.playerCar.group.remove(this.cockpit.group);
    this.cockpit.dispose();
    this.cockpit = createPlayerCockpit(this.mats, this.isSoftwareGl, vehicleId);
    this.playerCar.group.add(this.cockpit.group);
  }

  private getCoordsSnapshot(): WorldCoordinateSnapshot {
    const pos = this.playerState.worldPosition;
    const chunk = computeWorldChunk(pos.x, pos.z);
    return {
      lat: this.playerState.gps.lat,
      lon: this.playerState.gps.lon,
      elevationM: Math.round(this.playerState.gps.elevationM),
      worldX: pos.x,
      worldY: pos.y,
      worldZ: pos.z,
      chunkX: chunk.chunkX,
      chunkZ: chunk.chunkZ,
    };
  }

  private buildSavePayload(): JourneySaveState {
    const fuelPct = computeFuelRemainingPct(this.playerState.fuelUsedLiters);
    return {
      version: 1,
      savedAtIso: new Date().toISOString(),
      segmentId: this.playerState.segmentId,
      s: this.playerState.s,
      tripDirection: this.playerState.tripDirection,
      lateralOffset: this.playerState.laneOffset,
      speedKmh: this.playerState.speedKmh,
      fuelPct,
      evBatteryPct: this.evBatteryPct,
      odometerKm: this.playerState.odometerKm,
      aerialKm: this.playerState.aerialKm,
      timeOfDayHours: this.playerState.timeOfDayHours,
      weatherMode: this.config.weatherMode,
      season: this.config.season ?? 'auto',
      weatherSeed: this.config.weatherSeed ?? 137,
      destinationId: this.config.destinationId ?? 'kasauli_ridge',
      hillVisibility: this.config.hillVisibility,
      coords: this.getCoordsSnapshot(),
      discoveredWaypoints: Array.from(this.discoveredWaypoints),
      savedMarkers: [...this.savedMarkers],
      journalEntries: [...this.journalEntries],
    };
  }

  private saveCheckpointNow(): JourneySaveState | null {
    if (typeof window === 'undefined') return null;
    const payload = this.buildSavePayload();
    writeJourneyToStorage(this.journeyStorage, payload);
    this.lastAutosaveMs = performance.now();
    return payload;
  }

  private continueSavedJourney(): boolean {
    if (typeof window === 'undefined') return false;
    const saved = loadJourneyFromStorage(this.journeyStorage);
    if (!saved) return false;

    const seg = this.network.segments.get(saved.segmentId);
    const targetSegId = seg ? saved.segmentId : 'spr_gurugram';
    const segLen = Math.max(1, this.network.getSegment(targetSegId).worldLength);
    const t = THREE.MathUtils.clamp(saved.s / segLen, 0, 1);

    this.clearCars();
    this.cameraLookYaw = 0;
    this.cameraLookPitch = 0;
    this.lastTurnCueKey = '';
    this.lastCamCueKey = '';
    this.gpsEmitter.reset();
    this.hud.showGpsExitAlert(null);

    jumpPlayerToSegment(
      this.network,
      this.playerState,
      targetSegId,
      t,
      saved.odometerKm
    );
    this.ekf.reset(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      this.getPlayerYawRad()
    );
    this.playerState.tripDirection = saved.tripDirection;
    this.playerState.laneOffset = saved.lateralOffset;
    this.playerState.odometerKm = saved.odometerKm;
    this.playerState.aerialKm = saved.aerialKm;
    this.playerState.timeOfDayHours = saved.timeOfDayHours;
    this.evBatteryPct = saved.evBatteryPct;
    this.config.weatherMode = saved.weatherMode;
    this.config.season = saved.season ?? 'auto';
    this.config.weatherSeed = saved.weatherSeed ?? 137;
    this.config.destinationId = saved.destinationId ?? 'kasauli_ridge';
    this.config.hillVisibility = saved.hillVisibility;
    this.config.timeOfDay = timeHoursToPresetMode(saved.timeOfDayHours);
    this.discoveredWaypoints = new Set(saved.discoveredWaypoints);
    this.savedMarkers = [...saved.savedMarkers];
    this.journalEntries = [...saved.journalEntries];

    this.seedAmbientTraffic();
    this.syncWeatherEnvironment(true);
    this.syncPlayerMesh();
    this.cameraInitialized = false;
    this.phase = 'playing';
    this.hud.setPhase('playing', this.playerState);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.updateFollowCamera(0.016);
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    this.hud.showToast(
      `Restored Checkpoint · Km ${saved.odometerKm.toFixed(1)} · Chunk (${saved.coords.chunkX}, ${saved.coords.chunkZ})`
    );
    return true;
  }

  private clearSavedCheckpoint(): void {
    if (typeof window !== 'undefined') {
      clearJourneyStorage(this.journeyStorage);
    }
    this.savedMarkers = [];
    this.journalEntries = [];
    this.discoveredWaypoints = new Set(['gurugram_start']);
  }

  private addSavedPinMarker(
    label: string,
    overrideTarget?: {
      segmentId: string;
      km: number;
      lat: number;
      lon: number;
      elevationM: number;
    }
  ): SavedPinMarker {
    const marker: SavedPinMarker = {
      id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      segmentId: overrideTarget?.segmentId ?? this.playerState.segmentId,
      km: overrideTarget?.km ?? Number(this.playerState.odometerKm.toFixed(1)),
      lat: overrideTarget?.lat ?? this.playerState.gps.lat,
      lon: overrideTarget?.lon ?? this.playerState.gps.lon,
      elevationM: Math.round(overrideTarget?.elevationM ?? this.playerState.gps.elevationM),
      createdIso: new Date().toISOString(),
    };
    this.savedMarkers.unshift(marker);
    if (this.savedMarkers.length > 24) this.savedMarkers.pop();
    this.saveCheckpointNow();
    return marker;
  }

  private deleteSavedPinMarker(id: string): void {
    this.savedMarkers = this.savedMarkers.filter((m) => m.id !== id);
    this.saveCheckpointNow();
  }

  private captureJournalPhotoDataUrl(): string | undefined {
    try {
      const canvas = xb.core.renderer?.domElement;
      if (!canvas) return undefined;
      this.renderImmediateFrame();
      const tmp = document.createElement('canvas');
      tmp.width = 320;
      tmp.height = 180;
      const ctx = tmp.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
      return tmp.toDataURL('image/jpeg', 0.72);
    } catch {
      return undefined;
    }
  }

  private addJournalEntry(
    title: string,
    note: string,
    capturePhoto: boolean
  ): JournalEntry {
    const weatherLabel =
      this.currentMicroClimate?.conditionLabel ?? this.config.weatherMode.toUpperCase();
    const entry: JournalEntry = {
      id: `jr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      note,
      km: Number(this.playerState.odometerKm.toFixed(1)),
      lat: this.playerState.gps.lat,
      lon: this.playerState.gps.lon,
      elevationM: Math.round(this.playerState.gps.elevationM),
      weatherLabel,
      createdIso: new Date().toISOString(),
      photoDataUrl: capturePhoto ? this.captureJournalPhotoDataUrl() : undefined,
    };
    this.journalEntries.unshift(entry);
    if (this.journalEntries.length > 16) this.journalEntries.pop();
    this.saveCheckpointNow();
    return entry;
  }

  private applyExperimentScenario(id: ExperimentId): void {
    const sc = EXPERIMENT_SCENARIOS.find((s) => s.id === id);
    if (!sc) return;

    if (!this.experimentBaseline) {
      this.experimentBaseline = {
        weatherMode: this.config.weatherMode,
        season: this.config.season ?? 'auto',
        destinationId: this.config.destinationId ?? 'kasauli_ridge',
        timeOfDay: this.config.timeOfDay,
        timeOfDayHours: this.playerState.timeOfDayHours,
        hillVisibility: this.config.hillVisibility,
        speedLimitEnforced: this.config.speedLimitEnforced,
        customMaxSpeedKmh: this.config.customMaxSpeedKmh,
      };
    }
    this.activeExperimentId = id;

    if (sc.weatherMode) this.config.weatherMode = sc.weatherMode;
    if (sc.hillVisibility) this.config.hillVisibility = sc.hillVisibility;
    if (sc.timeOfDay) {
      this.config.timeOfDay = sc.timeOfDay;
      this.playerState.timeOfDayHours = presetModeToTimeHours(sc.timeOfDay);
    }
    if (id === 'zirakpur_jam_remix') {
      this.jumpToLandmark('chandigarh_madhya_marg', 0.35, 342);
    } else if (id === 'chandigarh_to_kmp_vista') {
      this.jumpToLandmark('chandigarh_jan_marg', 0.35, 339);
    } else if (id === 'kumarhatti_monsoon' && this.playerState.odometerKm < 365) {
      this.jumpToLandmark('kumarhatti_nahan_joharji', 0.14, 382);
    } else if (id === 'kasauli_night' && this.playerState.odometerKm < 370) {
      this.jumpToLandmark('kumarhatti_nahan_joharji', 0.25, 384);
    }

    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    this.hud.showToast(`Experiment Active: ${sc.title}`);
  }

  private revertExperimentScenario(): void {
    if (!this.experimentBaseline) {
      this.activeExperimentId = null;
      return;
    }
    const base = this.experimentBaseline;
    this.config.weatherMode = base.weatherMode;
    this.config.season = base.season;
    this.config.destinationId = base.destinationId;
    this.config.timeOfDay = base.timeOfDay;
    this.playerState.timeOfDayHours = base.timeOfDayHours;
    this.config.hillVisibility = base.hillVisibility;
    this.config.speedLimitEnforced = base.speedLimitEnforced;
    this.config.customMaxSpeedKmh = base.customMaxSpeedKmh;
    this.experimentBaseline = null;
    this.activeExperimentId = null;

    this.syncWeatherEnvironment(true);
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );
    this.hud.refreshPlanningHubIfOpen();
    this.hud.updateLiveHud(
      performance.now(),
      this.playerState,
      this.trafficStates,
      true
    );
    this.renderImmediateFrame();
    this.hud.showToast('Reverted to Baseline World Settings');
  }

  private updateWorldProgressAndAutosave(nowMs: number): void {
    // Track EV SoC estimate inversely with climb + distance for live audit
    const climbFraction = THREE.MathUtils.clamp(
      (this.playerState.gps.elevationM - 225) / 1335,
      0,
      1
    );
    const distFraction = THREE.MathUtils.clamp(this.playerState.odometerKm / 400, 0, 1);
    this.evBatteryPct = Math.max(
      14,
      Math.round(92 - distFraction * 44 - climbFraction * 20)
    );

    for (const wp of CORRIDOR_WAYPOINT_CATALOG) {
      if (
        !this.discoveredWaypoints.has(wp.id) &&
        Math.abs(this.playerState.odometerKm - wp.km) <= 2.8
      ) {
        this.discoveredWaypoints.add(wp.id);
      }
    }

    if (nowMs - this.lastAutosaveMs >= 10000) {
      this.saveCheckpointNow();
    }
  }

  private syncMathAndWorldEvents(rawDt: number, nowMs: number): void {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const t = THREE.MathUtils.clamp(
      this.playerState.s / Math.max(1, seg.worldLength),
      0,
      1
    );

    const evt = HUD_FEATURE_FLAGS.showExperimentalWidgets
      ? evaluateActiveWorldEvent(
          this.playerState.segmentId,
          t,
          this.playerState.gps.elevationM,
          this.playerState.gps.lat,
          this.playerState.gps.lon,
          this.dismissedDiscoveryIds
        )
      : null;
    if (evt?.id !== this.activeDiscoveryEvent?.id) {
      this.activeDiscoveryEvent = evt;
      this.hud.setDiscoveryEvent(evt);
    }

    const isRaining =
      this.config.weatherMode === 'monsoon' ||
      (this.config.weatherMode === 'auto' && Boolean(this.currentMicroClimate?.isRaining)) ||
      (this.config.weatherMode === 'live' && Boolean(this.liveWeatherOverride?.isRaining));
    const visMeters =
      this.config.weatherMode === 'auto' && this.currentMicroClimate
        ? this.currentMicroClimate.visibilityMeters
        : this.config.weatherMode === 'winter'
          ? 140
          : this.config.weatherMode === 'monsoon'
            ? 620
            : 2400;
    this.playerState.dewIntensity = computeWindshieldDewIntensity(
      this.playerState.gps.elevationM,
      visMeters,
      isRaining,
      evt?.dewBoost ?? 0
    );

    // Step Extended Kalman Filter localization smoothly alongside road spline + GPS
    const speedMs = this.playerState.speedKmh / 3.6;
    const yaw = this.getPlayerYawRad();
    this.ekf.predict(rawDt, 0, 0, 0);
    const isHill = this.playerState.gps.elevationM >= 600;
    this.ekf.updateFromSplineAndGps(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      -Math.sin(yaw) * speedMs,
      0,
      -Math.cos(yaw) * speedMs,
      yaw,
      isHill ? 0.52 : 0.25
    );

    // Step Mathematical Telemetry Engine (strictly monotonic s(t), W(t), piecewise climb, asymptotic curves)
    this.routeMathState = stepRouteMathInspector(this.routeMathState, {
      dt: rawDt,
      elapsedSec: this.playerState.elapsedSeconds,
      speedKmh: this.playerState.speedKmh,
      brakeLoad: this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 0.8 : 0.08,
      engineLoad: this.playerState.engineLoad,
      brakeTempC: this.brakeTempC,
      curvatureAbs: Math.abs(this.playerState.steerAngle) * 0.14,
      realElevationM: this.playerState.gps.elevationM,
      pitStopRecovering: nowMs < this.pitStopRecoverUntilMs,
    });

    // Gentle Bayesian passive learning from driving style every ~6 seconds
    if (nowMs - this.lastBayesianSampleMs > 6000 && Math.abs(this.playerState.speedKmh) > 12) {
      this.lastBayesianSampleMs = nowMs;
      if (this.playerState.speedKmh >= 92 && !isHill) {
        this.bayesianPrefs = updateBayesianPreference(this.bayesianPrefs, 'pace', true, 0.25);
      } else if (Math.abs(this.playerState.gradientPct) >= 4.0) {
        this.bayesianPrefs = updateBayesianPreference(this.bayesianPrefs, 'challenge', true, 0.25);
      } else if (this.playerState.dewIntensity >= 0.2) {
        this.bayesianPrefs = updateBayesianPreference(this.bayesianPrefs, 'atmosphere', true, 0.25);
      }
    }
  }

  private cycleHudMode(): HudViewMode {
    this.hudViewMode = getNextHudViewMode(this.hudViewMode);
    if (this.hudViewMode === 'planning') {
      this.exitPointerLockIfActive();
      this.handleClearInputs();
    }
    this.hud.setHudViewMode(this.hudViewMode);
    const desc: Record<HudViewMode, string> = {
      driving: 'HUD: Driving (Clean edges + contextual nav)',
      planning: 'HUD: Planning Hub (Destinations, Season, Directory & Maps)',
      photo: 'HUD: Photo (All overlays hidden)',
    };
    this.hud.showToast(desc[this.hudViewMode]);
    return this.hudViewMode;
  }

  private getUpcomingDestinations(): DestinationEstimate[] {
    const seg = this.network.getSegment(this.playerState.segmentId);
    const t = THREE.MathUtils.clamp(
      this.playerState.s / Math.max(1, seg.worldLength),
      0,
      1
    );
    const corridorKm = this.computeOdometerHint(this.playerState.segmentId, t);
    return this.network.computeUpcomingDestinations(
      corridorKm,
      this.playerState.gps.elevationM,
      this.playerState.gps,
      Math.max(48, Math.abs(this.playerState.speedKmh) || 68),
      this.playerState.segmentId
    );
  }

  private rateDiscoveryEvent(eventId: string, liked: boolean): PersonalizedRecommendation {
    const evt =
      this.activeDiscoveryEvent?.id === eventId ? this.activeDiscoveryEvent : null;
    const dim = evt?.traitDimension ?? 'discovery';
    this.bayesianPrefs = updateBayesianPreference(this.bayesianPrefs, dim, liked, 1.2);
    this.dismissedDiscoveryIds.add(eventId);
    if (this.activeDiscoveryEvent?.id === eventId) {
      this.activeDiscoveryEvent = null;
      this.hud.setDiscoveryEvent(null);
    }
    const rec = buildPersonalizedRecommendation(this.bayesianPrefs);
    this.hud.showToast(
      liked
        ? `Noted! ${rec.headline}`
        : `Adjusted route profile (${rec.headline})`
    );
    return rec;
  }

  private dismissDiscoveryEvent(eventId: string): void {
    this.dismissedDiscoveryIds.add(eventId);
    if (this.activeDiscoveryEvent?.id === eventId) {
      this.activeDiscoveryEvent = null;
      this.hud.setDiscoveryEvent(null);
    }
  }

  private exploreDiscoveryEvent(eventId: string): void {
    const evt =
      this.activeDiscoveryEvent?.id === eventId ? this.activeDiscoveryEvent : null;
    if (evt) {
      this.bayesianPrefs = updateBayesianPreference(
        this.bayesianPrefs,
        evt.traitDimension,
        true,
        0.9
      );
    }
    if (!this.isExploring) {
      this.toggleExploreMode();
    }
  }

  private captureDiscoveryPhoto(eventId: string): JournalEntry | null {
    const evt =
      this.activeDiscoveryEvent?.id === eventId ? this.activeDiscoveryEvent : null;
    if (evt) {
      this.bayesianPrefs = updateBayesianPreference(
        this.bayesianPrefs,
        evt.traitDimension,
        true,
        0.8
      );
    }
    const title = evt ? `${evt.icon} ${evt.title}` : `Road Stop @ Km ${this.playerState.odometerKm.toFixed(1)}`;
    const note = evt?.subtitle ?? 'Captured mountain viewpoint along NH-5 corridor.';
    const entry = this.addJournalEntry(title, note, true);
    this.hud.showToast(`Saved to Photo Journal: ${evt?.title ?? 'Snapshot'}`);
    return entry;
  }

  private solveAStarCorridor(priority: RoutePriorityPreset): AStarResult | null {
    if (this.activeUnifiedPlan && this.activeUnifiedPlan.segments.length > 1) {
      const first = this.activeUnifiedPlan.segments[0].id;
      const last = this.activeUnifiedPlan.segments[this.activeUnifiedPlan.segments.length - 1].id;
      return this.network.solveAStarCorridorRoute(first, last, priority);
    }
    if (this.network.isCustomPanRoute) {
      const startSeg = this.network.segments.has(this.playerState.segmentId)
        ? this.playerState.segmentId
        : 'pan_leg_1';
      return this.network.solveAStarCorridorRoute(startSeg, 'pan_leg_4', priority);
    }
    const startSeg = this.network.segments.has(this.playerState.segmentId)
      ? this.playerState.segmentId
      : 'spr_gurugram';
    const goalSeg =
      startSeg === 'nh5_narkanda' ? 'nh5_narkanda' : 'kasauli_old_mall';
    return this.network.solveAStarCorridorRoute(startSeg, goalSeg, priority);
  }

  private computeOdometerHint(segId: string, t: number): number {
    if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      return Number(
        (this.network.getPanProgressAt(segId, t) * this.network.customPanPlan.roadKm).toFixed(1)
      );
    }
    return computeRouteCumulativeKm(segId, t);
  }

  private setActivePanRoute(
    startId: string,
    endId: string,
    targetMinutes = 7,
    autoStart = false,
    route?: GeographicRoute
  ): CustomPanRoutePlan {
    const basePlan = computePanRouteSummary(startId, endId, targetMinutes);
    const plan = route ? applyGeographicRoute(basePlan, route) : basePlan;
    this.activePanStartId = plan.start.id;
    this.activePanEndId = plan.end.id;
    this.activePanMinutes = plan.targetMinutes;

    // One-map path: both cities live in the detailed world, so keep the
    // existing RouteNetwork and drive its canonical segment path instead of
    // disposing the world and building a separate four-leg map.
    const unified = resolveUnifiedPanRoute(plan, this.network);
    if (unified) {
      const wasTitle = this.phase === 'title';
      this.activeUnifiedPlan = unified.plan;
      this.network.archiveActivePanLegs();
      this.network.setActivePanPlan(null);
      this.network.setActiveUnifiedPlan(unified.plan);
      if (unified.destinationId) this.config.destinationId = unified.destinationId;
      this.jumpToLandmark(unified.startSegmentId, 0.02, 0);
      if (wasTitle && !autoStart) {
        this.phase = 'title';
        this.hud.setPhase('title', this.playerState);
        this.positionTitleCamera(0);
      } else if (autoStart) {
        this.startDrive(false);
      }
      this.hud.setRouteNetwork(this.network);
      this.hud.syncControls(
        this.trafficStates.length,
        this.config,
        this.cameraMode,
        this.sound.isMuted
      );
      this.hud.showToast(
        `One map · ${plan.start.name} → ${plan.end.name} (${unified.corridorKm.toFixed(0)} km shared corridor)`
      );
      this.renderImmediateFrame();
      return unified.plan;
    }
    this.activeUnifiedPlan = null;
    this.network.setActiveUnifiedPlan(null);

    this.handleClearInputs();
    this.resetAutoCalibration();
    this.clearCars();
    this.cameraLookYaw = 0;
    this.cameraLookPitch = 0;
    this.trackpadSteerBias = 0;
    this.lastTurnCueKey = '';
    this.lastCamCueKey = '';
    this.lastBiomeZone = '';
    this.triggeredMilestones.clear();
    this.totalCollisionCount = 0;
    this.drivingClashes = [];
    this.gpsEmitter.reset();
    this.hud.showGpsExitAlert(null);

    // Grow the one persistent world: archive the previous Pan legs under their
    // city-pair ids, then either restore this corridor or append it. Earlier
    // corridors are never deleted, and pan_leg_1..4 always mean the active one.
    const activation = this.network.activatePanBranch(plan);
    if (activation.added.length > 0) {
      this.worldEnv.dispose();
      this.worldEnv = buildWorldEnvironment(
        xb.core.scene,
        this.network,
        this.mats,
        this.isSoftwareGl,
        this.environmentQuality()
      );
      if (!this.legacyWorldVisible) {
        this.worldEnv.setSceneryVisible(false);
      }
    }
    this.staticColliders = buildStaticCollidersFromNetwork(this.network);
    this.playerState = createInitialPlayerState(this.network);
    jumpPlayerToSegment(this.network, this.playerState, 'pan_leg_1', 0.02, 0);
    setTurnSignalMode(this.turnSignalState, 'off', performance.now(), this.playerState.segmentId);
    this.stepTurnSignalEffects(performance.now());
    this.ekf.reset(
      this.playerState.worldPosition.x,
      this.playerState.worldPosition.y,
      this.playerState.worldPosition.z,
      this.getPlayerYawRad()
    );
    this.activeDiscoveryEvent = null;
    this.hud.setDiscoveryEvent(null);
    this.hud.setRouteNetwork(this.network);
    this.seedAmbientTraffic();
    this.syncWeatherEnvironment(true);
    this.syncPlayerMesh();
    this.hud.syncControls(
      this.trafficStates.length,
      this.config,
      this.cameraMode,
      this.sound.isMuted
    );

    if (autoStart) {
      this.startDrive(false);
      this.updateFollowCamera(0.016);
      this.hud.updateLiveHud(
        performance.now(),
        this.playerState,
        this.trafficStates,
        true
      );
    } else if (this.phase === 'title') {
      this.hud.setPhase('title', this.playerState);
      this.positionTitleCamera(0);
    } else {
      this.cameraInitialized = false;
      this.phase = 'playing';
      this.hud.setPhase('playing', this.playerState);
      this.updateFollowCamera(0.016);
      this.hud.updateLiveHud(
        performance.now(),
        this.playerState,
        this.trafficStates,
        true
      );
    }

    this.renderImmediateFrame();
    this.hud.showToast(
      `Route Set: ${plan.start.name} → ${plan.end.name} (${plan.roadKm} km)`
    );
    return plan;
  }

  private scrubRouteProgress(u01: number): void {
    const u = THREE.MathUtils.clamp(u01, 0, 0.99);
    if (this.activeUnifiedPlan && this.activeUnifiedPlan.segments.length > 0) {
      const segments = this.activeUnifiedPlan.segments;
      const totalKm = segments.reduce((sum, seg) => sum + seg.realKm, 0);
      const targetKm = u * totalKm;
      let cumulativeKm = 0;
      for (const seg of segments) {
        if (cumulativeKm + seg.realKm >= targetKm) {
          const localT = THREE.MathUtils.clamp(
            (targetKm - cumulativeKm) / Math.max(0.1, seg.realKm),
            0.01,
            0.98
          );
          this.jumpToLandmark(seg.id, localT, Number(targetKm.toFixed(1)));
          return;
        }
        cumulativeKm += seg.realKm;
      }
      const last = segments[segments.length - 1];
      this.jumpToLandmark(last.id, 0.98, Number(totalKm.toFixed(1)));
      return;
    }
    if (this.network.isCustomPanRoute && this.network.customPanPlan) {
      const legs: Array<[string, number, number]> = [
        ['pan_leg_1', 0, 0.25],
        ['pan_leg_2', 0.25, 0.5],
        ['pan_leg_3', 0.5, 0.75],
        ['pan_leg_4', 0.75, 1.0],
      ];
      let targetSeg = 'pan_leg_1';
      let localT = 0.02;
      for (const [id, u0, u1] of legs) {
        if (u <= u1 || id === 'pan_leg_4') {
          targetSeg = id;
          localT = THREE.MathUtils.clamp(
            (u - u0) / Math.max(0.01, u1 - u0),
            0.01,
            0.98
          );
          break;
        }
      }
      const odoHint = Number((u * this.network.customPanPlan.roadKm).toFixed(1));
      this.jumpToLandmark(targetSeg, localT, odoHint);
      return;
    }

    const totalCanonicalKm = 397.5;
    const targetKm = u * totalCanonicalKm;
    let cum = 0;
    let chosenSegId = CANONICAL_PATH_IDS[0];
    let localT = 0.02;
    for (let i = 0; i < CANONICAL_PATH_IDS.length; i++) {
      const segId = CANONICAL_PATH_IDS[i];
      const seg = this.network.segments.get(segId);
      if (!seg) continue;
      if (cum + seg.realKm >= targetKm || i === CANONICAL_PATH_IDS.length - 1) {
        chosenSegId = segId;
        localT = THREE.MathUtils.clamp(
          (targetKm - cum) / Math.max(0.1, seg.realKm),
          0.01,
          0.98
        );
        break;
      }
      cum += seg.realKm;
    }
    this.jumpToLandmark(chosenSegId, localT, Number(targetKm.toFixed(1)));
  }
}
