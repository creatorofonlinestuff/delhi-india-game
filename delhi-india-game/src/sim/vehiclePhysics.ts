import * as THREE from 'three';
import { DRIVE_PACING_CONFIG } from '../config';
import {
  FeatureKind,
  GpsReading,
  RoadSegmentRuntime,
  RouteNetwork,
  SampledPoint,
  SELECTABLE_DESTINATIONS,
  SelectableDestinationId,
} from '../world/routeGraph';
import type { TrafficVehicleKind } from '../world/models';
import type { SeasonId } from '../world/weatherState';
import { advanceTimeOfDayHours, DEFAULT_START_TIME_HOURS } from './timeOfDay';
import {
  computeBicycleSteerAngleRad,
  computeLongitudinalDynamicsStep,
  computeSafeCurveSpeedKmh,
} from './mathModels';
import {
  CollisionResolutionResult,
  PLAYER_SUV_BOUNDS,
  resolvePlayerCollisions,
  StaticBoxCollider,
  TRAFFIC_DIMENSIONS,
} from './collisionSystem';
import { computeInstantFuelEfficiencyKmPerL } from '../ui/routeStatsLogic';
import { evaluateFrenetSerretAt } from '../world/panNorthIndiaRoute';
import { VEHICLE_CATALOG, type PlayerVehicleId } from './vehicleCatalog';
import { GEOGRAPHIC_WORLD_SCALE } from '../world/geographicRoute';

export type WeatherMode = 'auto' | 'live' | 'summer' | 'monsoon' | 'golden' | 'winter';
export type TimeOfDayMode = 'dawn' | 'day' | 'golden' | 'dusk' | 'night';
export type HillVisibilityMode = 'auto' | 'far' | 'near';
export type CameraMode = 'chase' | 'hood' | 'cockpit';

export interface ExploreModeState {
  active: boolean;
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  groundY: number;
  walkDistanceM: number;
}

export interface LiveWeatherOverride {
  outsideTempC: number;
  isRaining: boolean;
  rainIntensity: number;
  fogDensityBoost: number;
  cloudOpacity: number;
  sunIntensityScale: number;
  asphaltWetness: number;
  mistBandStrength: number;
  conditionLabel: string;
}

export interface DriveControlsInput {
  throttle: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  handbrake: boolean;
  trackpadSteerBias?: number;
  autopilot?: boolean;
}

export interface VehicleConfig {
  vehicleId?: PlayerVehicleId;
  speedLimitEnforced: boolean;
  customMaxSpeedKmh: number;
  weatherMode: WeatherMode;
  season?: SeasonId;
  weatherSeed?: number;
  destinationId?: SelectableDestinationId;
  timeOfDay: TimeOfDayMode;
  hillVisibility: HillVisibilityMode;
  liveGripMultiplier?: number;
  autopilot?: boolean;
  /** Silent auto-calibration steering gain (1.0 stock; 1.12 APEX FLOW; 0.92 SCENIC CRUISE) */
  steeringSensitivityScale?: number;
}

export interface PlayerVehicleState {
  segmentId: string;
  s: number;
  /** Driver-relative lateral offset from road centerline (negative = driver's left-hand Indian lane) */
  laneOffset: number;
  /** Travel direction along current segment: +1 northbound (towards Kasauli), -1 southbound (towards Gurugram) */
  tripDirection: 1 | -1;
  /** Signed heading offset relative to current travel tangent (radians, + = right, - = left) */
  headingOffset: number;
  /** Speed in km/h */
  speedKmh: number;
  /** Rigid-body velocity vector in world space (m/s) synchronized with ||v|| * 3.6 speedometer */
  velocityVec: THREE.Vector3;
  /** True when optional Autopilot / Cruise Assist is armed */
  autopilot: boolean;
  /** World speed in m/s */
  worldSpeedMs: number;
  /** Suspension vertical offset and velocity */
  suspY: number;
  suspVelY: number;
  pitch: number;
  roll: number;
  wheelSpin: number;
  steerAngle: number;
  odometerKm: number;
  aerialKm: number;
  gps: GpsReading;
  topSpeedKmh: number;
  elapsedSeconds: number;
  movingSeconds: number;
  totalElevationClimbedM: number;
  totalElevationDescendedM: number;
  peakElevationM: number;
  fuelUsedLiters: number;
  instantFuelEffKmPerL: number;
  /** Continuous in-game 24h clock [0, 24), advancing at 1.5 real minutes per in-game hour */
  timeOfDayHours: number;
  arrivedAtDestination: boolean;
  destinationReached:
    | SelectableDestinationId
    | 'narkanda_nh5'
    | 'white_building'
    | 'pan_custom'
    | null;
  keepExploring: boolean;
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
  activeZoneLimitKmh: number;
  gradientPct: number;
  engineLoad: number;
  brakeTempC: number;
  recommendedCurveSpeedKmh: number;
  dewIntensity: number;
  activeFeature: FeatureKind | null;
  activeFeatureName: string | null;
  passedFeatureIds: Set<string>;
}

export interface TrafficVehicleState {
  id: number;
  segmentId: string;
  s: number;
  /** World `sample.right` lateral offset (negative = northbound left-hand, positive = southbound left-hand) */
  laneOffset: number;
  direction: 1 | -1;
  targetSpeedKmh: number;
  colorHex: number;
  kind: TrafficVehicleKind;
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
}

export interface StepResult {
  hitTollName: string | null;
  hitBreakerName: string | null;
  hitBounceName: string | null;
  hitDhabaOrStopName: string | null;
  enteredSegmentName: string | null;
  arrivedNow: boolean;
  collision?: CollisionResolutionResult;
}

export interface StepPhysicsContext {
  staticColliders?: ReadonlyArray<StaticBoxCollider>;
  traffic?: ReadonlyArray<TrafficVehicleState>;
}

// Calibrated so 120-125 km/h expressway cruise completes Gurugram -> Tata Myst (~400 km road) in ~5.5 minutes
export const WORLD_MS_PER_KMH = DRIVE_PACING_CONFIG.worldMsPerKmh;
const UP_VEC = new THREE.Vector3(0, 1, 0);
const _lookMat = new THREE.Matrix4();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _qTilt = new THREE.Quaternion();
const _forwardVec = new THREE.Vector3();
const _rightVec = new THREE.Vector3();
const _targetVec = new THREE.Vector3();

export function getWeatherGripMultiplier(weather: WeatherMode, dynamicGripMultiplier = 0.94): number {
  if (weather === 'live' || weather === 'auto') return dynamicGripMultiplier;
  if (weather === 'monsoon') return 0.82;
  if (weather === 'winter') return 0.90;
  return 1.0;
}

