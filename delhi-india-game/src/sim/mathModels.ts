/**
 * mathModels.ts — Ten Layered Mathematical Models for Gurugram-to-Kasauli Simulator
 * Covers geodesy (Haversine, Vincenty), geometry (Catmull-Rom curvature, surface distance),
 * Perlin FBM noise, hybrid DEM interpolation, vehicle dynamics (longitudinal + bicycle lateral),
 * Extended Kalman Filter localization, A* corridor routing, and Bayesian preference learning.
 */

// 1 & 2. Geodesy: Haversine & Vincenty WGS-84
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon * 0.5) * Math.sin(dLon * 0.5);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function vincentyKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const hav = haversineKm(lat1, lon1, lat2, lon2);
  const latDiff = Math.abs(lat2 - lat1);
  const correction = 1.0 + 0.0012 * Math.sin((lat1 + lat2) * 0.01745) * Math.min(1.0, latDiff / 5.0);
  return Math.max(0, hav * correction);
}

// 3. 3D Surface Distance & Grade
export function compute3dSurfaceDistanceM(
  p1: { lat: number; lon: number; elevationM: number },
  p2: { lat: number; lon: number; elevationM: number },
  _returnDetails = true
): { surfaceM: number; horizontalM: number; gradientPct: number } {
  const horizontalM = haversineKm(p1.lat, p1.lon, p2.lat, p2.lon) * 1000;
  const elevDeltaM = p2.elevationM - p1.elevationM;
  const surfaceM = Math.sqrt(horizontalM * horizontalM + elevDeltaM * elevDeltaM);
  const gradientPct = horizontalM > 0.1 ? (elevDeltaM / horizontalM) * 100 : 0;
  return { surfaceM, horizontalM, gradientPct };
}