export function createInitialPlayerState(network: RouteNetwork): PlayerVehicleState {
  const startId = network.startSegmentId ?? 'spr_gurugram';
  const seg = network.getSegment(startId);
  const sample = network.sampleAtS(startId, 18);
  const gps = network.getGpsAtPosition(startId, 18 / seg.worldLength);
  const state: PlayerVehicleState = {
    segmentId: startId,
    s: 18,
    laneOffset: -3.2,
    tripDirection: 1,
    headingOffset: 0,
    speedKmh: 0,
    velocityVec: new THREE.Vector3(),
    autopilot: false,
    worldSpeedMs: 0,
    suspY: 0,
    suspVelY: 0,
    pitch: 0,
    roll: 0,
    wheelSpin: 0,
    steerAngle: 0,
    odometerKm: 0,
    aerialKm: 0,
    gps,
    topSpeedKmh: 0,
    elapsedSeconds: 0,
    movingSeconds: 0,
    totalElevationClimbedM: 0,
    totalElevationDescendedM: 0,
    peakElevationM: gps.elevationM,
    fuelUsedLiters: 0,
    instantFuelEffKmPerL: 0,
    timeOfDayHours: DEFAULT_START_TIME_HOURS,
    arrivedAtDestination: false,
    destinationReached: null,
    keepExploring: false,
    worldPosition: sample.position.clone(),
    worldQuaternion: new THREE.Quaternion(),
    activeZoneLimitKmh: seg.speedLimitKmh,
    gradientPct: seg.avgGradientPct ?? 0,
    engineLoad: 0.05,
    brakeTempC: 35,
    recommendedCurveSpeedKmh: seg.speedLimitKmh,
    dewIntensity: 0,
    activeFeature: null,
    activeFeatureName: null,
    passedFeatureIds: new Set<string>(),
  };
  syncPlayerWorldTransform(network, state, sample, 0);
  return state;
}

/**
 * Computes digital speedometer reading directly from the rigid-body velocity vector (||v|| * 3.6 km/h).
 * Guarantees a moving vehicle never reports 0 km/h due to rounding under 0.5 km/h.
 */
export function computeVelocityDisplaySpeedKmh(
  state: Pick<PlayerVehicleState, 'velocityVec' | 'speedKmh'>
): number {
  const vecSpeedKmh = state.velocityVec
    ? Math.hypot(state.velocityVec.x, state.velocityVec.y, state.velocityVec.z) * 3.6
    : Math.abs(state.speedKmh);
  const raw = vecSpeedKmh > 0.05 ? vecSpeedKmh : Math.abs(state.speedKmh);
  if (raw <= 0.15) return 0;
  return Math.max(1, Math.round(raw));
}

export function jumpPlayerToSegment(
  network: RouteNetwork,
  state: PlayerVehicleState,
  segmentId: string,
  t: number,
  odometerKmHint: number,
  tripDirection: 1 | -1 = 1
): void {
  const seg = network.getSegment(segmentId);
  state.segmentId = segmentId;
  state.s = Math.max(4, Math.min(seg.worldLength - 4, t * seg.worldLength));
  state.tripDirection = tripDirection;
  state.laneOffset = -Math.min(4.2, seg.width * 0.22);
  state.headingOffset = 0;
  state.speedKmh = Math.min(64, seg.speedLimitKmh * 0.7);
  state.worldSpeedMs = state.speedKmh * WORLD_MS_PER_KMH;
  state.suspY = 0;
  state.suspVelY = 0;
  state.odometerKm = odometerKmHint;
  state.activeZoneLimitKmh = seg.speedLimitKmh;
  state.gradientPct = (seg.avgGradientPct ?? 0) * tripDirection;
  state.engineLoad = 0.25;
  state.brakeTempC = 42;
  state.recommendedCurveSpeedKmh = seg.speedLimitKmh;
  state.arrivedAtDestination = false;
  state.destinationReached = null;
  state.keepExploring = false;
  const clampedT = state.s / seg.worldLength;
  state.gps = network.getGpsAtPosition(segmentId, clampedT);
  const originElevM = network.customPanPlan
    ? network.customPanPlan.start.elevation_m
    : 225;
  state.totalElevationClimbedM = Math.max(0, state.gps.elevationM - originElevM);
  state.totalElevationDescendedM = 0;
  state.peakElevationM = Math.max(state.peakElevationM, state.gps.elevationM);
  state.fuelUsedLiters = Number((Math.max(0, odometerKmHint) / 15.8).toFixed(2));
  state.instantFuelEffKmPerL = computeInstantFuelEfficiencyKmPerL({
    speedKmh: state.speedKmh,
    gradientPct: state.gradientPct,
    altitudeM: state.gps.elevationM,
    weatherMode: 'auto',
  });
  if (state.elapsedSeconds < 2 && odometerKmHint > 1) {
    state.elapsedSeconds = Math.round(odometerKmHint * 0.95);
    state.movingSeconds = state.elapsedSeconds;
  }
  const sample = network.sampleAtS(segmentId, state.s);
  state.aerialKm = Math.min(
    state.odometerKm,
    network.computeCorridorAerialKm(state.gps)
  );
  syncPlayerWorldTransform(network, state, sample, 0);
}

/**
 * Turns the vehicle 180° around on the current road corridor onto the Indian left-hand opposite carriageway,
 * enabling return journeys from Tata Myst / Chandigarh / any point all the way back to White Building Gurugram.
 */
export function reversePlayerDirection(
  network: RouteNetwork,
  state: PlayerVehicleState
): void {
  const seg = network.getSegment(state.segmentId);
  state.tripDirection = state.tripDirection === 1 ? -1 : 1;
  state.headingOffset = 0;
  state.speedKmh = 0;
  state.worldSpeedMs = 0;
  state.suspY = 0;
  state.suspVelY = 0;
  state.arrivedAtDestination = false;
  state.destinationReached = null;
  state.keepExploring = false;
  state.passedFeatureIds.clear();
  state.laneOffset = seg.hasMedian
    ? -Math.min(4.4, seg.width * 0.24)
    : -Math.min(2.6, seg.width * 0.22);
  if (state.tripDirection === -1 && state.s > seg.worldLength - 18) {
    state.s = Math.max(8, seg.worldLength - 22);
  } else if (state.tripDirection === 1 && state.s < 18) {
    state.s = Math.min(seg.worldLength - 8, 22);
  }
  const sample = network.sampleAtS(state.segmentId, state.s);
  syncPlayerWorldTransform(network, state, sample, 0);
}

export function computeEffectiveMaxSpeed(
  zoneLimitKmh: number,
  config: Pick<VehicleConfig, 'speedLimitEnforced' | 'customMaxSpeedKmh'>
): number {
  if (config.speedLimitEnforced) {
    return Math.min(zoneLimitKmh, config.customMaxSpeedKmh);
  }
  return config.customMaxSpeedKmh;
}

export interface RampHandlingParams {
  isRampOrCurve: boolean;
  effectiveGrip: number;
  lateralG: number;
  tireSlipRatio: number;
  steerSensitivity: number;
  steerTurnSpeed: number;
  rampTurnLimit: number;
  yawReturnDamping: number;
}

export function computeRampHandlingParams(params: {
  isLoopRamp: boolean;
  curvatureKappa: number;
  speedKmh: number;
  grip: number;
  bankAngleRad: number;
}): RampHandlingParams {
  const absSpeedMs = Math.abs(params.speedKmh) / 3.6;
  const absKappa = Math.abs(params.curvatureKappa);
  const isRampOrCurve = params.isLoopRamp || absKappa > 0.0045;
  const bankSupport = Math.sin(Math.min(0.28, Math.abs(params.bankAngleRad))) * 1.45;
  const rampGripBoost = params.isLoopRamp ? 1.32 : absKappa > 0.0045 ? 1.16 : 1.0;
  const effectiveGrip = params.grip * rampGripBoost + bankSupport;

  const lateralAccelMs2 = absSpeedMs * absSpeedMs * absKappa;
  const lateralG = lateralAccelMs2 / 9.81;
  const maxSlipFreeG = 0.48 * effectiveGrip;
  const tireSlipRatio = THREE.MathUtils.clamp(
    lateralG > maxSlipFreeG ? (lateralG - maxSlipFreeG) / Math.max(0.22, maxSlipFreeG) : 0,
    0,
    0.85
  );

  // Smooth speed-sensitive steering gain so fast curved ramps carve predictably without snapping
  const highSpeedAttenuation = 1.0 - THREE.MathUtils.clamp((Math.abs(params.speedKmh) - 42) / 115, 0, 0.36);
  const slipSoftening = 1.0 - tireSlipRatio * 0.24;
  const steerSensitivity = (params.isLoopRamp ? 0.33 : 0.42) * highSpeedAttenuation * slipSoftening;
  const speedRatio = Math.min(1, Math.abs(params.speedKmh) / 35);
  const steerTurnSpeed =
    (params.isLoopRamp ? 0.80 : 1.14) *
    (0.26 + 0.74 * speedRatio) *
    (0.86 + 0.14 * Math.min(1.6, effectiveGrip)) *
    (1.0 - tireSlipRatio * 0.18);
  const rampTurnLimit = params.isLoopRamp ? 0.34 : isRampOrCurve ? 0.44 : 0.58;
  const yawReturnDamping = params.isLoopRamp ? 6.8 : isRampOrCurve ? 5.6 : 4.8;

  return {
    isRampOrCurve,
    effectiveGrip,
    lateralG,
    tireSlipRatio,
    steerSensitivity,
    steerTurnSpeed,
    rampTurnLimit,
    yawReturnDamping,
  };
}