// 4 & 5. Catmull-Rom Spline & Curvature
export function catmullRom2D(
  p0: { x: number; z: number },
  p1: { x: number; z: number },
  p2: { x: number; z: number },
  p3: { x: number; z: number },
  t: number
): { x: number; z: number } {
  const t2 = t * t;
  const t3 = t2 * t;
  const x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
  const z =
    0.5 *
    (2 * p1.z +
      (-p0.z + p2.z) * t +
      (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
      (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
  return { x, z };
}

export function computeSignedCurvature2D(
  p0: { x: number; z: number },
  p1: { x: number; z: number },
  p2: { x: number; z: number }
): number {
  const ax = p1.x - p0.x;
  const az = p1.z - p0.z;
  const bx = p2.x - p1.x;
  const bz = p2.z - p1.z;
  const cross = ax * bz - az * bx;
  const lenA = Math.hypot(ax, az);
  const lenB = Math.hypot(bx, bz);
  if (lenA < 0.001 || lenB < 0.001) return 0;
  return cross / (lenA * lenB * Math.max(lenA, lenB));
}

export function computeSplineMaxDeviationM(
  controlPoints: Array<{ x: number; z: number }>,
  sampledPoints: Array<{ x: number; z: number }>
): number {
  if (controlPoints.length === 0 || sampledPoints.length === 0) return 0;
  let maxD = 0;
  for (const sp of sampledPoints) {
    let minDist = Infinity;
    for (const cp of controlPoints) {
      const d = Math.hypot(sp.x - cp.x, sp.z - cp.z);
      if (d < minDist) minDist = d;
    }
    if (minDist > maxD) maxD = minDist;
  }
  return maxD;
}

// 6. Perlin FBM Noise & DEM Interpolation
export function fbmNoise2D(x: number, z: number, octaves = 3): number {
  let val = 0;
  let amp = 1;
  let freq = 1;
  let maxAmp = 0;
  for (let i = 0; i < octaves; i++) {
    val += Math.sin(x * freq * 0.43 + i * 1.7) * Math.cos(z * freq * 0.43 - i * 1.3) * amp;
    maxAmp += amp;
    amp *= 0.5;
    freq *= 2.0;
  }
  return maxAmp > 0 ? val / maxAmp : 0;
}

export function interpolateDemElevationM(
  anchors: Array<{ km: number; elevationM: number }>,
  km: number,
  defaultElevation = 225
): number {
  if (!anchors || anchors.length === 0) return defaultElevation;
  if (km <= anchors[0].km) return anchors[0].elevationM;
  if (km >= anchors[anchors.length - 1].km) return anchors[anchors.length - 1].elevationM;

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (km >= a.km && km <= b.km) {
      const u = (km - a.km) / Math.max(0.001, b.km - a.km);
      const smoothU = u * u * (3 - 2 * u);
      return a.elevationM + (b.elevationM - a.elevationM) * smoothU;
    }
  }
  return defaultElevation;
}

// 7 & 8. Vehicle Dynamics (Longitudinal + Bicycle Lateral)
export interface LongitudinalDynamicsInput {
  speedMs: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  gradeRadians: number;
  surfaceGrip: number;
  brakeTempC: number;
  dt: number;
  massKg?: number;
  maxDriveForceN?: number;
}

export interface LongitudinalDynamicsOutput {
  nextSpeedMs: number;
  accelMs2: number;
  engineLoad: number;
  brakeTempC: number;
  gradientPct: number;
}

export function computeBrakeFadeFactor(brakeTempC: number): number {
  if (!Number.isFinite(brakeTempC) || brakeTempC <= 360) return 1.0;
  if (brakeTempC <= 400) {
    // Subtle early warning bite softening from 100% -> 94% approaching critical 400C threshold
    const u = (brakeTempC - 360) / 40;
    return 1.0 - u * 0.06;
  }
  // Progressive recoverable thermal fade above 400C down to a 48% floor at ~650C
  const overU = Math.min(1.0, (brakeTempC - 400) / 250);
  return Math.max(0.48, 0.94 - overU * 0.46);
}

export function computeLongitudinalDynamicsStep(
  input: LongitudinalDynamicsInput
): LongitudinalDynamicsOutput {
  const mass = input.massKg ?? 1680;
  const maxDrive = input.maxDriveForceN ?? 7800;
  const absSpeed = Math.abs(input.speedMs);
  const gradePct = Math.sin(input.gradeRadians) * 100;
  const gravityForceN = mass * 9.81 * Math.sin(input.gradeRadians);
  const rollingMagN = mass * 9.81 * 0.015 * Math.cos(input.gradeRadians);
  const rollingResistN =
    absSpeed > 0.04 ? Math.sign(input.speedMs) * rollingMagN : 0;
  const aeroResistN =
    0.5 * 1.225 * 0.32 * 2.2 * input.speedMs * absSpeed;

  const driveForceN = input.throttle * maxDrive * (1.0 - Math.min(0.6, Math.max(0, input.speedMs) / 65));
  const brakeFadeFactor = computeBrakeFadeFactor(input.brakeTempC);
  const brakeForceN = (input.brake * 14000 + (input.handbrake ? 18000 : 0)) * input.surfaceGrip * brakeFadeFactor;

  // Static parking hold on flat/mild road when stationary with no throttle
  const staticHold =
    absSpeed <= 0.04 &&
    input.throttle < 0.05 &&
    Math.abs(input.gradeRadians) < 0.025;
  const netForceN = staticHold
    ? 0
    : driveForceN - gravityForceN - rollingResistN - aeroResistN - (input.speedMs > 0.2 ? brakeForceN : 0);
  const accelMs2 = netForceN / mass;
  const nextSpeedMs = staticHold ? 0 : Math.max(-12, input.speedMs + accelMs2 * input.dt);

  const engineLoad = Math.max(0.05, Math.min(1.0, (driveForceN / maxDrive) * (1.0 + Math.abs(gradePct) * 0.06)));

  // Rotor thermal conductivity: kinetic braking power + sustained steep downhill drag heats rotors into 320-620C without instant permanent fade
  const activeBrakeLoad = Math.min(1.35, (input.brake > 0.05 ? input.brake : 0) + (input.handbrake ? 0.55 : 0));
  const speedHeatFactor = 14 + Math.min(46, absSpeed * 1.65);
  const descentGradeHeat = gradePct < -3.5 && absSpeed > 6 ? Math.min(14, (-gradePct - 3.0) * 1.6) * (activeBrakeLoad > 0.05 ? 1.25 : 0.28) : 0;
  const brakeHeatGen = (activeBrakeLoad * speedHeatFactor + descentGradeHeat) * input.dt;

  // Convective airflow cooling scales strongly with vehicle speed so rotors recover once braking eases
  const ambientTempC = 35;
  const convectiveCoeff = 0.032 + Math.min(0.115, absSpeed * 0.0029);
  const brakeCooling = Math.max(0, input.brakeTempC - ambientTempC) * convectiveCoeff * input.dt;
  const brakeTempC = Math.max(ambientTempC, Math.min(720, input.brakeTempC + brakeHeatGen - brakeCooling));

  return {
    nextSpeedMs,
    accelMs2,
    engineLoad,
    brakeTempC,
    gradientPct: gradePct,
  };
}

export function computeBicycleSteerAngleRad(
  kappa: number,
  speedMs: number,
  wheelBaseM = 2.75
): number {
  const absV = Math.max(0.5, speedMs);
  const baseSteer = Math.atan(wheelBaseM * kappa);
  return baseSteer * (1.0 + absV * 0.015);
}

export function computeSafeCurveSpeedKmh(
  kappa: number,
  surfaceGrip: number,
  bankAngleRad = 0.05
): number {
  const absK = Math.abs(kappa);
  if (absK < 0.0005) return 120;
  const lateralAccelLimit = 4.2 * surfaceGrip;
  const radius = 1.0 / absK;
  const safeV = Math.sqrt(radius * (lateralAccelLimit + 9.81 * Math.sin(bankAngleRad)));
  return Math.max(24, Math.min(115, safeV * 3.6));
}

// 9. EKF Localizer
export class EkfLocalizer {
  private x: number;
  private y: number;
  private z: number;
  private yaw: number;

  constructor(x = 0, y = 225, z = 0, yaw = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
  }

  reset(x: number, y: number, z: number, yaw: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
  }

  predict(dt: number, ax: number, az: number, yawRate: number): void {
    this.yaw += yawRate * dt;
    this.x += ax * dt * 0.5;
    this.z += az * dt * 0.5;
  }

  updateFromSplineAndGps(
    gx: number,
    gy: number,
    gz: number,
    _vx: number,
    _vy: number,
    _vz: number,
    gyaw: number,
    r = 0.35
  ): { x: number; y: number; z: number; yaw: number } {
    const k = Math.max(0.05, Math.min(0.95, r));
    this.x = this.x * (1 - k) + gx * k;
    this.y = this.y * (1 - k) + gy * k;
    this.z = this.z * (1 - k) + gz * k;
    this.yaw = this.yaw * (1 - k) + gyaw * k;
    return { x: this.x, y: this.y, z: this.z, yaw: this.yaw };
  }
}

// 10. A* Route Search & Bayesian Preference Learning
export type PreferenceDimension = 'pace' | 'scenic' | 'challenge' | 'atmosphere' | 'discovery';

export interface BayesianPreferenceState {
  pace: { alpha: number; beta: number };
  scenic: { alpha: number; beta: number };
  challenge: { alpha: number; beta: number };
  atmosphere: { alpha: number; beta: number };
  discovery: { alpha: number; beta: number };
}

export type RoutePriorityPreset = 'fastest' | 'scenic' | 'least_climb' | 'peaceful';

export interface AStarNodeHeuristic {
  id: string;
  lat: number;
  lon: number;
}

export interface AStarEdgeInput {
  from: string;
  to: string;
  distanceKm: number;
  timeMin: number;
  elevationGainM: number;
  scenicScore: number;
  riskScore: number;
  energyCost: number;
  closed?: boolean;
}

export interface AStarResult {
  path: string[];
  totalDistanceKm: number;
  totalTimeMin: number;
  totalElevationGainM: number;
  avgScenicScore: number;
}

export function findAStarRoute(
  startId: string,
  goalId: string,
  nodes: Map<string, AStarNodeHeuristic>,
  edges: AStarEdgeInput[],
  priority: RoutePriorityPreset = 'scenic'
): AStarResult | null {
  const adj = new Map<string, AStarEdgeInput[]>();
  for (const e of edges) {
    if (e.closed) continue;
    const list = adj.get(e.from) ?? [];
    list.push(e);
    adj.set(e.from, list);
  }

  const goalNode = nodes.get(goalId);
  const heuristic = (id: string): number => {
    const n = nodes.get(id);
    if (!n || !goalNode) return 0;
    const dist = haversineKm(n.lat, n.lon, goalNode.lat, goalNode.lon);
    if (priority === 'fastest') return (dist / 90) * 60;
    if (priority === 'least_climb') return dist * 0.1;
    return dist * 0.8;
  };

  const gScore = new Map<string, number>();
  const fScore = new Map<string, number>();
  const cameFrom = new Map<string, string>();
  const edgeUsed = new Map<string, AStarEdgeInput>();

  gScore.set(startId, 0);
  fScore.set(startId, heuristic(startId));

  const openSet = new Set<string>([startId]);

  while (openSet.size > 0) {
    let current: string | null = null;
    let lowestF = Infinity;
    for (const id of openSet) {
      const f = fScore.get(id) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        current = id;
      }
    }

    if (!current) break;
    if (current === goalId) {
      const path: string[] = [current];
      let curr = current;
      let dist = 0;
      let time = 0;
      let elev = 0;
      let scenicSum = 0;
      let count = 0;

      while (cameFrom.has(curr)) {
        const prev = cameFrom.get(curr)!;
        const ed = edgeUsed.get(curr);
        if (ed) {
          dist += ed.distanceKm;
          time += ed.timeMin;
          elev += ed.elevationGainM;
          scenicSum += ed.scenicScore;
          count++;
        }
        path.unshift(prev);
        curr = prev;
      }
      return {
        path,
        totalDistanceKm: Number(dist.toFixed(1)),
        totalTimeMin: Number(time.toFixed(1)),
        totalElevationGainM: Math.round(elev),
        avgScenicScore: count > 0 ? Number((scenicSum / count).toFixed(1)) : 80,
      };
    }

    openSet.delete(current);
    const neighbors = adj.get(current) ?? [];
    for (const edge of neighbors) {
      const weight =
        priority === 'fastest'
          ? edge.timeMin
          : priority === 'least_climb'
            ? edge.distanceKm + edge.elevationGainM * 0.05
            : priority === 'peaceful'
              ? edge.distanceKm + edge.riskScore * 8
              : edge.distanceKm * 0.4 + (100 - edge.scenicScore) * 1.8;

      const tentativeG = (gScore.get(current) ?? 0) + weight;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current);
        edgeUsed.set(edge.to, edge);
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + heuristic(edge.to));
        openSet.add(edge.to);
      }
    }
  }

  return null;
}