export function stepPlayerVehicle(
  network: RouteNetwork,
  state: PlayerVehicleState,
  input: DriveControlsInput,
  config: VehicleConfig,
  rawDt: number,
  stepContext?: StepPhysicsContext
): StepResult {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  const result: StepResult = {
    hitTollName: null,
    hitBreakerName: null,
    hitBounceName: null,
    hitDhabaOrStopName: null,
    enteredSegmentName: null,
    arrivedNow: false,
  };

  if (dt <= 0) return result;

  const prevOdoKm = state.odometerKm;
  const prevElevM = state.gps.elevationM;
  state.elapsedSeconds += dt;
  if (Math.abs(state.speedKmh) >= 3) {
    state.movingSeconds += dt;
  }
  state.timeOfDayHours = advanceTimeOfDayHours(state.timeOfDayHours, dt);
  let seg = network.getSegment(state.segmentId);
  state.activeZoneLimitKmh = seg.speedLimitKmh;

  const effectiveMaxKmh = computeEffectiveMaxSpeed(seg.speedLimitKmh, config);
  const grip = getWeatherGripMultiplier(config.weatherMode, config.liveGripMultiplier);

  const preSample = network.sampleAtS(seg.id, state.s);
  const physicalKappa = preSample.kappa * (seg.geoPoints ? GEOGRAPHIC_WORLD_SCALE : 1);
  let localRealSlope = ((seg.elevEndM - seg.elevStartM) / Math.max(250, seg.realKm * 1000));
  if (seg.geoPoints) {
    const a = Math.max(0, state.s - 2), b = Math.min(seg.worldLength, state.s + 2);
    const low = network.getGpsAtPosition(seg.id, a / seg.worldLength).elevationM;
    const high = network.getGpsAtPosition(seg.id, b / seg.worldLength).elevationM;
    localRealSlope = (high - low) / Math.max(1, (b - a) / GEOGRAPHIC_WORLD_SCALE);
  }
  const realSlopeSin = THREE.MathUtils.clamp(
    localRealSlope * state.tripDirection,
    -0.16,
    0.16
  );
  const localSplineSin = THREE.MathUtils.clamp(
    preSample.tangent.y * state.tripDirection * 0.35,
    -0.14,
    0.14
  );
  const gradeRadians = Math.asin(
    THREE.MathUtils.clamp(seg.geoPoints ? realSlopeSin : realSlopeSin * 0.65 + localSplineSin * 0.35, -0.18, 0.18)
  );

  const bankTilt = computeRoadBankAngleRad(seg, state.s);
  state.recommendedCurveSpeedKmh = computeSafeCurveSpeedKmh(
    physicalKappa * 1.5,
    grip,
    bankTilt
  );

  // Manual driving inputs always take priority over optional Autopilot Cruise Mode
  const manualControlHeld =
    input.throttle ||
    input.brake ||
    input.handbrake ||
    input.steerLeft ||
    input.steerRight ||
    Math.abs(input.trackpadSteerBias ?? 0) > 0.02;
  state.autopilot = Boolean(input.autopilot ?? config.autopilot);
  const autoEngaged = state.autopilot && !manualControlHeld && !state.arrivedAtDestination;

  let throttleActive = input.throttle;
  let brakeActive = input.brake;
  let autoSteer = 0;

  if (autoEngaged) {
    let targetAutoKmh = Math.min(
      effectiveMaxKmh,
      state.recommendedCurveSpeedKmh * 0.94,
      seg.roadClass.startsWith('hill') ? 46 : effectiveMaxKmh
    );
    // Keep safe following gap behind slower AI vehicles in front
    for (const car of stepContext?.traffic ?? []) {
      if (car.segmentId !== seg.id || car.direction !== state.tripDirection) continue;
      const aiDriverLane = car.laneOffset * state.tripDirection;
      if (Math.abs(aiDriverLane - state.laneOffset) > 2.4) continue;
      const gap = (car.s - state.s) * state.tripDirection;
      if (gap > 0 && gap < 34) {
        targetAutoKmh = Math.min(
          targetAutoKmh,
          gap < 11 ? 0 : Math.max(8, car.targetSpeedKmh * ((gap - 10) / 24))
        );
      }
    }
    if (state.speedKmh < targetAutoKmh - 2.0) throttleActive = true;
    else if (state.speedKmh > targetAutoKmh + 4.5) brakeActive = true;

    const preferredLane = -Math.min(3.5, seg.width * 0.22);
    autoSteer = THREE.MathUtils.clamp(
      (preferredLane - state.laneOffset) * 0.28 - state.headingOffset * 1.45,
      -0.75,
      0.75
    );
  }

  const longOut = computeLongitudinalDynamicsStep({
    speedMs: state.speedKmh / 3.6,
    throttle: throttleActive ? 1 : 0,
    brake: brakeActive ? 1 : 0,
    handbrake: input.handbrake,
    gradeRadians,
    surfaceGrip: grip,
    brakeTempC: state.brakeTempC,
    dt,
    massKg: VEHICLE_CATALOG[config.vehicleId ?? 'suv'].massKg,
    maxDriveForceN: VEHICLE_CATALOG[config.vehicleId ?? 'suv'].driveForceN * (seg.roadClass === 'expressway' ? 1.08 : 0.92),
  });

  state.gradientPct = Number(longOut.gradientPct.toFixed(1));
  state.engineLoad = Number(longOut.engineLoad.toFixed(2));
  state.brakeTempC = Number(longOut.brakeTempC.toFixed(1));

  let nextKmh = longOut.nextSpeedMs * 3.6;
  if (throttleActive && nextKmh > effectiveMaxKmh) {
    nextKmh = Math.max(effectiveMaxKmh, state.speedKmh - 42 * dt);
  }
  state.speedKmh = THREE.MathUtils.clamp(nextKmh, -22, Math.max(effectiveMaxKmh, 145));

  if (state.speedKmh > state.topSpeedKmh) {
    state.topSpeedKmh = state.speedKmh;
  }

  const isLoopRamp =
    seg.surfaceVariant === 'loop_ramp' ||
    seg.surfaceVariant === 'exit_slip' ||
    Math.abs(physicalKappa) > 0.005;
  const rampHandling = computeRampHandlingParams({
    isLoopRamp,
    curvatureKappa: physicalKappa,
    speedKmh: state.speedKmh,
    grip,
    bankAngleRad: bankTilt,
  });

  // Gentle progressive speed scrub if driver pushes far past lateral tire slip envelope on tight ramps
  if (rampHandling.tireSlipRatio > 0.12 && Math.abs(state.speedKmh) > state.recommendedCurveSpeedKmh + 8) {
    const scrubKmh = rampHandling.tireSlipRatio * 14 * dt;
    state.speedKmh = Math.max(state.recommendedCurveSpeedKmh * 0.92, state.speedKmh - scrubKmh);
  }

  const keySteer = (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);
  const steerInput =
    keySteer !== 0
      ? keySteer
      : Math.abs(input.trackpadSteerBias ?? 0) > 0.02
        ? THREE.MathUtils.clamp(input.trackpadSteerBias ?? 0, -1, 1)
        : autoSteer;
  const roadBicycleHint = computeBicycleSteerAngleRad(
    physicalKappa * state.tripDirection,
    Math.abs(state.speedKmh) / 3.6
  );
  const speedRatio = Math.min(1, Math.abs(state.speedKmh) / 35);
  const steerCal = THREE.MathUtils.clamp(config.steeringSensitivityScale ?? 1, 0.75, 1.3);
  const targetSteer =
    steerInput * rampHandling.steerSensitivity * steerCal +
    roadBicycleHint * (isLoopRamp ? 0.18 : 0.14);
  state.steerAngle += (targetSteer - state.steerAngle) * (1 - Math.exp(-12 * dt));

  if (steerInput !== 0) {
    state.headingOffset +=
      steerInput *
      rampHandling.steerTurnSpeed *
      steerCal *
      dt *
      (state.speedKmh >= -0.1 ? 1 : -1);
    state.headingOffset = THREE.MathUtils.clamp(
      state.headingOffset,
      -rampHandling.rampTurnLimit,
      rampHandling.rampTurnLimit
    );
  } else {
    state.headingOffset *= Math.exp(-rampHandling.yawReturnDamping * dt);
  }

  // Slight outward centrifugal drift only under heavy ramp lateral slip, smoothly bounded by lane walls
  const slipPush =
    rampHandling.tireSlipRatio > 0.15
      ? Math.sign(preSample.kappa || 1) * state.tripDirection * rampHandling.tireSlipRatio * 1.45 * dt
      : 0;

  const paceScale = seg.simSpeedScale ?? 1.0;
  state.worldSpeedMs = state.speedKmh * WORLD_MS_PER_KMH * paceScale;
  const forwardStep = Math.cos(state.headingOffset) * state.worldSpeedMs * dt;
  const lateralStep = Math.sin(state.headingOffset) * state.worldSpeedMs * dt + slipPush;


  const prevS = state.s;
  state.s += state.tripDirection * forwardStep;
  state.laneOffset += lateralStep;

  // Resolve physical SUV collisions against guardrails, concrete medians, piers, toll islands, and traffic
  const clampedPreS = THREE.MathUtils.clamp(state.s, 0, seg.worldLength);
  const colSample = network.sampleAtS(seg.id, clampedPreS);
  const colWorldPos = colSample.position
    .clone()
    .addScaledVector(colSample.right, state.laneOffset * state.tripDirection);
  const colResult = resolvePlayerCollisions({
    segmentId: seg.id,
    s: clampedPreS,
    laneOffset: state.laneOffset,
    tripDirection: state.tripDirection,
    speedKmh: state.speedKmh,
    worldPosition: colWorldPos,
    worldLength: seg.worldLength,
    roadWidth: seg.width,
    hasMedian: seg.hasMedian,
    rightVec: colSample.right,
    tangentVec: colSample.tangent,
    staticColliders: stepContext?.staticColliders ?? [],
    traffic: stepContext?.traffic ?? [],
  });
  state.laneOffset = colResult.correctedLaneOffset;
  if (state.s >= 0 && state.s <= seg.worldLength) {
    state.s = colResult.correctedS;
  }
  state.speedKmh = colResult.speedAfterKmh;
  if (colResult.collided) {
    state.headingOffset *= 0.35;
    result.collision = colResult;
  }

  // Keep vehicle inside paved carriageway + shoulder barrier
  const maxOffset = seg.width * 0.43;
  if (Math.abs(state.laneOffset) > maxOffset) {
    state.laneOffset = Math.sign(state.laneOffset) * maxOffset;
    state.headingOffset *= 0.4;
  }

  // Handle northbound (+1) & southbound (-1) segment boundary transitions smoothly
  if (state.s >= seg.worldLength) {
    const overflow = state.s - seg.worldLength;
    if (state.tripDirection === 1) {
      const chosen = network.chooseNextSegment(seg.id, steerInput, state.laneOffset);
      if (chosen) {
        const nextSeg = network.getSegment(chosen.targetSegmentId);
        const deltaS = Math.max(0, seg.worldLength - prevS);
        state.odometerKm += (deltaS / seg.worldLength) * seg.realKm;
        state.segmentId = nextSeg.id;
        seg = nextSeg;
        state.s = Math.min(nextSeg.worldLength - 1, overflow);
        state.odometerKm += (state.s / nextSeg.worldLength) * nextSeg.realKm;
        state.laneOffset = THREE.MathUtils.clamp(
          state.laneOffset,
          -nextSeg.width * 0.36,
          nextSeg.width * 0.36
        );
        state.headingOffset *= 0.35;
        state.activeZoneLimitKmh = nextSeg.speedLimitKmh;
        result.enteredSegmentName = nextSeg.name;
      } else {
        const deltaS = Math.max(0, seg.worldLength - prevS);
        state.odometerKm += (deltaS / seg.worldLength) * seg.realKm;
        state.s = seg.worldLength - 1;
        state.speedKmh = 0;
        state.worldSpeedMs = 0;
        if (!state.arrivedAtDestination) {
          state.arrivedAtDestination = true;
          state.destinationReached =
            network.isCustomPanRoute || seg.id.startsWith('pan_leg_')
              ? 'pan_custom'
              : seg.id === 'kasauli_old_mall'
                ? 'kasauli_ridge'
                : seg.id === 'nh5_narkanda'
                  ? 'narkanda_nh5'
                  : 'tata_myst';
          result.arrivedNow = true;
        }
      }
    } else {
      state.s = seg.worldLength - 1;
      state.speedKmh = Math.max(0, state.speedKmh);
    }
  } else if (state.s <= 0) {
    const overflow = -state.s;
    if (state.tripDirection === -1) {
      const chosen = network.choosePrevSegment(seg.id, steerInput, state.laneOffset);
      if (chosen) {
        const prevSeg = network.getSegment(chosen.targetSegmentId);
        const deltaS = Math.max(0, prevS);
        state.odometerKm += (deltaS / seg.worldLength) * seg.realKm;
        state.segmentId = prevSeg.id;
        seg = prevSeg;
        state.s = Math.max(1, prevSeg.worldLength - overflow);
        state.odometerKm +=
          ((prevSeg.worldLength - state.s) / prevSeg.worldLength) * prevSeg.realKm;
        state.laneOffset = THREE.MathUtils.clamp(
          state.laneOffset,
          -prevSeg.width * 0.36,
          prevSeg.width * 0.36
        );
        state.headingOffset *= 0.35;
        state.activeZoneLimitKmh = prevSeg.speedLimitKmh;
        result.enteredSegmentName = prevSeg.name;
      } else {
        const deltaS = Math.max(0, prevS);
        state.odometerKm += (deltaS / seg.worldLength) * seg.realKm;
        state.s = 4;
        state.speedKmh = 0;
        state.worldSpeedMs = 0;
        if (!state.arrivedAtDestination) {
          state.arrivedAtDestination = true;
          state.destinationReached = 'white_building';
          result.arrivedNow = true;
        }
      }
    } else {
      state.s = 0;
      state.speedKmh = Math.max(0, state.speedKmh);
    }
  } else {
    const deltaS = Math.abs(state.s - prevS);
    if (deltaS > 0) {
      state.odometerKm += (deltaS / seg.worldLength) * seg.realKm;
    }
  }

  const selectedDest = config.destinationId
    ? SELECTABLE_DESTINATIONS.find((d) => d.id === config.destinationId)
    : undefined;
  const currentTPre = state.s / seg.worldLength;

  if (network.isCustomPanRoute) {
    if (
      (state.segmentId === 'pan_leg_4' || state.segmentId === 'pan_leg_4_alt') &&
      state.tripDirection === 1 &&
      currentTPre >= 0.965 &&
      !state.arrivedAtDestination
    ) {
      state.arrivedAtDestination = true;
      state.destinationReached = 'pan_custom';
      result.arrivedNow = true;
    } else if (
      state.segmentId === 'pan_leg_1' &&
      state.tripDirection === -1 &&
      state.s <= 18 &&
      !state.arrivedAtDestination
    ) {
      state.arrivedAtDestination = true;
      state.destinationReached = 'pan_custom';
      result.arrivedNow = true;
    }
  } else if (
    selectedDest &&
    state.segmentId === selectedDest.segmentId &&
    state.tripDirection === 1 &&
    currentTPre >= selectedDest.targetT &&
    !state.arrivedAtDestination
  ) {
    state.arrivedAtDestination = true;
    state.destinationReached = selectedDest.id;
    result.arrivedNow = true;
  } else if (
    state.segmentId === 'joharji_tata_myst' &&
    state.tripDirection === 1 &&
    currentTPre >= 0.965 &&
    !state.arrivedAtDestination
  ) {
    state.arrivedAtDestination = true;
    state.destinationReached = 'tata_myst';
    result.arrivedNow = true;
  } else if (
    state.segmentId === 'kasauli_old_mall' &&
    state.tripDirection === 1 &&
    currentTPre >= 0.965 &&
    !state.arrivedAtDestination
  ) {
    state.arrivedAtDestination = true;
    state.destinationReached = 'kasauli_ridge';
    result.arrivedNow = true;
  } else if (
    state.segmentId === 'nh5_narkanda' &&
    state.tripDirection === 1 &&
    currentTPre >= 0.965 &&
    !state.arrivedAtDestination
  ) {
    state.arrivedAtDestination = true;
    state.destinationReached = 'narkanda_nh5';
    result.arrivedNow = true;
  } else if (
    state.segmentId === 'spr_gurugram' &&
    state.tripDirection === -1 &&
    state.s <= 18 &&
    !state.arrivedAtDestination
  ) {
    state.arrivedAtDestination = true;
    state.destinationReached = 'white_building';
    result.arrivedNow = true;
  }

  const currentT = state.s / seg.worldLength;
  state.gps = network.getGpsAtPosition(seg.id, currentT);

  const elevDeltaM = state.gps.elevationM - prevElevM;
  if (elevDeltaM > 0 && elevDeltaM < 180) {
    state.totalElevationClimbedM += elevDeltaM;
  } else if (elevDeltaM < 0 && elevDeltaM > -180) {
    state.totalElevationDescendedM += -elevDeltaM;
  }
  if (state.gps.elevationM > state.peakElevationM) {
    state.peakElevationM = state.gps.elevationM;
  }

  const instEff = computeInstantFuelEfficiencyKmPerL({
    speedKmh: state.speedKmh,
    gradientPct: state.gradientPct,
    altitudeM: state.gps.elevationM,
    weatherMode: config.weatherMode,
  });
  state.instantFuelEffKmPerL = instEff;
  const deltaOdoKm = Math.max(0, state.odometerKm - prevOdoKm);
  if (deltaOdoKm > 0 && instEff > 0) {
    state.fuelUsedLiters += deltaOdoKm / instEff;
  } else if (Math.abs(state.speedKmh) < 3) {
    state.fuelUsedLiters += (0.75 / 3600) * dt;
  }

  const surface = network.getRoadSurfaceOffsetY(seg.id, state.s);
  state.activeFeature = surface.kind;
  state.activeFeatureName = null;

  for (const feature of seg.features) {
    const distMeters = Math.abs(currentT - feature.t) * seg.worldLength;
    if (distMeters < 16) {
      state.activeFeatureName = feature.name;
    }
    if (distMeters < 9 && !state.passedFeatureIds.has(feature.id)) {
      state.passedFeatureIds.add(feature.id);
      if (feature.kind === 'toll') result.hitTollName = feature.name;
      else if (feature.kind === 'speed_breaker') result.hitBreakerName = feature.name;
      else if (feature.kind === 'bounce') result.hitBounceName = feature.name;
      else if (feature.kind === 'dhaba' || feature.kind === 'rest_stop') {
        result.hitDhabaOrStopName = feature.name;
      }
    }
  }

  const speedImpact = Math.min(1.6, Math.abs(state.speedKmh) / 60);
  if (surface.kind === 'speed_breaker' && Math.abs(state.speedKmh) > 35) {
    state.suspVelY += 2.2 * speedImpact * dt * 15;
  }
  const springForce = -110 * state.suspY - 12 * state.suspVelY;
  state.suspVelY += springForce * dt;
  state.suspY = THREE.MathUtils.clamp(state.suspY + state.suspVelY * dt, -0.22, 0.35);

  const targetPitch =
    (input.throttle ? -0.022 : input.brake ? 0.032 : 0) + state.suspVelY * 0.018;
  const targetRoll = -steerInput * 0.045 * speedRatio;
  state.pitch += (targetPitch - state.pitch) * (1 - Math.exp(-10 * dt));
  state.roll += (targetRoll - state.roll) * (1 - Math.exp(-10 * dt));
  state.wheelSpin += state.worldSpeedMs * dt * 2.2;

  const sample = network.sampleAtS(state.segmentId, state.s);
  syncPlayerWorldTransform(network, state, sample, surface.dy);
  state.aerialKm = Math.min(
    state.odometerKm,
    network.computeCorridorAerialKm(state.gps)
  );

  return result;
}

export function computeRoadBankAngleRad(
  seg: RoadSegmentRuntime,
  s: number
): number {
  const t = THREE.MathUtils.clamp(s / Math.max(1, seg.worldLength), 0, 1);
  if (seg.id.startsWith('pan_leg_') && seg.curve) {
    return evaluateFrenetSerretAt(seg.curve, t, 2.8).superelevationRad;
  }
  if (!seg.bankAngle || seg.samples.length < 3) return 0;
  const i = Math.round(t * (seg.samples.length - 1));
  const prev = seg.samples[Math.max(0, i - 1)];
  const cur = seg.samples[i];
  const next = seg.samples[Math.min(seg.samples.length - 1, i + 1)];
  const turnDot =
    (next.tangent.x - prev.tangent.x) * cur.right.x +
    (next.tangent.z - prev.tangent.z) * cur.right.z;
  const dirSign = Math.abs(turnDot) > 1e-4 ? -Math.sign(turnDot) : -1;
  return dirSign * Math.sin(t * Math.PI) * Math.abs(seg.bankAngle);
}

function syncPlayerWorldTransform(
  network: RouteNetwork,
  state: PlayerVehicleState,
  sample: SampledPoint,
  surfaceDy: number
): void {
  const seg = network.getSegment(state.segmentId);
  const bankTilt = computeRoadBankAngleRad(seg, state.s);

  _forwardVec.copy(sample.tangent).multiplyScalar(state.tripDirection);
  _rightVec.copy(sample.right).multiplyScalar(state.tripDirection);

  state.worldPosition
    .copy(sample.position)
    .addScaledVector(_rightVec, state.laneOffset);
  state.worldPosition.y +=
    surfaceDy + state.suspY + Math.sin(bankTilt) * state.laneOffset * state.tripDirection;

  // Synchronize true rigid-body velocity vector (||v|| * 3.6 == |speedKmh|)
  if (!state.velocityVec) {
    state.velocityVec = new THREE.Vector3();
  }
  const signedMs = state.speedKmh / 3.6;
  if (Math.abs(signedMs) < 0.005) {
    state.velocityVec.set(0, 0, 0);
  } else {
    state.velocityVec
      .copy(_forwardVec)
      .normalize()
      .applyAxisAngle(UP_VEC, -state.headingOffset)
      .multiplyScalar(signedMs);
  }

  _targetVec.copy(state.worldPosition).add(_forwardVec);
  _lookMat.lookAt(state.worldPosition, _targetVec, UP_VEC);
  state.worldQuaternion.setFromRotationMatrix(_lookMat);

  const bankRoll = bankTilt * state.tripDirection;
  _euler.set(state.pitch, -state.headingOffset, state.roll + bankRoll, 'YXZ');
  _qTilt.setFromEuler(_euler);
  state.worldQuaternion.multiply(_qTilt);
}