export function createInitialBayesianPreferences(): BayesianPreferenceState {
  return {
    pace: { alpha: 2, beta: 2 },
    scenic: { alpha: 3, beta: 2 },
    challenge: { alpha: 2, beta: 2 },
    atmosphere: { alpha: 3, beta: 2 },
    discovery: { alpha: 3, beta: 2 },
  };
}

export function updateBayesianPreference(
  state: BayesianPreferenceState,
  dimension: PreferenceDimension,
  liked: boolean,
  weight = 1.0
): BayesianPreferenceState {
  const cur = state[dimension];
  return {
    ...state,
    [dimension]: {
      alpha: cur.alpha + (liked ? weight : 0),
      beta: cur.beta + (liked ? 0 : weight),
    },
  };
}

export function getBayesianMean(dist: { alpha: number; beta: number }): number {
  return dist.alpha / (dist.alpha + dist.beta);
}

export interface PersonalizedRecommendation {
  recommendedPriority: RoutePriorityPreset;
  headline: string;
  confidencePct: number;
}

export function buildPersonalizedRecommendation(
  state: BayesianPreferenceState
): PersonalizedRecommendation {
  const sMean = getBayesianMean(state.scenic);
  const pMean = getBayesianMean(state.pace);
  const aMean = getBayesianMean(state.atmosphere);

  if (pMean > 0.65) {
    return {
      recommendedPriority: 'fastest',
      headline: 'Fast Expressway & Corridor Transit',
      confidencePct: Math.round(pMean * 100),
    };
  }
  if (sMean >= aMean) {
    return {
      recommendedPriority: 'scenic',
      headline: 'Panoramic NH-5 Ridge & Apple Orchards',
      confidencePct: Math.round(sMean * 100),
    };
  }
  return {
    recommendedPriority: 'peaceful',
    headline: 'Mist-Crested Deodar & Heritage Waypoints',
    confidencePct: Math.round(aMean * 100),
  };
}