const TRAFFIC_PALETTE = [
  0xe2e8f0,
  0x2563eb,
  0xdc2626,
  0xfacc15,
  0x475569,
  0xf97316,
  0x16a34a,
  0xf8fafc,
];
const EXPRESSWAY_KINDS: TrafficVehicleKind[] = [
  'suv',
  'sedan',
  'hatch',
  'truck',
  'tata_ace',
  'motorcycle',
];
const URBAN_KINDS: TrafficVehicleKind[] = [
  'hatch',
  'sedan',
  'auto',
  'suv',
  'motorcycle',
  'tata_ace',
];
const HILL_KINDS: TrafficVehicleKind[] = [
  'tata_ace',
  'motorcycle',
  'suv',
  'hatch',
  'sedan',
];

export interface SpawnTrafficOptions {
  kind?: TrafficVehicleKind;
  aheadMeters?: number;
  oncoming?: boolean;
}

export function spawnTrafficVehicle(
  network: RouteNetwork,
  player: PlayerVehicleState,
  nextId: number,
  speedMultiplier = 1.0,
  options?: SpawnTrafficOptions
): TrafficVehicleState {
  const seg = network.getSegment(player.segmentId);
  const aheadDist =
    options?.aheadMeters !== undefined
      ? options.aheadMeters
      : 55 + (nextId % 6) * 32 + Math.random() * 22;
  let targetSeg = seg;
  let spawnS = player.s + player.tripDirection * aheadDist;

  if (spawnS >= seg.worldLength - 10) {
    const nextOpt = seg.nextOptions[0];
    if (nextOpt) {
      targetSeg = network.getSegment(nextOpt.targetSegmentId);
      spawnS = Math.min(targetSeg.worldLength * 0.45, 35 + (nextId % 4) * 32);
    } else {
      spawnS = Math.max(10, player.s - 30 - (nextId % 3) * 18);
    }
  } else if (spawnS <= 10) {
    const prevOpt = seg.prevOptions[0];
    if (prevOpt) {
      targetSeg = network.getSegment(prevOpt.targetSegmentId);
      spawnS = Math.max(10, targetSeg.worldLength - (35 + (nextId % 4) * 32));
    } else {
      spawnS = Math.min(seg.worldLength - 10, player.s + 30 + (nextId % 3) * 18);
    }
  }

  // Spawn oncoming traffic both on divided highways and narrow 2-lane hill roads (!hasMedian)
  const wantOncoming =
    options?.oncoming !== undefined
      ? options.oncoming
      : nextId % 3 === 0;
  const direction: 1 | -1 = wantOncoming
    ? (player.tripDirection === 1 ? -1 : 1)
    : player.tripDirection;

  // In Indian left-hand traffic: northbound (+1) keeps negative sample.right; southbound (-1) keeps positive sample.right
  const sameMagnitude =
    targetSeg.width >= 22
      ? [3.4, 7.2][nextId % 2]
      : targetSeg.width >= 15
        ? [2.0, 4.4][nextId % 2]
        : 2.55;
  const laneOffset = direction === 1 ? -sameMagnitude : sameMagnitude;

  const isHillSeg =
    targetSeg.roadClass === 'hill_nahan' ||
    targetSeg.roadClass === 'hill_myst' ||
    targetSeg.id === 'himalayan_expy_dharampur';
  const kindPool = isHillSeg
    ? HILL_KINDS
    : targetSeg.roadClass === 'urban'
      ? URBAN_KINDS
      : EXPRESSWAY_KINDS;
  const kind: TrafficVehicleKind =
    options?.kind ?? kindPool[nextId % kindPool.length];

  const basePaceFactor =
    kind === 'tata_ace'
      ? 0.58
      : kind === 'auto'
        ? 0.54
        : kind === 'truck'
          ? 0.64
          : kind === 'motorcycle'
            ? 0.78
            : 0.76 + (nextId % 3) * 0.11;

  const targetSpeedKmh = Math.round(
    Math.min(
      128,
      Math.max(28, targetSeg.speedLimitKmh * basePaceFactor * speedMultiplier)
    )
  );

  const sample = network.sampleAtS(targetSeg.id, spawnS);
  const worldPosition = sample.position
    .clone()
    .addScaledVector(sample.right, laneOffset);
  const worldQuaternion = new THREE.Quaternion();
  const dirTangent = sample.tangent.clone().multiplyScalar(direction);
  const target = worldPosition.clone().add(dirTangent);
  _lookMat.lookAt(worldPosition, target, UP_VEC);
  worldQuaternion.setFromRotationMatrix(_lookMat);

  const colorHex =
    kind === 'tata_ace'
      ? 0xeab308
      : kind === 'auto'
        ? 0x16a34a
        : TRAFFIC_PALETTE[nextId % TRAFFIC_PALETTE.length];

  return {
    id: nextId,
    segmentId: targetSeg.id,
    s: spawnS,
    laneOffset,
    direction,
    targetSpeedKmh,
    colorHex,
    kind,
    worldPosition,
    worldQuaternion,
  };
}

export function stepTrafficVehicles(
  network: RouteNetwork,
  traffic: TrafficVehicleState[],
  config: VehicleConfig,
  rawDt: number,
  player?: Pick<PlayerVehicleState, 'segmentId' | 's' | 'laneOffset' | 'tripDirection' | 'speedKmh'>
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0 || traffic.length === 0) return;

  const playerHalfL = PLAYER_SUV_BOUNDS.lengthM * 0.5;
  const playerHalfW = PLAYER_SUV_BOUNDS.widthM * 0.5;

  for (const car of traffic) {
    let seg = network.getSegment(car.segmentId);
    const selfDims = TRAFFIC_DIMENSIONS[car.kind] ?? TRAFFIC_DIMENSIONS.sedan;
    let cappedSpeed = config.speedLimitEnforced
      ? Math.min(car.targetSpeedKmh, seg.speedLimitKmh)
      : car.targetSpeedKmh;

    // Curve/ramp speed modulation so vehicles decelerate smoothly on loops and hairpins
    const preSample = network.sampleAtS(car.segmentId, car.s);
    if (Math.abs(preSample.kappa) > 0.008 || seg.surfaceVariant === 'loop_ramp') {
      const safeCurveKmh = computeSafeCurveSpeedKmh(preSample.kappa * 1.4, 0.9, seg.bankAngle ?? 0);
      cappedSpeed = Math.min(cappedSpeed, safeCurveKmh);
    }

    let minSafeLeadS: number | null = null;

    // Same-lane car-following headway check against other AI traffic (stops cleanly with safe gap)
    for (const other of traffic) {
      if (other.id === car.id || other.segmentId !== car.segmentId || other.direction !== car.direction) {
        continue;
      }
      const otherDims = TRAFFIC_DIMENSIONS[other.kind] ?? TRAFFIC_DIMENSIONS.sedan;
      if (Math.abs(car.laneOffset - other.laneOffset) > selfDims.halfW + otherDims.halfW + 0.6) {
        continue;
      }
      const centerGap = (other.s - car.s) * car.direction;
      const bumperGap = centerGap - (selfDims.halfL + otherDims.halfL);
      if (centerGap > 0 && bumperGap < 28) {
        const safeStopGap = 5.0;
        if (bumperGap <= safeStopGap) {
          cappedSpeed = 0;
          minSafeLeadS = other.s - car.direction * (selfDims.halfL + otherDims.halfL + 4.4);
        } else {
          const t = Math.max(0, (bumperGap - safeStopGap) / (28 - safeStopGap));
          cappedSpeed = Math.min(cappedSpeed, other.targetSpeedKmh * t);
        }
      }
    }

    // Safe following gap behind player SUV (so AI traffic never constantly contacts or passes through player)
    if (player && player.segmentId === car.segmentId) {
      const playerWorldLaneOffset = player.laneOffset * player.tripDirection;
      if (Math.abs(car.laneOffset - playerWorldLaneOffset) <= selfDims.halfW + playerHalfW + 0.85) {
        const centerGap = (player.s - car.s) * car.direction;
        const bumperGap = centerGap - (selfDims.halfL + playerHalfL);
        if (centerGap > 0 && bumperGap < 30) {
          const safeStopGap = 5.2;
          if (bumperGap <= safeStopGap) {
            cappedSpeed = 0;
            const clampS = player.s - car.direction * (selfDims.halfL + playerHalfL + 4.6);
            minSafeLeadS =
              minSafeLeadS === null
                ? clampS
                : car.direction === 1
                  ? Math.min(minSafeLeadS, clampS)
                  : Math.max(minSafeLeadS, clampS);
          } else {
            const t = Math.max(0, (bumperGap - safeStopGap) / (30 - safeStopGap));
            const leadSpeed =
              player.tripDirection === car.direction ? Math.max(0, player.speedKmh) : 0;
            cappedSpeed = Math.min(
              cappedSpeed,
              leadSpeed + (cappedSpeed - leadSpeed) * t
            );
          }
        }
      }
    }

    const ms = cappedSpeed * WORLD_MS_PER_KMH * (seg.simSpeedScale ?? 1.0);
    car.s += car.direction * ms * dt;
    if (minSafeLeadS !== null) {
      car.s =
        car.direction === 1 ? Math.min(car.s, minSafeLeadS) : Math.max(car.s, minSafeLeadS);
    }

    if (car.direction === 1 && car.s >= seg.worldLength) {
      if (seg.nextOptions.length > 0) {
        const nextOpt = seg.nextOptions[car.id % seg.nextOptions.length];
        seg = network.getSegment(nextOpt.targetSegmentId);
        car.segmentId = seg.id;
        car.s = 2;
        car.laneOffset = THREE.MathUtils.clamp(
          car.laneOffset,
          -seg.width * 0.35,
          seg.width * 0.35
        );
      } else {
        car.direction = -1;
        car.s = seg.worldLength - 4;
        car.laneOffset = Math.abs(car.laneOffset);
      }
    } else if (car.direction === -1 && car.s <= 0) {
      if (seg.prevOptions.length > 0) {
        const prevOpt = seg.prevOptions[car.id % seg.prevOptions.length];
        seg = network.getSegment(prevOpt.targetSegmentId);
        car.segmentId = seg.id;
        car.s = Math.max(2, seg.worldLength - 2);
        car.laneOffset = THREE.MathUtils.clamp(
          car.laneOffset,
          -seg.width * 0.35,
          seg.width * 0.35
        );
      } else {
        car.direction = 1;
        car.s = 4;
        car.laneOffset = -Math.abs(car.laneOffset);
      }
    }

    car.laneOffset = THREE.MathUtils.clamp(car.laneOffset, -seg.width * 0.42, seg.width * 0.42);
    const sample = network.sampleAtS(car.segmentId, car.s);
    const surf = network.getRoadSurfaceOffsetY(car.segmentId, car.s);
    car.worldPosition
      .copy(sample.position)
      .addScaledVector(sample.right, car.laneOffset);
    car.worldPosition.y += surf.dy;
    _forwardVec.copy(sample.tangent).multiplyScalar(car.direction);
    _targetVec.copy(car.worldPosition).add(_forwardVec);
    _lookMat.lookAt(car.worldPosition, _targetVec, UP_VEC);
    car.worldQuaternion.setFromRotationMatrix(_lookMat);
  }
}

export function createInitialExploreState(): ExploreModeState {
  return {
    active: false,
    position: new THREE.Vector3(),
    yaw: 0,
    pitch: 0.04,
    groundY: 0,
    walkDistanceM: 0,
  };
}

export function enterExploreMode(
  player: PlayerVehicleState,
  network: RouteNetwork,
  explore: ExploreModeState
): void {
  const sideOffset = new THREE.Vector3(-3.4, 0, 0).applyQuaternion(player.worldQuaternion);
  const targetPos = player.worldPosition.clone().add(sideOffset);
  const groundY = network.getExploreGroundHeight(targetPos.x, targetPos.z, player.worldPosition.y);
  explore.active = true;
  explore.groundY = groundY;
  explore.position.set(targetPos.x, groundY + 1.72, targetPos.z);

  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(player.worldQuaternion);
  explore.yaw = Math.atan2(-forward.x, -forward.z);
  explore.pitch = 0.04;
}

export function stepExploreMovement(
  network: RouteNetwork,
  explore: ExploreModeState,
  input: Pick<DriveControlsInput, 'throttle' | 'brake' | 'steerLeft' | 'steerRight'>,
  rawDt: number,
  lookDeltaYaw = 0,
  lookDeltaPitch = 0,
  sprint = false
): void {
  if (!explore.active) return;
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0 && lookDeltaYaw === 0 && lookDeltaPitch === 0) return;

  const turnInput = (input.steerLeft ? 1 : 0) - (input.steerRight ? 1 : 0);
  explore.yaw += turnInput * 1.85 * dt + lookDeltaYaw;
  explore.pitch = THREE.MathUtils.clamp(explore.pitch + lookDeltaPitch, -0.78, 0.78);

  const moveDir = (input.throttle ? 1 : 0) - (input.brake ? 1 : 0);
  if (moveDir !== 0 && dt > 0) {
    const walkSpeed = sprint ? 22.0 : 12.5; // Brisk scenic explore pace
    const step = moveDir * walkSpeed * dt;
    explore.position.x += -Math.sin(explore.yaw) * step;
    explore.position.z += -Math.cos(explore.yaw) * step;
    explore.walkDistanceM += Math.abs(step);
  }

  const nextGroundY = network.getExploreGroundHeight(
    explore.position.x,
    explore.position.z,
    explore.groundY
  );
  explore.groundY = nextGroundY;
  explore.position.y = nextGroundY + 1.72;
}

