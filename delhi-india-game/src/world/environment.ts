import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  computeRoadBankAngleRad,
  HillVisibilityMode,
  LiveWeatherOverride,
  TimeOfDayMode,
  WeatherMode,
} from '../sim/vehiclePhysics';
import { fbmNoise2D, haversineKm } from '../sim/mathModels';
import { ridgedMultifractal1D, ridgedMultifractal2D } from './ridgeNoise';
import {
  DEFAULT_START_TIME_HOURS,
  evaluateContinuousTimeLighting,
  presetModeToTimeHours,
} from '../sim/timeOfDay';
import {
  applyWeatherVisuals,
  createRoadStencilMaterial,
  LightingResult,
  MaterialLibrary,
} from './materials';
import {
  classifyBiomeAt,
  computeBiomeLayerWeightsFromMix,
  computeTerrainLayerWeights,
  getBiomeFloraProfile,
} from './biomes';
import {
  getPanRouteCityPath,
  interpolatePanRouteAtU,
} from './panNorthIndiaRoute';
import {
  createStateLandmarkObject,
  getOpenMountainSightlinePolicy,
  getCityLandmarkKinds,
  isMountainSection,
  shouldPlaceDenseTrees,
  type StateLandmarkKind,
} from './stateLandmarks';
import {
  computeDistantRidgeAtmosphere,
  GeofencedMicroClimate,
} from './weatherState';
import {
  applyHimachalLandmarkGlow,
  createHimachalLandmark,
  type HimachalLandmarkHandle,
} from './himachalLandmarks';
import {
  evaluateHimalayanConditions,
  type HimalayanNightGlow,
} from '../sim/himalayanConditions';
import {
  computeCorridorCutFill,
  sampleBakedTerrain,
} from './terrainBake';
import { SPEED_CAMERA_ZONES } from '../sim/turnNotifications';
import { HIGHWAY_TRAFFIC_CAMERAS } from '../sim/trafficCameras';
import {
  buildBankedRampRibbon,
  createChandigarhChowkRoundabout,
  createChandigarhSector17,
  createChandigarhWelcomeArch,
  createChevronSign,
  createCloverleafInterchange,
  createCrossFlyoverBridge,
  createCtuBusShelter,
  createDwarkaWarrenTrussBridge,
  createGianiDhaba,
  createGreenRoofHillHouse,
  createHighMastTower,
  createHighwaySign,
  createHighwayTunnelPortal,
  createInterchangeByStyle,
  createKalkaShimlaTrainRig,
  createParkedCarCluster,
  createParwanooTimberTrail,
  createRestStop,
  createSahaChowkLandmark,
  createSpeedBreaker,
  createSpeedCameraGantry,
  createTataMystSanctuary,
  createTollPlaza,
  createTrafficCameraMast,
  createTrafficSignalGantry,
  createTransmissionPylon,
  createWhiteBuildingLandmark,
  createZirakpurCommercialFlank,
} from './models';
import {
  CHANDIGARH_CROSS_AVENUES,
  CHANDIGARH_SECTORS,
  RoadSegmentRuntime,
  RouteNetwork,
} from './routeGraph';
import { placeProceduralSignage } from './signage';
import { buildNonMonotonicCityBuildings, CityClusterSpec } from './cityBuildings';

export interface WorldEnvironment {
  group: THREE.Group;
  applyWeather: (
    weather: WeatherMode,
    timeOfDay: TimeOfDayMode | number,
    altitudeFactor: number,
    hillVisibility?: HillVisibilityMode,
    liveWeather?: LiveWeatherOverride | null,
    microClimate?: GeofencedMicroClimate | null,
    routeProgress01?: number,
    elevationM?: number
  ) => LightingResult;
  setShivalikReliefScale: (reliefScale: number) => void;
  updateDynamic: (
    dt: number,
    playerPos: THREE.Vector3,
    weather: WeatherMode,
    microClimate?: GeofencedMicroClimate | null,
    playerSpeedKmh?: number,
    playerYaw?: number
  ) => void;
  setSceneryVisible: (visible: boolean) => void;
  dispose: () => void;
}

const UP = new THREE.Vector3(0, 1, 0);

function buildRoadRibbonGeometry(
  network: RouteNetwork,
  seg: RoadSegmentRuntime,
  width: number,
  yOffset: number
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const surf = network.getRoadSurfaceOffsetY(seg.id, sample.s);
    const py = sample.position.y + surf.dy + yOffset;
    const halfW = width * 0.5;
    const tilt = computeRoadBankAngleRad(seg, sample.s);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const rxVec = sample.right.x * cosT;
    const ryVec = sinT;
    const rzVec = sample.right.z * cosT;

    const lx = sample.position.x - rxVec * halfW;
    const ly = py - ryVec * halfW;
    const lz = sample.position.z - rzVec * halfW;
    const rx = sample.position.x + rxVec * halfW;
    const ry = py + ryVec * halfW;
    const rz = sample.position.z + rzVec * halfW;

    const vIdx = i * 6;
    positions[vIdx] = lx;
    positions[vIdx + 1] = ly;
    positions[vIdx + 2] = lz;
    positions[vIdx + 3] = rx;
    positions[vIdx + 4] = ry;
    positions[vIdx + 5] = rz;

    const uvIdx = i * 4;
    const vCoord = sample.s / 20;
    uvs[uvIdx] = 0;
    uvs[uvIdx + 1] = vCoord;
    uvs[uvIdx + 2] = 1;
    uvs[uvIdx + 3] = vCoord;

    if (i < count - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a lateral-offset road verge ribbon (e.g. Chandigarh terracotta footpaths & cycle tracks)
 */
function buildLateralRibbonGeometry(
  network: RouteNetwork,
  seg: RoadSegmentRuntime,
  lateralOffset: number,
  width: number,
  yOffset: number
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const surf = network.getRoadSurfaceOffsetY(seg.id, sample.s);
    const py = sample.position.y + surf.dy + yOffset;
    const halfW = width * 0.5;
    const cx = sample.position.x + sample.right.x * lateralOffset;
    const cz = sample.position.z + sample.right.z * lateralOffset;

    const vIdx = i * 6;
    positions[vIdx] = cx - sample.right.x * halfW;
    positions[vIdx + 1] = py;
    positions[vIdx + 2] = cz - sample.right.z * halfW;
    positions[vIdx + 3] = cx + sample.right.x * halfW;
    positions[vIdx + 4] = py;
    positions[vIdx + 5] = cz + sample.right.z * halfW;

    const uvIdx = i * 4;
    const vCoord = sample.s / 5.5;
    uvs[uvIdx] = 0;
    uvs[uvIdx + 1] = vCoord;
    uvs[uvIdx + 2] = 1;
    uvs[uvIdx + 3] = vCoord;

    if (i < count - 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a continuous 3D crash barrier / guardrail / striped NJ barrier ribbon with proper length-tiled UVs
 */
function buildBarrierStripGeometry(
  seg: RoadSegmentRuntime,
  lateralOffset: number,
  halfWidth: number,
  height: number,
  baseYOffset = 0.03,
  tileMeters = 4.6
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const tilt = computeRoadBankAngleRad(seg, sample.s);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const cx = sample.position.x + sample.right.x * cosT * lateralOffset;
    const cz = sample.position.z + sample.right.z * cosT * lateralOffset;
    const y0 = sample.position.y + sinT * lateralOffset + baseYOffset;
    const y1 = y0 + height;

    const idx = i * 12;
    positions[idx] = cx - sample.right.x * halfWidth;
    positions[idx + 1] = y0;
    positions[idx + 2] = cz - sample.right.z * halfWidth;

    positions[idx + 3] = cx - sample.right.x * halfWidth;
    positions[idx + 4] = y1;
    positions[idx + 5] = cz - sample.right.z * halfWidth;

    positions[idx + 6] = cx + sample.right.x * halfWidth;
    positions[idx + 7] = y1;
    positions[idx + 8] = cz + sample.right.z * halfWidth;

    positions[idx + 9] = cx + sample.right.x * halfWidth;
    positions[idx + 10] = y0;
    positions[idx + 11] = cz + sample.right.z * halfWidth;

    const uCoord = sample.s / tileMeters;
    const uvIdx = i * 8;
    uvs[uvIdx] = uCoord;
    uvs[uvIdx + 1] = 0;
    uvs[uvIdx + 2] = uCoord;
    uvs[uvIdx + 3] = 1;
    uvs[uvIdx + 4] = uCoord;
    uvs[uvIdx + 5] = 1;
    uvs[uvIdx + 6] = uCoord;
    uvs[uvIdx + 7] = 0;

    if (i < count - 1) {
      const a = i * 4;
      const na = (i + 1) * 4;
      indices.push(a, a + 1, na, a + 1, na + 1, na);
      indices.push(a + 1, a + 2, na + 1, a + 2, na + 2, na + 1);
      indices.push(a + 2, a + 3, na + 2, a + 3, na + 3, na + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildRoadEmbankmentGeometry(
  seg: RoadSegmentRuntime,
  topWidth: number,
  depthDown: number,
  tileMeters = 10
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const colors = new Float32Array(count * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const halfTop = topWidth * 0.5;
    const halfBot = halfTop + depthDown * 0.28;
    const yTop = sample.position.y - 0.1;
    const yBot = sample.position.y - depthDown;

    const idx = i * 12;
    positions[idx] = sample.position.x - sample.right.x * halfTop;
    positions[idx + 1] = yTop;
    positions[idx + 2] = sample.position.z - sample.right.z * halfTop;

    positions[idx + 3] = sample.position.x - sample.right.x * halfBot;
    positions[idx + 4] = yBot;
    positions[idx + 5] = sample.position.z - sample.right.z * halfBot;

    positions[idx + 6] = sample.position.x + sample.right.x * halfTop;
    positions[idx + 7] = yTop;
    positions[idx + 8] = sample.position.z + sample.right.z * halfTop;

    positions[idx + 9] = sample.position.x + sample.right.x * halfBot;
    positions[idx + 10] = yBot;
    positions[idx + 11] = sample.position.z + sample.right.z * halfBot;

    const uCoord = sample.s / tileMeters;
    const uvIdx = i * 8;
    uvs[uvIdx] = uCoord;
    uvs[uvIdx + 1] = 1;
    uvs[uvIdx + 2] = uCoord;
    uvs[uvIdx + 3] = 0;
    uvs[uvIdx + 4] = uCoord;
    uvs[uvIdx + 5] = 1;
    uvs[uvIdx + 6] = uCoord;
    uvs[uvIdx + 7] = 0;

    const vc = i * 12;
    const topShade = 0.92;
    const botShade = 0.68;
    colors[vc] = topShade * 0.9;
    colors[vc + 1] = topShade;
    colors[vc + 2] = topShade * 0.82;
    colors[vc + 3] = botShade * 0.9;
    colors[vc + 4] = botShade;
    colors[vc + 5] = botShade * 0.82;
    colors[vc + 6] = topShade * 0.9;
    colors[vc + 7] = topShade;
    colors[vc + 8] = topShade * 0.82;
    colors[vc + 9] = botShade * 0.9;
    colors[vc + 10] = botShade;
    colors[vc + 11] = botShade * 0.82;

    if (i < count - 1) {
      const a = i * 4;
      const na = (i + 1) * 4;
      indices.push(a, a + 1, na, a + 1, na + 1, na);
      indices.push(a + 2, na + 2, a + 3, a + 3, na + 2, na + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a terrain-following shoulder/embankment ribbon. The inner ring meets the
 * asphalt edge exactly; successive rings blend to the sampled terrain height with
 * a smoothstep so there is no floating road or angular seam.
 */
function buildTerrainBlendedShoulderGeometry(
  seg: RoadSegmentRuntime,
  innerHalfWidth: number,
  blendWidth: number,
  terrainHeightAt: (x: number, z: number) => number,
  tileMeters = 8
): THREE.BufferGeometry {
  const rings = [0, 0.28, 0.58, 1];
  const ringCount = rings.length;
  const count = seg.samples.length;
  const vertsPerSample = ringCount * 2;
  const positions = new Float32Array(count * vertsPerSample * 3);
  const uvs = new Float32Array(count * vertsPerSample * 2);
  const colors = new Float32Array(count * vertsPerSample * 3);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const roadEdgeY = sample.position.y - 0.06;
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      for (let r = 0; r < ringCount; r++) {
        const ring = rings[r];
        const lateral = innerHalfWidth + blendWidth * ring;
        const x = sample.position.x + sample.right.x * side * lateral;
        const z = sample.position.z + sample.right.z * side * lateral;
        const terrainY = terrainHeightAt(x, z);
        const blend = THREE.MathUtils.smoothstep(ring, 0, 1);
        const y = roadEdgeY + (terrainY - roadEdgeY) * blend;
        const vi = i * vertsPerSample + sideIdx * ringCount + r;
        positions[vi * 3] = x;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = z;
        uvs[vi * 2] = ring;
        uvs[vi * 2 + 1] = sample.s / tileMeters;
        const shade = 0.78 + 0.22 * (1 - ring);
        colors[vi * 3] = shade * 0.9;
        colors[vi * 3 + 1] = shade;
        colors[vi * 3 + 2] = shade * 0.84;
      }
    }

    if (i < count - 1) {
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        for (let r = 0; r < ringCount - 1; r++) {
          const a = i * vertsPerSample + sideIdx * ringCount + r;
          const b = (i + 1) * vertsPerSample + sideIdx * ringCount + r;
          const c = a + 1;
          const d = b + 1;
          if (sideIdx === 1) {
            indices.push(a, c, b, b, c, d);
          } else {
            indices.push(a, b, c, b, d, c);
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function orientOnRoad(
  obj: THREE.Object3D,
  seg: RoadSegmentRuntime,
  t: number
): void {
  const idx = Math.min(
    seg.samples.length - 1,
    Math.max(0, Math.round(t * (seg.samples.length - 1)))
  );
  const sample = seg.samples[idx];
  obj.position.copy(sample.position);
  const lookTarget = sample.position.clone().add(sample.tangent);
  obj.lookAt(lookTarget);
}

/**
 * Tier-scaled build budgets from the adaptive governor. Defaults reproduce the
 * pre-governor geometry exactly.
 */
export interface EnvironmentQuality {
  /** Multiplier for terrain mesh subdivisions (0.2–1). */
  terrainDetail: number;
  /** Multiplier for rain/mist/splash particles (0.1–1). */
  particleScale: number;
  /** Multiplier for instanced foliage counts (0.1–1). */
  foliageDensity: number;
  /** Absolute rain streak budget for this tier. */
  rainParticles: number;
}

export const DEFAULT_ENVIRONMENT_QUALITY: EnvironmentQuality = {
  terrainDetail: 1,
  particleScale: 1,
  foliageDensity: 1,
  rainParticles: 1800,
};

export function buildWorldEnvironment(
  scene: THREE.Scene,
  network: RouteNetwork,
  mats: MaterialLibrary,
  isSoftwareGl: boolean,
  quality: EnvironmentQuality = DEFAULT_ENVIRONMENT_QUALITY
): WorldEnvironment {
  const terrainDetail = THREE.MathUtils.clamp(quality.terrainDetail, 0.2, 1);
  const particleScale = THREE.MathUtils.clamp(quality.particleScale, 0.1, 1);
  const rainBudget = Math.max(120, Math.round(quality.rainParticles));
  const scaled = (base: number, floor: number) => Math.max(floor, Math.round(base * terrainDetail));
  const group = new THREE.Group();
  group.name = 'NCRToKasauliWorld';
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  // 1. Atmospheric Sky, Procedural Skybox Dome & Fog (kept within camera.far so horizon never clips)
  const sky = new Sky();
  sky.scale.setScalar(2200);
  group.add(sky);

  const skyDomeGeo = new THREE.SphereGeometry(2050, 32, 20);
  geometriesToDispose.push(skyDomeGeo);
  const skyDomeMesh = new THREE.Mesh(skyDomeGeo, mats.skyDomeMat);
  skyDomeMesh.frustumCulled = false;
  group.add(skyDomeMesh);

  scene.background = new THREE.Color(0xbcd4e6);
  scene.fog = new THREE.FogExp2(0xbcd4e6, 0.00048);

  // 2. Environmental Lighting
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x4b5e3c, 1.38);
  group.add(hemi);

  const dirLight = new THREE.DirectionalLight(0xfff1d6, 2.35);
  dirLight.position.set(220, 320, 140);
  if (!isSoftwareGl) {
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 20;
    dirLight.shadow.camera.far = 900;
    const d = 150;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    dirLight.shadow.normalBias = 0.02;
  }
  group.add(dirLight);
  group.add(dirLight.target);
  const atmosphereObjects = new Set<THREE.Object3D>([
    sky,
    skyDomeMesh,
    hemi,
    dirLight,
  ]);

  // Monsoon & Mountain Ascent 3D Rain Streak System (wind-slanted torrential sheets)
  const rainCount = isSoftwareGl ? Math.max(160, Math.round(rainBudget * 0.45)) : rainBudget;
  const rainPositions = new Float32Array(rainCount * 2 * 3);
  const rainDropSeeds: Array<{
    ox: number;
    oy: number;
    oz: number;
    speed: number;
    len: number;
  }> = [];
  for (let i = 0; i < rainCount; i++) {
    const ox = (Math.random() - 0.5) * 86;
    const oy = Math.random() * 34 - 2;
    const oz = (Math.random() - 0.5) * 90;
    const speed = 34 + Math.random() * 18;
    const len = 1.65 + Math.random() * 1.45;
    rainDropSeeds.push({ ox, oy, oz, speed, len });
    const pIdx = i * 6;
    rainPositions[pIdx] = ox;
    rainPositions[pIdx + 1] = oy;
    rainPositions[pIdx + 2] = oz;
    rainPositions[pIdx + 3] = ox + 0.22 * len;
    rainPositions[pIdx + 4] = oy + len;
    rainPositions[pIdx + 5] = oz + 0.14 * len;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xc6d6e6,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  geometriesToDispose.push(rainGeo);
  materialsToDispose.push(rainMat);
  const rainStreaks = new THREE.LineSegments(rainGeo, rainMat);
  rainStreaks.visible = false;
  rainStreaks.frustumCulled = false;
  group.add(rainStreaks);

  // Soft multi-lobed organic cloud/mist wisp texture (no harsh circular dot artifacts)
  const mistCanvas = document.createElement('canvas');
  mistCanvas.width = 128;
  mistCanvas.height = 128;
  const mistCtx = mistCanvas.getContext('2d')!;
  const lobes = [
    { cx: 64, cy: 64, r: 46, a: 0.16 },
    { cx: 48, cy: 58, r: 34, a: 0.12 },
    { cx: 80, cy: 60, r: 32, a: 0.11 },
    { cx: 62, cy: 74, r: 34, a: 0.11 },
  ];
  for (const lobe of lobes) {
    const g = mistCtx.createRadialGradient(lobe.cx, lobe.cy, 2, lobe.cx, lobe.cy, lobe.r);
    g.addColorStop(0, `rgba(238, 244, 250, ${lobe.a})`);
    g.addColorStop(0.45, `rgba(224, 234, 244, ${(lobe.a * 0.45).toFixed(3)})`);
    g.addColorStop(0.82, `rgba(220, 231, 242, ${(lobe.a * 0.12).toFixed(3)})`);
    g.addColorStop(1, 'rgba(220, 231, 242, 0)');
    mistCtx.fillStyle = g;
    mistCtx.fillRect(0, 0, 128, 128);
  }
  const mistTex = new THREE.CanvasTexture(mistCanvas);

  // Road-surface Rain Splash / Mist Wash (skimming low over wet asphalt in torrential rain)
  const splashCount = Math.max(24, Math.round((isSoftwareGl ? 130 : 300) * particleScale));
  const splashPositions = new Float32Array(splashCount * 3);
  const splashSeeds: Array<{ ox: number; oy: number; oz: number; driftX: number; driftZ: number }> = [];
  for (let i = 0; i < splashCount; i++) {
    const ox = (Math.random() - 0.5) * 64;
    const oy = 0.15 + Math.random() * 1.1;
    const oz = (Math.random() - 0.5) * 72;
    splashSeeds.push({
      ox,
      oy,
      oz,
      driftX: (Math.random() - 0.5) * 2.2,
      driftZ: (Math.random() - 0.5) * 2.2,
    });
    splashPositions[i * 3] = ox;
    splashPositions[i * 3 + 1] = oy;
    splashPositions[i * 3 + 2] = oz;
  }
  const splashGeo = new THREE.BufferGeometry();
  splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPositions, 3));
  const splashMat = new THREE.PointsMaterial({
    map: mistTex,
    size: 4.2,
    color: 0xd9e4ef,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    sizeAttenuation: true,
  });
  geometriesToDispose.push(splashGeo);
  materialsToDispose.push(splashMat);
  const rainSplashPoints = new THREE.Points(splashGeo, splashMat);
  rainSplashPoints.visible = false;
  rainSplashPoints.frustumCulled = false;
  group.add(rainSplashPoints);

  // Near-Corridor Drifting Mist Wisps (height-fog & Kasauli climb)
  const mistCount = Math.max(20, Math.round((isSoftwareGl ? 110 : 240) * particleScale));
  const mistPositions = new Float32Array(mistCount * 3);
  const mistSeeds: Array<{ ox: number; oy: number; oz: number; driftX: number; driftZ: number }> = [];
  for (let i = 0; i < mistCount; i++) {
    const ox = (Math.random() - 0.5) * 136;
    const oy = -1.5 + Math.random() * 17;
    const oz = (Math.random() - 0.5) * 150;
    mistSeeds.push({
      ox,
      oy,
      oz,
      driftX: (Math.random() - 0.5) * 2.8,
      driftZ: 1.4 + Math.random() * 3.2,
    });
    mistPositions[i * 3] = ox;
    mistPositions[i * 3 + 1] = oy;
    mistPositions[i * 3 + 2] = oz;
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPositions, 3));
  const mistMat = new THREE.PointsMaterial({
    map: mistTex,
    size: 22,
    color: 0xe6eef6,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    sizeAttenuation: true,
  });
  geometriesToDispose.push(mistGeo);
  materialsToDispose.push(mistMat);
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  mistPoints.visible = false;
  mistPoints.frustumCulled = false;
  group.add(mistPoints);

  // Large Mountain Valley & Ridge Fog Banks (volumetric-style low clouds during Kasauli ascent)
  const bankCount = Math.max(16, Math.round((isSoftwareGl ? 68 : 140) * particleScale));
  const bankPositions = new Float32Array(bankCount * 3);
  const bankSeeds: Array<{ ox: number; oy: number; oz: number; driftX: number; driftZ: number }> = [];
  for (let i = 0; i < bankCount; i++) {
    const ox = (Math.random() - 0.5) * 210;
    const oy = -7.0 + Math.random() * 28;
    const oz = (Math.random() - 0.5) * 230;
    bankSeeds.push({
      ox,
      oy,
      oz,
      driftX: (Math.random() - 0.5) * 1.8,
      driftZ: 0.9 + Math.random() * 2.1,
    });
    bankPositions[i * 3] = ox;
    bankPositions[i * 3 + 1] = oy;
    bankPositions[i * 3 + 2] = oz;
  }
  const bankGeo = new THREE.BufferGeometry();
  bankGeo.setAttribute('position', new THREE.BufferAttribute(bankPositions, 3));
  const bankMat = new THREE.PointsMaterial({
    map: mistTex,
    size: 74,
    color: 0xe4ecf4,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    sizeAttenuation: true,
  });
  geometriesToDispose.push(bankGeo);
  materialsToDispose.push(bankMat);
  const fogBanksPoints = new THREE.Points(bankGeo, bankMat);
  fogBanksPoints.visible = false;
  fogBanksPoints.frustumCulled = false;
  group.add(fogBanksPoints);

  // Rear Tire Spray Particle System (kicks up water mist behind rear tires on wet asphalt)
  const sprayCount = Math.max(16, Math.round((isSoftwareGl ? 64 : 140) * particleScale));
  const sprayPositions = new Float32Array(sprayCount * 3);
  const spraySeeds: Array<{
    ox: number;
    oy: number;
    oz: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
  }> = [];
  for (let i = 0; i < sprayCount; i++) {
    const wheelSide = i % 2 === 0 ? -0.92 : 0.92;
    spraySeeds.push({
      ox: wheelSide + (Math.random() - 0.5) * 0.28,
      oy: 0.16 + Math.random() * 0.4,
      oz: 1.45 + Math.random() * 1.8,
      vx: wheelSide * (0.45 + Math.random() * 0.65),
      vy: 0.9 + Math.random() * 1.4,
      vz: 2.5 + Math.random() * 4.5,
      life: Math.random(),
    });
  }
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
  const sprayMat = new THREE.PointsMaterial({
    map: mistTex,
    size: 1.55,
    color: 0xe2ecf5,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    sizeAttenuation: true,
  });
  geometriesToDispose.push(sprayGeo);
  materialsToDispose.push(sprayMat);
  const tireSprayPoints = new THREE.Points(sprayGeo, sprayMat);
  tireSprayPoints.visible = false;
  tireSprayPoints.frustumCulled = false;
  group.add(tireSprayPoints);

  // Haryana Plains Asphalt Heat Shimmer (subtle shimmering refraction band 75m ahead on hot dry afternoons)
  const heatShimmerUniforms = {
    uTime: { value: 0 },
    uStrength: { value: 0 },
  };
  const heatShimmerGeo = new THREE.PlaneGeometry(18, 6.5, 1, 1);
  const heatShimmerMat = new THREE.ShaderMaterial({
    uniforms: heatShimmerUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        float fadeX = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
        float fadeY = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
        float wave = 0.5 + 0.5 * sin(vUv.x * 38.0 + uTime * 7.5 + sin(vUv.y * 22.0 - uTime * 4.2));
        float alpha = fadeX * fadeY * wave * 0.14 * uStrength;
        gl_FragColor = vec4(0.98, 0.92, 0.78, alpha);
      }
    `,
  });
  geometriesToDispose.push(heatShimmerGeo);
  materialsToDispose.push(heatShimmerMat);
  const heatShimmerMesh = new THREE.Mesh(heatShimmerGeo, heatShimmerMat);
  heatShimmerMesh.visible = false;
  heatShimmerMesh.frustumCulled = false;
  group.add(heatShimmerMesh);

  // Register atmospheric particle layers in atmosphereObjects so ?legacy=0 preserves full Phase 4 sky/fog/rain
  atmosphereObjects.add(rainStreaks);
  atmosphereObjects.add(rainSplashPoints);
  atmosphereObjects.add(mistPoints);
  atmosphereObjects.add(fogBanksPoints);
  atmosphereObjects.add(tireSprayPoints);
  atmosphereObjects.add(heatShimmerMesh);

  let latestLighting = applyWeatherVisuals(
    'summer',
    DEFAULT_START_TIME_HOURS,
    mats,
    scene,
    sky,
    hemi,
    dirLight,
    rainStreaks,
    0,
    'auto',
    null,
    skyDomeMesh
  );

  // 3. Pre-sample road points for collision-free placement & road-conforming mountain terrain
  const allRoadPts: Array<{
    x: number;
    y: number;
    z: number;
    halfW: number;
    isHill: boolean;
  }> = [];
  for (const seg of network.segmentList) {
    const isHillSeg =
      seg.roadClass === 'hill_nahan' ||
      seg.roadClass === 'hill_myst' ||
      seg.id === 'pinjore_nh5' ||
      seg.id === 'nh5_narkanda' ||
      seg.id === 'himalayan_expy_dharampur' ||
      seg.id === 'uttarakhand_dehradun' ||
      seg.id === 'kgp_uttarakhand';
    const stepM = isHillSeg ? 14 : 28;
    for (let s = 0; s <= seg.worldLength; s += stepM) {
      const pt = network.sampleAtS(seg.id, s);
      allRoadPts.push({
        x: pt.position.x,
        y: pt.position.y,
        z: pt.position.z,
        halfW: seg.width * 0.5,
        isHill: isHillSeg,
      });
    }
  }
  const hillRoadPts = allRoadPts.filter((p) => p.isHill || p.z < -15700);
  const plainsRoadPts = allRoadPts.filter((p) => !p.isHill && p.z > -17100);

  type RoadGridPt = (typeof allRoadPts)[number];
  const buildRoadGrid = (pts: RoadGridPt[], cellSize: number) => {
    const grid = new Map<string, RoadGridPt[]>();
    for (const p of pts) {
      const gx = Math.floor(p.x / cellSize);
      const gz = Math.floor(p.z / cellSize);
      const key = `${gx},${gz}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(p);
    }
    return { grid, cellSize };
  };
  const allRoadGrid = buildRoadGrid(allRoadPts, 120);
  const hillRoadGrid = buildRoadGrid(hillRoadPts, 120);
  const plainsRoadGrid = buildRoadGrid(plainsRoadPts, 200);

  const isCustomPan = network.isCustomPanRoute;
  const panPlan = network.customPanPlan;
  const panEndPos =
    isCustomPan && network.segmentList.length > 0
      ? network.segmentList[network.segmentList.length - 1].samples[
          network.segmentList[network.segmentList.length - 1].samples.length - 1
        ].position
      : null;

  const isNearAnyRoad = (x: number, z: number, margin: number): boolean => {
    const gx = Math.floor(x / allRoadGrid.cellSize);
    const gz = Math.floor(z / allRoadGrid.cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = allRoadGrid.grid.get(`${gx + ox},${gz + oz}`);
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const rp = bucket[j];
          const clearDist = rp.halfW + margin;
          const dx = x - rp.x;
          const dz = z - rp.z;
          if (dx * dx + dz * dz < clearDist * clearDist) return true;
        }
      }
    }
    return false;
  };

  // Road-clearance clamping helper shared by both canonical hills and custom Pan-North India corridors
  const clampVerticesBelowRoad = (
    posAttrRef: THREE.BufferAttribute,
    heights: Float32Array,
    roadGridRef: { grid: Map<string, RoadGridPt[]>; cellSize: number }
  ): void => {
    for (let i = 0; i < posAttrRef.count; i++) {
      const wx = posAttrRef.getX(i);
      const wz = posAttrRef.getZ(i);
      let hy = heights[i];
      const hgx = Math.floor(wx / roadGridRef.cellSize);
      const hgz = Math.floor(wz / roadGridRef.cellSize);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = roadGridRef.grid.get(`${hgx + ox},${hgz + oz}`);
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j++) {
            const rp = bucket[j];
            const dist = Math.hypot(wx - rp.x, wz - rp.z);
            const hardClear = rp.halfW + 15.5;
            if (dist < hardClear) {
              hy = Math.min(hy, rp.y - 1.65);
            } else if (dist < hardClear + 18) {
              const frac = (dist - hardClear) / 18;
              hy = Math.min(hy, rp.y - 1.65 + frac * 4.2);
            }
          }
        }
      }
      if (hy !== heights[i]) {
        heights[i] = hy;
        posAttrRef.setY(i, hy);
      }
    }
  };

  const getCustomPanTerrainY = (
    wx: number,
    wz: number,
    naturalOnly = false
  ): number => {
    const natY = network.getApproximateTerrainHeight(wx, wz);
    if (naturalOnly) return natY;
    let bestD2 = Infinity;
    let bestRoadY = natY;
    let bestHalfW = 8;
    const gx = Math.floor(wx / allRoadGrid.cellSize);
    const gz = Math.floor(wz / allRoadGrid.cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = allRoadGrid.grid.get(`${gx + ox},${gz + oz}`);
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const rp = bucket[j];
          const dx = wx - rp.x;
          const dz = wz - rp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestRoadY = rp.y;
            bestHalfW = rp.halfW;
          }
        }
      }
    }
    if (bestD2 < (bestHalfW + 18) * (bestHalfW + 18)) {
      const d = Math.sqrt(bestD2);
      if (d <= bestHalfW) return bestRoadY - 0.05;
      const u = (d - bestHalfW) / 18;
      const smooth = u * u * (3 - 2 * u);
      return (bestRoadY - 0.05) * (1 - smooth) + natY * smooth;
    }
    return natY;
  };

  let getSculptedHillY = (wx: number, wz: number): number =>
    network.getApproximateTerrainHeight(wx, wz);

  if (isCustomPan && panPlan) {
    // Unified Multivariable Heightfield Terrain Mesh for custom Pan-North India routes
    const panRouteCities = getPanRouteCityPath(panPlan.start, panPlan.end);
    let routeMinX = Infinity;
    let routeMaxX = -Infinity;
    let routeMinZ = Infinity;
    let routeMaxZ = -Infinity;
    for (const city of panRouteCities) {
      const cx = (city.lon - 77.0) * 3000;
      const cz = (30.0 - city.lat) * 800;
      routeMinX = Math.min(routeMinX, cx);
      routeMaxX = Math.max(routeMaxX, cx);
      routeMinZ = Math.min(routeMinZ, cz);
      routeMaxZ = Math.max(routeMaxZ, cz);
    }
    const panMargin = 6500;
    const panSpanX = Math.max(12000, routeMaxX - routeMinX + panMargin * 2);
    const panSpanZ = Math.max(18000, routeMaxZ - routeMinZ + panMargin * 2);
    const panCenterX = (routeMinX + routeMaxX) * 0.5;
    const panCenterZ = (routeMinZ + routeMaxZ) * 0.5;
    const panSegX = scaled(
      isSoftwareGl ? 96 : THREE.MathUtils.clamp(Math.round(panSpanX / 80), 160, 280),
      48
    );
    const panSegZ = scaled(
      isSoftwareGl ? 170 : THREE.MathUtils.clamp(Math.round(panSpanZ / 80), 160, 380),
      64
    );
    const panGeo = new THREE.PlaneGeometry(panSpanX, panSpanZ, panSegX, panSegZ);
    panGeo.rotateX(-Math.PI / 2);
    const panPos = panGeo.attributes.position as THREE.BufferAttribute;
    const panColors = new Float32Array(panPos.count * 3);
    const panHeights = new Float32Array(panPos.count);
    const panStride = panSegX + 1;
    const panStepX = panSpanX / panSegX;
    const panStepZ = panSpanZ / panSegZ;

    const panCumKm: number[] = [0];
    for (let i = 1; i < panRouteCities.length; i++) {
      panCumKm.push(
        panCumKm[i - 1] +
          haversineKm(
            panRouteCities[i - 1].lat,
            panRouteCities[i - 1].lon,
            panRouteCities[i].lat,
            panRouteCities[i].lon
          )
      );
    }
    const panTotalKm = Math.max(1, panCumKm[panCumKm.length - 1]);
    const panRoutePoints = panRouteCities.map((city) => ({
      x: (city.lon - 77.0) * 3000,
      z: (30.0 - city.lat) * 800,
    }));
    const samplePanColorAt = (wx: number, wz: number) => {
      let bestD2 = Infinity;
      let bestKm = 0;
      for (let i = 0; i < panRoutePoints.length - 1; i++) {
        const a = panRoutePoints[i];
        const b = panRoutePoints[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len2 = dx * dx + dz * dz || 1;
        const t = THREE.MathUtils.clamp(
          ((wx - a.x) * dx + (wz - a.z) * dz) / len2,
          0,
          1
        );
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        const d2 = (wx - px) * (wx - px) + (wz - pz) * (wz - pz);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestKm = panCumKm[i] + (panCumKm[i + 1] - panCumKm[i]) * t;
        }
      }
      return interpolatePanRouteAtU(panPlan.start, panPlan.end, bestKm / panTotalKm);
    };

    const cUrban = new THREE.Color(0x9a907c);
    const cPlainsCrop = new THREE.Color(0x5f9e3a);
    const cPlainsMustard = new THREE.Color(0xe0b62f);
    const cAravalliOchre = new THREE.Color(0xc9763c);
    const cShivalik = new THREE.Color(0x2f7a3a);
    const cHimalaya = new THREE.Color(0x5b6f86);
    const cPanRock = new THREE.Color(0x8a7763);
    const cPanSnow = new THREE.Color(0xf4f8ff);
    const cPanHaze = new THREE.Color();
    const pTmp = new THREE.Color();

    for (let i = 0; i < panPos.count; i++) {
      const wx = panPos.getX(i) + panCenterX;
      const wz = panPos.getZ(i) + panCenterZ;
      const hy = getCustomPanTerrainY(wx, wz);
      panHeights[i] = hy;
      panPos.setXYZ(i, wx, hy, wz);
    }
    // Terrain is already stitched to the road by getCustomPanTerrainY; do not
    // re-clamp it below the road or uphill cut slopes get flattened into shelves.

    for (let r = 0; r <= panSegZ; r++) {
      for (let c = 0; c <= panSegX; c++) {
        const i = r * panStride + c;
        const wx = panPos.getX(i);
        const hy = panHeights[i];
        const wz = panPos.getZ(i);
        const hx = c < panSegX ? panHeights[i + 1] : hy;
        const hz = r < panSegZ ? panHeights[i + panStride] : hy;
        const slope = Math.hypot((hx - hy) / panStepX, (hz - hy) / panStepZ);

        const panSmp = samplePanColorAt(wx, wz);
        const localElevationM = Math.max(panSmp.elevationM, 252 + Math.max(0, hy) / 0.14);
        const w = computeBiomeLayerWeightsFromMix(
          panSmp.biomeWeights,
          wx,
          wz,
          localElevationM,
          slope
        );
        const mustardBand =
          0.5 + 0.5 * Math.sin(wx * 0.0052 + wz * 0.0039) * Math.cos(wx * 0.0029);
        const plainsR =
          cPlainsCrop.r * (1 - mustardBand * 0.35) + cPlainsMustard.r * (mustardBand * 0.35);
        const plainsG =
          cPlainsCrop.g * (1 - mustardBand * 0.35) + cPlainsMustard.g * (mustardBand * 0.35);
        const plainsB =
          cPlainsCrop.b * (1 - mustardBand * 0.35) + cPlainsMustard.b * (mustardBand * 0.35);

        pTmp.setRGB(
          w.urban * cUrban.r +
            w.plains * plainsR +
            w.aravalli_desert * cAravalliOchre.r +
            w.shivalik_foothills * cShivalik.r +
            w.high_himalaya * cHimalaya.r +
            w.sandstoneRock * cPanRock.r +
            w.snowline * cPanSnow.r,
          w.urban * cUrban.g +
            w.plains * plainsG +
            w.aravalli_desert * cAravalliOchre.g +
            w.shivalik_foothills * cShivalik.g +
            w.high_himalaya * cHimalaya.g +
            w.sandstoneRock * cPanRock.g +
            w.snowline * cPanSnow.g,
          w.urban * cUrban.b +
            w.plains * plainsB +
            w.aravalli_desert * cAravalliOchre.b +
            w.shivalik_foothills * cShivalik.b +
            w.high_himalaya * cHimalaya.b +
            w.sandstoneRock * cPanRock.b +
            w.snowline * cPanSnow.b
        );
        const patchiness = 0.88 + 0.22 * (0.5 + 0.5 * fbmNoise2D(wx * 0.0028, wz * 0.0028, 2));
        pTmp.multiplyScalar(patchiness);
        cPanHaze.setHex(panSmp.fogColorHex);
        const hazeAmount = Math.min(
          0.32,
          Math.max(
            0,
            (Math.abs(wz - panCenterZ) / Math.max(1, panSpanZ * 0.5)) * 0.12 +
              Math.max(0, panSmp.elevationM - 2200) / 9000
          )
        );
        pTmp.lerp(cPanHaze, hazeAmount);
        panColors[i * 3] = pTmp.r;
        panColors[i * 3 + 1] = pTmp.g;
        panColors[i * 3 + 2] = pTmp.b;
      }
    }
    panGeo.setAttribute('color', new THREE.BufferAttribute(panColors, 3));
    panGeo.computeVertexNormals();
    geometriesToDispose.push(panGeo);
    const panMesh = new THREE.Mesh(panGeo, mats.terrainHills);
    panMesh.receiveShadow = true;
    group.add(panMesh);

    getSculptedHillY = getCustomPanTerrainY;
  } else {
  // Giant Multi-Layered Biome Plains Mesh (Haryana arid agricultural fields -> Punjab green fields -> Chandigarh & Doon apron)
  const plainsSegX = scaled(isSoftwareGl ? 64 : 108, 32);
  const plainsSegZ = scaled(isSoftwareGl ? 92 : 156, 46);
  const plainsGeo = new THREE.PlaneGeometry(16000, 28000, plainsSegX, plainsSegZ);
  plainsGeo.rotateX(-Math.PI / 2);
  const plainsPosAttr = plainsGeo.attributes.position as THREE.BufferAttribute;
  const plainsColors = new Float32Array(plainsPosAttr.count * 3);
  const pDrySoil = new THREE.Color(0xb89668);
  const pHaryanaAg = new THREE.Color(0x9a8955);
  const pGreenField = new THREE.Color(0x5c8a42);
  const pChdLush = new THREE.Color(0x4b8742);
  const pDoonForest = new THREE.Color(0x356e39);
  const pTmpC = new THREE.Color();

  for (let i = 0; i < plainsPosAttr.count; i++) {
    const wx = plainsPosAttr.getX(i) - 600;
    const wz = plainsPosAttr.getZ(i) - 12000;
    let py = -0.55;

    // Gentle rugged off-road Haryanvi agricultural/bund micro-relief attenuated near roadways
    const rawMicro =
      Math.sin(wx * 0.0085 + wz * 0.004) * 1.15 +
      Math.cos(wz * 0.011 - wx * 0.005) * 0.85;
    let minRoadD2 = Infinity;
    const pgx = Math.floor(wx / plainsRoadGrid.cellSize);
    const pgz = Math.floor(wz / plainsRoadGrid.cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = plainsRoadGrid.grid.get(`${pgx + ox},${pgz + oz}`);
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const rp = bucket[j];
          const dx = wx - rp.x;
          const dz = wz - rp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < minRoadD2) minRoadD2 = d2;
        }
      }
    }
    const roadClear = Math.max(0, Math.min(1, (Math.sqrt(minRoadD2) - 42) / 55));
    py += rawMicro * roadClear;
    if (wz < -15900 && wx > -260) {
      py -= Math.min(8, (-15900 - wz) * 0.012);
    }

    plainsPosAttr.setXYZ(i, wx, py, wz);

    const biome = classifyBiomeAt(wx, wz, py);
    const patchNoise = 0.5 + 0.5 * Math.sin(wx * 0.0042) * Math.cos(wz * 0.0038);
    if (biome === 'haryana_arid_plains') {
      pTmpC.copy(pDrySoil).lerp(pHaryanaAg, patchNoise);
    } else if (biome === 'delhi_ncr_urban') {
      pTmpC.copy(pHaryanaAg).lerp(pGreenField, 0.35 + patchNoise * 0.55);
    } else if (biome === 'chandigarh_garden_city') {
      pTmpC.copy(pChdLush).lerp(pGreenField, patchNoise * 0.35);
    } else if (biome === 'uttarakhand_sal_valley') {
      pTmpC.copy(pDoonForest).lerp(pGreenField, patchNoise * 0.25);
    } else {
      pTmpC.copy(pGreenField);
    }
    plainsColors[i * 3] = pTmpC.r;
    plainsColors[i * 3 + 1] = pTmpC.g;
    plainsColors[i * 3 + 2] = pTmpC.b;
  }
  plainsGeo.setAttribute('color', new THREE.BufferAttribute(plainsColors, 3));
  plainsGeo.computeVertexNormals();
  geometriesToDispose.push(plainsGeo);
  const plainsMesh = new THREE.Mesh(plainsGeo, mats.terrainPlains);
  plainsMesh.receiveShadow = true;
  group.add(plainsMesh);

  const getCanonicalSculptedHillY = (wx: number, wz: number): number => {
    let natY = network.getApproximateTerrainHeight(wx, wz) - 4;

    if (wx < -540 && wz < -15600) {
      // Keep western NH-44 Punjab Doaba corridor toward Amritsar flat plains
      natY = Math.min(natY, 8.8);
    } else if (wz > -16800 && wx < 220) {
      const fade = Math.max(0, Math.min(1, (-16000 - wz) / 800));
      natY = Math.min(natY, fade * 8.5);
    } else if (wz > -17250 && wx < -160) {
      // Keep Chandigarh Sector Grid terrace gently graded below avenues (10-15m ASL road surface)
      const chdFade = Math.max(0, Math.min(1, (-16800 - wz) / 450));
      natY = Math.min(natY, 7.2 + chdFade * 3.5);
    }

    // Carve valley gorge along winding mountain stream
    const streamX = 480 + Math.sin((wz + 20600) * 0.008) * 140;
    const distStream = Math.abs(wx - streamX);
    if (distStream < 90 && wz < -18600) {
      natY -= (1 - distStream / 90) * 26;
    }

    let bestD2 = Infinity;
    let bestRoadY = natY;
    let bestHalfW = 8;
    let weightedSumY = 0;
    let weightTotal = 0;
    const hgx = Math.floor(wx / hillRoadGrid.cellSize);
    const hgz = Math.floor(wz / hillRoadGrid.cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = hillRoadGrid.grid.get(`${hgx + ox},${hgz + oz}`);
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const rp = bucket[j];
          const dx = wx - rp.x;
          const dz = wz - rp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestRoadY = rp.y;
            bestHalfW = rp.halfW;
          }
          if (d2 < 105 * 105) {
            const w = 1 / (d2 + 120);
            weightedSumY += (rp.y - 1.7) * w;
            weightTotal += w;
          }
        }
      }
    }

    if (bestD2 < 115 * 115 && weightTotal > 0) {
      const d = Math.sqrt(bestD2);
      // Keep a narrow safe shelf at the asphalt edge only: real mountain roads
      // have steep cut slopes rising within a few metres, not a 115 m flat pad.
      const strictClearM = Math.max(12, bestHalfW + 6);
      const roadFloorY = bestRoadY - 1.75;
      if (d < strictClearM) return roadFloorY;
      const blendedRoadY = weightedSumY / weightTotal;
      const u = Math.max(0, Math.min(1, (d - strictClearM) / 55));
      const smooth = u * u * (3 - 2 * u);
      return blendedRoadY * (1 - smooth) + natY * smooth;
    }

    return natY;
  };
  getSculptedHillY = getCanonicalSculptedHillY;

  const getPlateauSculptedHillY = (wx: number, wz: number): number => {
    let hy = getCanonicalSculptedHillY(wx, wz);
    const dPeace = Math.hypot(wx - 460, wz + 20920);
    if (dPeace < 68) {
      const blend = Math.max(0, Math.min(1, (dPeace - 36) / 32));
      const smooth = blend * blend * (3 - 2 * blend);
      hy = 292.6 * (1 - smooth) + hy * smooth;
    }
    return hy;
  };

  // Sculpted Shivalik -> Kasauli -> Narkanda Topographic DEM Mesh
  const hillSegs = scaled(isSoftwareGl ? 175 : 280, 88);
  const hillGeo = new THREE.PlaneGeometry(6600, 8800, hillSegs, hillSegs);
  hillGeo.rotateX(-Math.PI / 2);
  const posAttr = hillGeo.attributes.position as THREE.BufferAttribute;
  const hillColors = new Float32Array(posAttr.count * 3);
  const hillHeights = new Float32Array(posAttr.count);
  const hillStride = hillSegs + 1;
  const hillStepX = 6600 / hillSegs;
  const hillStepZ = 8800 / hillSegs;
  const cLow = new THREE.Color(0x5c6e42);
  const cMid = new THREE.Color(0x3e5432);
  const cPineRidge = new THREE.Color(0x2b4027);
  const cRock = new THREE.Color(0x6e6859);
  const cCliff = new THREE.Color(0x887f70);
  const cSnowCrest = new THREE.Color(0xc8d6df);
  const tmpC = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const wx = posAttr.getX(i) + 350;
    const wz = posAttr.getZ(i) - 20050;
    const hy = getPlateauSculptedHillY(wx, wz);
    hillHeights[i] = hy;
    posAttr.setXYZ(i, wx, hy, wz);
  }
  clampVerticesBelowRoad(posAttr, hillHeights, hillRoadGrid);
  for (let r = 0; r <= hillSegs; r++) {
    for (let c = 0; c <= hillSegs; c++) {
      const i = r * hillStride + c;
      const wx = posAttr.getX(i);
      const hy = hillHeights[i];
      const wz = posAttr.getZ(i);
      const hx = c < hillSegs ? hillHeights[i + 1] : hy;
      const hz = r < hillSegs ? hillHeights[i + hillStride] : hy;
      const slope = Math.hypot((hx - hy) / hillStepX, (hz - hy) / hillStepZ);
      const layerWeights = computeTerrainLayerWeights(wx, wz, hy, slope);
      const bake = sampleBakedTerrain(wx, wz);

      if (bake.rockWeight > 0.48 || (slope > 0.64 && hy > 30)) {
        tmpC.copy(cCliff).lerp(cRock, Math.min(0.85, 0.35 + bake.rockWeight * 0.45));
      } else if (hy > 420) {
        tmpC.copy(cPineRidge).lerp(cSnowCrest, Math.min(0.14, (hy - 420) / 700));
      } else if (hy > 265) {
        tmpC
          .copy(cPineRidge)
          .lerp(cRock, Math.min(0.4, layerWeights.sandstoneRock * 0.35 + bake.screeWeight * 0.38));
      } else if (hy > 140) {
        tmpC
          .copy(cMid)
          .lerp(cRock, Math.min(0.32, layerWeights.sandstoneRock * 0.3 + bake.screeWeight * 0.3));
      } else if (hy > 36) {
        tmpC.copy(cLow).lerp(cMid, Math.min(0.85, 0.48 + bake.flowAccum * 0.35));
      } else {
        tmpC
          .copy(cLow)
          .lerp(cMid, (layerWeights.pineForestFloor + layerWeights.lushGrass + bake.vegetationWeight) * 0.34);
      }

      hillColors[i * 3] = tmpC.r;
      hillColors[i * 3 + 1] = tmpC.g;
      hillColors[i * 3 + 2] = tmpC.b;
    }
  }
  hillGeo.setAttribute('color', new THREE.BufferAttribute(hillColors, 3));
  hillGeo.computeVertexNormals();
  geometriesToDispose.push(hillGeo);

  const hillMesh = new THREE.Mesh(hillGeo, mats.terrainHills);
  hillMesh.receiveShadow = true;
  group.add(hillMesh);

  // Dedicated Uttarakhand Mussoorie / Dehradun Shivalik Forested Foothill DEM Mesh
  const ukSegX = scaled(isSoftwareGl ? 48 : 96, 24);
  const ukSegZ = scaled(isSoftwareGl ? 96 : 186, 48);
  const ukHillGeo = new THREE.PlaneGeometry(2400, 10200, ukSegX, ukSegZ);
  ukHillGeo.rotateX(-Math.PI / 2);
  const ukPosAttr = ukHillGeo.attributes.position as THREE.BufferAttribute;
  const ukColors = new Float32Array(ukPosAttr.count * 3);
  const ukHeights = new Float32Array(ukPosAttr.count);
  const ukStride = ukSegX + 1;
  const ukStepX = 2400 / ukSegX;
  const ukStepZ = 10200 / ukSegZ;
  for (let i = 0; i < ukPosAttr.count; i++) {
    const wx = ukPosAttr.getX(i) + 1250;
    const wz = ukPosAttr.getZ(i) - 9100;
    const hy = getCanonicalSculptedHillY(wx, wz);
    ukHeights[i] = hy;
    ukPosAttr.setXYZ(i, wx, hy, wz);
  }
  clampVerticesBelowRoad(ukPosAttr, ukHeights, hillRoadGrid);
  for (let r = 0; r <= ukSegZ; r++) {
    for (let c = 0; c <= ukSegX; c++) {
      const i = r * ukStride + c;
      const hy = ukHeights[i];
      const hx = c < ukSegX ? ukHeights[i + 1] : hy;
      const hz = r < ukSegZ ? ukHeights[i + ukStride] : hy;
      const slope = Math.hypot((hx - hy) / ukStepX, (hz - hy) / ukStepZ);
      if (slope > 0.56 && hy > 24) {
        tmpC.copy(cCliff).lerp(cRock, 0.36);
      } else if (hy > 90) {
        tmpC.copy(cPineRidge).lerp(cMid, 0.42);
      } else {
        tmpC.copy(cMid).lerp(cLow, 0.52);
      }
      ukColors[i * 3] = tmpC.r;
      ukColors[i * 3 + 1] = tmpC.g;
      ukColors[i * 3 + 2] = tmpC.b;
    }
  }
  ukHillGeo.setAttribute('color', new THREE.BufferAttribute(ukColors, 3));
  ukHillGeo.computeVertexNormals();
  geometriesToDispose.push(ukHillGeo);
  const ukHillMesh = new THREE.Mesh(ukHillGeo, mats.terrainHills);
  ukHillMesh.receiveShadow = true;
  group.add(ukHillMesh);
  }

  // 4. Multi-Layer Distant Shivalik & High Himalayan Horizon Ridges + Uttarakhand Range
  const farMountainGroup = new THREE.Group();
  farMountainGroup.name = 'FarHimalayanHorizon';
  const buildRidgeBand = (
    span: number,
    baseHeight: number,
    segments: number,
    seedPhase: number,
    mat: THREE.Material
  ) => {
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const segs = Math.max(segments, 180);
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = (u - 0.5) * span;
      const env = Math.sin(u * Math.PI);
      const n1 = ridgedMultifractal1D(u * 4.2 + seedPhase * 3.1, 5, 101);
      const n2 = ridgedMultifractal1D(u * 11.7 - seedPhase * 2.2, 4, 211);
      const n3 = ridgedMultifractal1D(u * 26.5 + seedPhase * 5.3, 3, 307);
      // Sharp needle spires break the silhouette into true jagged Himalayan crests.
      const spire = Math.pow(Math.abs(Math.sin(u * Math.PI * 19 + seedPhase * 4.1)), 7) * 0.16;
      const profile = THREE.MathUtils.smoothstep(
        0.16 + (n1 * 0.58 + n2 * 0.24 + n3 * 0.1) * 1.55 + spire,
        0.12,
        0.94
      );
      const ridgeH =
        baseHeight *
        (0.3 + 0.7 * profile) *
        (0.26 + 0.74 * Math.pow(env, 0.72));
      pos.push(x, -40, 0, x, ridgeH, 0);
      // Dark shadowed valley base -> fully lit crest (multiplied by the material tint).
      col.push(0.4, 0.42, 0.45, 1, 1, 1);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    geometriesToDispose.push(g);
    return new THREE.Mesh(g, mat);
  };

  // Camera-anchored 360° jagged horizon panorama (pan-North routes). Each ring is a
  // closed silhouette wall with a vertical atmosphere gradient and snow-capped crests,
  // so distant ranges read clearly no matter the heading or the camera far plane.
  const buildHorizonRing = (
    radius: number,
    baseHeight: number,
    crestHeight: number,
    seed: number,
    segments: number,
    baseColorHex: number,
    crestColorHex: number,
    snowColorHex: number,
    snowlineFrac: number,
    mat: THREE.Material
  ): THREE.Mesh => {
    const segs = Math.max(96, segments);
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const base = new THREE.Color(baseColorHex);
    const crest = new THREE.Color(crestColorHex);
    const snow = new THREE.Color(snowColorHex);
    const top = new THREE.Color();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      const n1 = ridgedMultifractal2D(ux * 2.6 + seed * 4.1, uz * 2.6 - seed * 1.7, 5, 101);
      const n2 = ridgedMultifractal2D(ux * 7.3 - seed * 2.3, uz * 7.3 + seed * 3.9, 4, 211);
      const n3 = ridgedMultifractal2D(ux * 17.1 + seed * 1.3, uz * 17.1 - seed * 4.4, 3, 307);
      // Sharp needle spires break the silhouette into true jagged Himalayan crests.
      const spire = Math.pow(Math.abs(Math.sin(a * 23 + seed * 4.7)), 9) * 0.14;
      const profile = THREE.MathUtils.clamp((n1 * 0.3 + n2 * 0.4 + n3 * 0.3) * 1.9, 0, 1);
      const pointed = Math.pow(profile, 2.4);
      const hFrac = Math.min(1.12, 0.1 + 1.0 * pointed + spire);
      const topY = baseHeight + crestHeight * hFrac;
      const x = ux * radius;
      const z = uz * radius;
      pos.push(x, -160, z, x, topY, z);
      col.push(base.r, base.g, base.b);
      const snowMix = THREE.MathUtils.clamp(
        (hFrac - snowlineFrac) / Math.max(0.05, 1 - snowlineFrac),
        0,
        1
      );
      top.copy(crest).lerp(snow, snowMix);
      col.push(top.r, top.g, top.b);
      if (i < segs) {
        const k = i * 2;
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    geometriesToDispose.push(g);
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    return mesh;
  };

  const frontRidgeMat = new THREE.MeshStandardMaterial({
    color: 0x587166,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
    vertexColors: true,
    fog: false,
  });
  const midBrownRidgeMat = new THREE.MeshStandardMaterial({
    color: 0x7c93a5,
    roughness: 0.9,
    metalness: 0.02,
    side: THREE.DoubleSide,
    vertexColors: true,
    fog: false,
  });
  const oliveCrestRidgeMat = new THREE.MeshStandardMaterial({
    color: 0x7c93a5,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
    vertexColors: true,
    fog: false,
  });
  const farRidgeMat = new THREE.MeshStandardMaterial({
    color: 0xb5c8d9,
    roughness: 0.86,
    metalness: 0.02,
    side: THREE.DoubleSide,
    vertexColors: true,
    fog: false,
  });
  materialsToDispose.push(frontRidgeMat, midBrownRidgeMat, oliveCrestRidgeMat, farRidgeMat);

  const himalayaBackdrop = new THREE.Group();
  himalayaBackdrop.name = 'HimalayaDistanceBackdrop';
  farMountainGroup.add(himalayaBackdrop);

  if (!isCustomPan) {
    const shivalikOuter = buildRidgeBand(9600, 560, 96, 0.4, frontRidgeMat);
    shivalikOuter.position.set(200, 18, -22150);
    himalayaBackdrop.add(shivalikOuter);

    const shivalikMid = buildRidgeBand(10400, 720, 96, 1.15, oliveCrestRidgeMat);
    shivalikMid.position.set(160, 26, -22850);
    himalayaBackdrop.add(shivalikMid);

    const himalayaBack = buildRidgeBand(11600, 860, 110, 1.7, farRidgeMat);
    himalayaBack.position.set(200, 45, -23450);
    himalayaBackdrop.add(himalayaBack);

    const ukRange = buildRidgeBand(5800, 360, 68, 2.5, midBrownRidgeMat);
    ukRange.rotation.y = -Math.PI / 2;
    ukRange.position.set(2250, 0, -7400);
    farMountainGroup.add(ukRange);
  } else if (panPlan && panEndPos && panPlan.peakElevationM >= 900) {
    // Three-layer hazy Himalayan horizon for custom Pan-North routes, tinted by route fog colour
    const policy = getOpenMountainSightlinePolicy();
    const endSample = panPlan.samples[panPlan.samples.length - 1];
    const fogTint = new THREE.Color(endSample ? endSample.fogColorHex : 0xbcd6ea);
    const mainEndX = (panPlan.end.lon - 77.0) * 3000;
    const mainEndZ = (30.0 - panPlan.end.lat) * 800;
    const mainEndY = Math.max(0, (panPlan.end.elevation_m - 252) * 0.14);
    const baseColors = [0x587166, 0x7c93a5, 0xb5c8d9];
    const seedPhases = [0.7, 1.65, 2.45];
    for (let li = 0; li < policy.layers.length; li++) {
      const layer = policy.layers[li];
      const ridgeColor = new THREE.Color(baseColors[li % baseColors.length]).lerp(
        fogTint,
        layer.hazeStrength * 0.62
      );
      const ridgeMat = new THREE.MeshStandardMaterial({
        color: ridgeColor,
        roughness: 0.9,
        metalness: 0.02,
        side: THREE.DoubleSide,
        fog: false,
      });
      materialsToDispose.push(ridgeMat);
      const span = 10000 + li * 1900;
      const ridge = buildRidgeBand(
        span,
        layer.peakHeightM * 0.9,
        96 + li * 10,
        seedPhases[li % seedPhases.length],
        ridgeMat
      );
      ridge.position.set(
        mainEndX,
        mainEndY * (0.5 + li * 0.12) + li * 26,
        mainEndZ - layer.distanceM * 0.28
      );
      farMountainGroup.add(ridge);
    }
  }

  // Dynamic Northern Horizon Shivalik & Kasauli Range visible from Ambala, Saha, Zirakpur & Chandigarh
  const ambalaZirakpurShivalikVista = new THREE.Group();
  ambalaZirakpurShivalikVista.name = 'AmbalaZirakpurKasauliVista';
  const vistaFoothills = buildRidgeBand(5600, 235, 84, 0.72, frontRidgeMat);
  vistaFoothills.position.set(-220, -10, 0);
  const vistaKasauliCrest = buildRidgeBand(6400, 355, 92, 1.85, midBrownRidgeMat);
  vistaKasauliCrest.position.set(-140, 8, -320);
  const vistaUpperRidge = buildRidgeBand(7200, 460, 96, 2.9, oliveCrestRidgeMat);
  vistaUpperRidge.position.set(-80, 22, -620);
  ambalaZirakpurShivalikVista.add(vistaFoothills, vistaKasauliCrest, vistaUpperRidge);
  ambalaZirakpurShivalikVista.visible = false;
  farMountainGroup.add(ambalaZirakpurShivalikVista);

  // Twinkling distant Panchkula / Chandigarh foothill valley lights visible from Kasauli climb
  const valleyLightCount = 360;
  const valleyLightPos = new Float32Array(valleyLightCount * 3);
  const valleyLightColors = new Float32Array(valleyLightCount * 3);
  const vColor = new THREE.Color();
  for (let i = 0; i < valleyLightCount; i++) {
    const cluster = (i % 5) - 2;
    const cx = -320 + cluster * 380 + Math.sin(i * 1.7) * 180;
    const cz = -16800 - (i % 29) * 135 - Math.cos(i * 2.3) * 110;
    valleyLightPos[i * 3] = cx;
    valleyLightPos[i * 3 + 1] = 4 + (i % 7) * 1.8;
    valleyLightPos[i * 3 + 2] = cz;
    const isCoolLed = i % 6 === 0;
    vColor.setHex(isCoolLed ? 0xe0f2fe : i % 2 === 0 ? 0xfbbf24 : 0xfb923c);
    valleyLightColors[i * 3] = vColor.r;
    valleyLightColors[i * 3 + 1] = vColor.g;
    valleyLightColors[i * 3 + 2] = vColor.b;
  }
  const valleyLightsGeo = new THREE.BufferGeometry();
  valleyLightsGeo.setAttribute('position', new THREE.BufferAttribute(valleyLightPos, 3));
  valleyLightsGeo.setAttribute('color', new THREE.BufferAttribute(valleyLightColors, 3));
  const valleyLightsMat = new THREE.PointsMaterial({
    size: 7.5,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    sizeAttenuation: true,
  });
  geometriesToDispose.push(valleyLightsGeo);
  materialsToDispose.push(valleyLightsMat);
  const valleyLightsPoints = new THREE.Points(valleyLightsGeo, valleyLightsMat);
  valleyLightsPoints.visible = false;
  valleyLightsPoints.frustumCulled = false;
  group.add(valleyLightsPoints);

  group.add(farMountainGroup);

  // 4b. Pan-North India 360° jagged horizon panorama, anchored to the camera each
  // frame so distant Himalayan silhouettes are never clipped by the far plane.
  const panHorizonMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: false,
    transparent: true,
    opacity: 1,
  });
  materialsToDispose.push(panHorizonMat);
  const panHorizonGroup = new THREE.Group();
  panHorizonGroup.name = 'PanHorizonRidgePanorama';
  panHorizonGroup.visible = false;
  panHorizonGroup.renderOrder = -1;
  group.add(panHorizonGroup);
  {
    const elevNorm =
      isCustomPan && panPlan
        ? THREE.MathUtils.clamp(panPlan.peakElevationM / 3500, 0.12, 1)
        : 0.55;
    const radiusBase = isSoftwareGl ? 560 : 1250;
    const reliefScale = isSoftwareGl ? 0.52 : 1;
    panHorizonGroup.add(
      buildHorizonRing(
        radiusBase,
        38 * reliefScale,
        (118 + 150 * elevNorm) * reliefScale,
        0.7,
        240,
        0x1e3026,
        0x4f7a5c,
        0xd8e6dc,
        1.02,
        panHorizonMat
      )
    );
    panHorizonGroup.add(
      buildHorizonRing(
        radiusBase * 1.24,
        54 * reliefScale,
        (168 + 230 * elevNorm) * reliefScale,
        1.9,
        220,
        0x2c4650,
        0x718f92,
        0xe2edf2,
        0.7,
        panHorizonMat
      )
    );
    panHorizonGroup.add(
      buildHorizonRing(
        radiusBase * 1.52,
        72 * reliefScale,
        (232 + 320 * elevNorm) * reliefScale,
        3.1,
        200,
        0x4e6a78,
        0x9db6bd,
        0xeef5fc,
        0.45,
        panHorizonMat
      )
    );
  }

  // 5. Winding Mountain Stream in Kasauli Gorge (canonical route)
  if (!isCustomPan) {
    const streamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(640, 210, -21020),
      new THREE.Vector3(520, 196, -20820),
      new THREE.Vector3(410, 178, -20620),
      new THREE.Vector3(470, 158, -20380),
      new THREE.Vector3(590, 132, -20050),
      new THREE.Vector3(500, 96, -19600),
      new THREE.Vector3(340, 55, -18950),
    ]);
    const streamSamples = streamCurve.getPoints(64);
    const streamPos = new Float32Array(streamSamples.length * 2 * 3);
    const streamUv = new Float32Array(streamSamples.length * 2 * 2);
    const streamIdx: number[] = [];
    for (let i = 0; i < streamSamples.length; i++) {
      const p = streamSamples[i];
      const t = i / (streamSamples.length - 1);
      const tangent = streamCurve.getTangentAt(t);
      const right = new THREE.Vector3().crossVectors(tangent, UP).normalize();
      const halfW = 8.0;
      streamPos[i * 6] = p.x - right.x * halfW;
      streamPos[i * 6 + 1] = p.y;
      streamPos[i * 6 + 2] = p.z - right.z * halfW;
      streamPos[i * 6 + 3] = p.x + right.x * halfW;
      streamPos[i * 6 + 4] = p.y;
      streamPos[i * 6 + 5] = p.z + right.z * halfW;
      streamUv[i * 4] = 0;
      streamUv[i * 4 + 1] = t * 14;
      streamUv[i * 4 + 2] = 1;
      streamUv[i * 4 + 3] = t * 14;
      if (i < streamSamples.length - 1) {
        const a = i * 2;
        streamIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute('position', new THREE.BufferAttribute(streamPos, 3));
    streamGeo.setAttribute('uv', new THREE.BufferAttribute(streamUv, 2));
    streamGeo.setIndex(streamIdx);
    streamGeo.computeVertexNormals();
    geometriesToDispose.push(streamGeo);
    group.add(new THREE.Mesh(streamGeo, mats.streamWater));
  }

  // 6. Road Network Ribbons, NJ Median Barriers, W-Beam Guardrails, Anti-Glare Paddles, Flyovers & Landmarks
  const pierGeo = new THREE.CylinderGeometry(1.05, 1.32, 18, 10);
  const hammerheadCapGeo = new THREE.BoxGeometry(10.5, 1.35, 3.2);
  const guardrailPostGeo = new THREE.BoxGeometry(0.11, 0.86, 0.14);
  const antiGlarePaddleGeo = new THREE.BoxGeometry(0.18, 0.78, 0.05);
  geometriesToDispose.push(pierGeo, hammerheadCapGeo, guardrailPostGeo, antiGlarePaddleGeo);
  const pierMatrices: THREE.Matrix4[] = [];
  const capMatrices: THREE.Matrix4[] = [];
  const pierBumperMatrices: THREE.Matrix4[] = [];
  const guardrailPostMatrices: THREE.Matrix4[] = [];
  const stoneParapetMatrices: THREE.Matrix4[] = [];
  const stoneParapetGeo = new THREE.BoxGeometry(0.42, 0.68, 1.65);
  geometriesToDispose.push(stoneParapetGeo);
  const antiGlarePaddleMatrices: THREE.Matrix4[] = [];
  const catEyeGeo = new THREE.BoxGeometry(0.18, 0.06, 0.24);
  geometriesToDispose.push(catEyeGeo);
  const catEyeMatrices: THREE.Matrix4[] = [];
  const cutBankMatrices: THREE.Matrix4[] = [];
  const drainMatrices: THREE.Matrix4[] = [];
  const retainingWallMatrices: THREE.Matrix4[] = [];

  const dummy = new THREE.Object3D();
  let openHandHead: THREE.Group | null = null;
  let timberGondolas: THREE.Group[] = [];
  let heritageTrainRig: { trainMesh: THREE.Group; spanMeters: number } | null = null;
  const himachalLandmarks: HimachalLandmarkHandle[] = [];
  let himachalGlow: HimalayanNightGlow = {
    cableCarCabins: 0,
    dhabaStringLights: 0,
    chevronMarkers: 0,
  };

  const roadStencilLabels: Array<{ segmentId: string; t: number; label: string }> = [
    { segmentId: 'dwarka_expy', t: 0.18, label: 'NH 248BB' },
    { segmentId: 'nh9_to_kmp', t: 0.14, label: 'KMP WPE' },
    { segmentId: 'delhi_katra_trans_haryana', t: 0.15, label: 'NH 152D' },
    { segmentId: 'trans_haryana_north', t: 0.24, label: 'NH 152D' },
    { segmentId: 'chandigarh_dakshin_marg', t: 0.22, label: 'DAKSHIN MARG' },
    { segmentId: 'himalayan_expy_dharampur', t: 0.16, label: 'NH 5' },
  ];
  const stencilPlaneGeo = new THREE.PlaneGeometry(8.2, 4.1);
  stencilPlaneGeo.rotateX(-Math.PI / 2);
  geometriesToDispose.push(stencilPlaneGeo);

  for (const seg of network.segmentList) {
    const isHill =
      seg.roadClass === 'hill_nahan' || seg.roadClass === 'hill_myst';
    const roadMat =
      seg.surfaceVariant === 'loop_ramp'
        ? mats.asphaltLoopRamp
        : seg.surfaceVariant === 'exit_slip'
          ? mats.asphaltExitSlip
          : seg.surfaceVariant === 'hill' || isHill
            ? mats.asphaltHill
            : seg.surfaceVariant === 'gt_road' || seg.roadClass === 'gt_road'
              ? mats.asphaltGtRoad
              : seg.surfaceVariant === 'urban' || seg.roadClass === 'urban'
                ? mats.asphaltUrban
                : mats.asphaltExpressway;

    // Main asphalt ribbon (distinct texture + normal map per road class)
    const isChd = seg.id.startsWith('chandigarh_');
    const isNe5 =
      seg.id === 'delhi_katra_spur' ||
      seg.id === 'delhi_katra_trans_haryana' ||
      seg.id === 'trans_haryana_north';
    const isLowerNh5 = seg.id === 'himalayan_expy_dharampur';
    const isPylonExpy =
      seg.id === 'nh9_to_kmp' ||
      seg.id === 'delhi_katra_trans_haryana' ||
      seg.id === 'trans_haryana_north' ||
      seg.id === 'pinjore_nh5' ||
      seg.id === 'himalayan_expy_dharampur';

    const roadGeo = buildRoadRibbonGeometry(network, seg, seg.width, 0.04);
    geometriesToDispose.push(roadGeo);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // Concrete deck / shoulder underneath + plains grass/gravel embankment skirt so road never floats
    const deckMat = isChd ? mats.chandigarhSandstone : mats.concreteViaduct;
    const deckGeo = buildRoadRibbonGeometry(
      network,
      seg,
      seg.width + 3.0,
      -0.06
    );
    geometriesToDispose.push(deckGeo);
    group.add(new THREE.Mesh(deckGeo, deckMat));

    if (!seg.elevated && !isHill && !isChd && seg.id !== 'himalayan_expy_dharampur') {
      const skirtGeo = buildRoadEmbankmentGeometry(seg, seg.width + 2.8, 7.6, 2.2);
      geometriesToDispose.push(skirtGeo);
      group.add(new THREE.Mesh(skirtGeo, mats.terrainPlains));
    }

    if (seg.id === 'dwarka_expy') {
      const warrenBridge = createDwarkaWarrenTrussBridge(seg.width, mats);
      orientOnRoad(warrenBridge, seg, 0.56);
      group.add(warrenBridge);
    }

    // Chandigarh signature terracotta brick pedestrian & cycle tracks flanking every sector avenue
    if (isChd) {
      for (const side of [-1, 1]) {
        const brickGeo = buildLateralRibbonGeometry(
          network,
          seg,
          side * (seg.width * 0.5 + 2.4),
          3.2,
          0.02
        );
        geometriesToDispose.push(brickGeo);
        group.add(new THREE.Mesh(brickGeo, mats.chdBrickPathMat));

        // Low black-and-white striped boulevard curbstone
        const curbGeo = buildBarrierStripGeometry(
          seg,
          side * (seg.width * 0.5 + 0.35),
          0.22,
          0.26,
          0.02,
          3.4
        );
        geometriesToDispose.push(curbGeo);
        group.add(new THREE.Mesh(curbGeo, mats.bwBarrierMat));

        // Flanking Sector red-brick compound walls set beyond the cycle tracks (image_1c7f413f.png)
        const wallGeo = buildBarrierStripGeometry(
          seg,
          side * (seg.width * 0.5 + 6.4),
          0.34,
          1.75,
          0.0,
          6
        );
        geometriesToDispose.push(wallGeo);
        group.add(new THREE.Mesh(wallGeo, mats.chdBrickWallMat));
      }

      // Chandigarh circular Chowk roundabouts, traffic booths, zebra crosswalks, terracotta speed tables & Welcome Arch
      if (seg.id === 'chandigarh_dakshin_marg') {
        const welcomeArch = createChandigarhWelcomeArch(seg.width, mats);
        orientOnRoad(welcomeArch, seg, 0.075);
        group.add(welcomeArch);
      }

      if (seg.roundabouts) {
        for (const rb of seg.roundabouts) {
          const chowk = createChandigarhChowkRoundabout(
            rb.radius,
            seg.width,
            rb.name,
            mats
          );
          orientOnRoad(chowk, seg, rb.t);
          group.add(chowk);

          // Yellow L-Cantilever Traffic Signal Gantry at Chowk approach (image_11daeb5a.png)
          const sigT = Math.max(0.06, rb.t - 0.045);
          const spt = network.sampleAtS(seg.id, sigT * seg.worldLength);
          const gantry = createTrafficSignalGantry(mats);
          gantry.position.set(
            spt.position.x + spt.right.x * 1.15,
            spt.position.y + 0.02,
            spt.position.z + spt.right.z * 1.15
          );
          gantry.lookAt(
            gantry.position.x - spt.tangent.x,
            gantry.position.y + 0.02,
            gantry.position.z - spt.tangent.z
          );
          group.add(gantry);
        }
      }

      // Place CTU Sector Bus Shelters & parked car clusters along Chandigarh routes
      for (const bt of [0.24, 0.64]) {
        const pt = network.sampleAtS(seg.id, bt * seg.worldLength);
        const shelter = createCtuBusShelter(mats);
        const offset = seg.width * 0.5 + 3.4;
        shelter.position.set(
          pt.position.x + pt.right.x * offset,
          pt.position.y + 0.04,
          pt.position.z + pt.right.z * offset
        );
        shelter.lookAt(
          shelter.position.x + pt.tangent.x,
          shelter.position.y + 0.04,
          shelter.position.z + pt.tangent.z
        );
        group.add(shelter);
      }

      for (const [idx, ptT] of [0.20, 0.56].entries()) {
        const pt = network.sampleAtS(seg.id, ptT * seg.worldLength);
        const sideSign = idx % 2 === 0 ? 1 : -1;
        const offset = sideSign * (seg.width * 0.5 + 1.85);
        const cx = pt.position.x + pt.right.x * offset;
        const cz = pt.position.z + pt.right.z * offset;
        if (!isNearAnyRoad(cx, cz, 0.45)) {
          const cluster = createParkedCarCluster(mats);
          cluster.position.set(cx, pt.position.y + 0.02, cz);
          cluster.lookAt(
            cx + pt.tangent.x,
            pt.position.y + 0.02,
            cz + pt.tangent.z
          );
          group.add(cluster);
        }
      }
    }

    if (seg.id === 'zirakpur_chd_border') {
      for (const [idx, zt] of [0.35, 0.70].entries()) {
        const pt = network.sampleAtS(seg.id, zt * seg.worldLength);
        const sideSign = idx % 2 === 0 ? 1 : -1;
        const offset = sideSign * (seg.width * 0.5 + 19.0);
        const cx = pt.position.x + pt.right.x * offset;
        const cz = pt.position.z + pt.right.z * offset;
        if (!isNearAnyRoad(cx, cz, 4.0)) {
          const flank = createZirakpurCommercialFlank(mats);
          flank.position.set(cx, 0, cz);
          flank.lookAt(
            pt.position.x,
            0,
            pt.position.z
          );
          group.add(flank);
        }
      }
    }

    // Road-Surface Thermoplastic Stencil Decals ('NH 248BB', 'NH 152D', 'DAKSHIN MARG', 'NH 5')
    for (const st of roadStencilLabels) {
      if (st.segmentId !== seg.id) continue;
      const pt = network.sampleAtS(seg.id, st.t * seg.worldLength);
      const stMat = createRoadStencilMaterial(st.label);
      materialsToDispose.push(stMat);
      const decal = new THREE.Mesh(stencilPlaneGeo, stMat);
      decal.position.set(
        pt.position.x + pt.right.x * (seg.width * 0.24),
        pt.position.y + 0.09,
        pt.position.z + pt.right.z * (seg.width * 0.24)
      );
      decal.lookAt(
        decal.position.x + pt.tangent.x,
        decal.position.y,
        decal.position.z + pt.tangent.z
      );
      group.add(decal);
    }

    // Continuous 3D New Jersey Median Barrier (B&W striped on NE-5/Chandigarh, Y&B striped on NH-5 HP, concrete elsewhere)
    if (seg.hasMedian && seg.id !== 'spr_gurugram') {
      const medianMat = isLowerNh5
        ? mats.ybBarrierMat
        : isNe5 || isChd
          ? mats.bwBarrierMat
          : mats.njBarrier;
      const medianGeo = buildBarrierStripGeometry(
        seg,
        0,
        0.36,
        isChd ? 0.36 : isLowerNh5 ? 0.46 : 0.76,
        0.03,
        isLowerNh5 || isNe5 || isChd ? 4.4 : 8
      );
      geometriesToDispose.push(medianGeo);
      group.add(new THREE.Mesh(medianGeo, medianMat));

      // Chandigarh signature dark-green iron grill median fence atop the B&W curb (image_bfa34759.png)
      if (isChd) {
        const fenceGeo = buildBarrierStripGeometry(
          seg,
          0,
          0.06,
          0.92,
          0.38,
          6
        );
        geometriesToDispose.push(fenceGeo);
        group.add(new THREE.Mesh(fenceGeo, mats.chdGreenFenceMat));
      } else if (isNe5 || seg.id === 'nh152_saha_road' || seg.id === 'uer_ii') {
        // Green Anti-Glare Median Paddles with yellow reflector dots (matching image_384b1156.png)
        for (let s = 32; s < seg.worldLength - 32; s += 3.4) {
          const t = s / seg.worldLength;
          if (seg.features.some((f) => f.kind === 'toll' && Math.abs(f.t - t) < 0.045)) {
            continue;
          }
          const pt = network.sampleAtS(seg.id, s);
          const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z) + 0.22;
          dummy.position.set(pt.position.x, pt.position.y + 1.15, pt.position.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          antiGlarePaddleMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // KMP & NH-152D High-Voltage Steel Lattice Transmission Pylons + Overhead Catenary Cables
    if (isPylonExpy) {
      const cableMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.65,
      });
      materialsToDispose.push(cableMat);
      for (let s = 260; s < seg.worldLength - 220; s += 460) {
        const pt = network.sampleAtS(seg.id, s);
        const sideOffset = seg.width * 0.5 + 14;
        const lx = pt.position.x - pt.right.x * sideOffset;
        const lz = pt.position.z - pt.right.z * sideOffset;
        const rx = pt.position.x + pt.right.x * sideOffset;
        const rz = pt.position.z + pt.right.z * sideOffset;
        const isHillPylon = seg.id === 'pinjore_nh5' || seg.id === 'himalayan_expy_dharampur';
        const leftPos = new THREE.Vector3(
          lx,
          isHillPylon ? Math.min(pt.position.y, getSculptedHillY(lx, lz)) - 0.5 : pt.position.y,
          lz
        );
        const rightPos = new THREE.Vector3(
          rx,
          isHillPylon ? Math.min(pt.position.y, getSculptedHillY(rx, rz)) - 0.5 : pt.position.y,
          rz
        );
        const pylonL = createTransmissionPylon(mats);
        pylonL.position.copy(leftPos);
        pylonL.lookAt(rightPos);
        const pylonR = createTransmissionPylon(mats);
        pylonR.position.copy(rightPos);
        pylonR.lookAt(leftPos);
        group.add(pylonL, pylonR);

        // 3 sagging overhead catenary cables crossing expressway between tower arms
        for (const armY of [20.5, 25.2, 29.4]) {
          const midPos = pt.position.clone().setY(pt.position.y + armY - 2.3);
          const curve = new THREE.CatmullRomCurve3([
            leftPos.clone().setY(leftPos.y + armY - 0.7),
            midPos,
            rightPos.clone().setY(rightPos.y + armY - 0.7),
          ]);
          const cableGeo = new THREE.TubeGeometry(curve, 10, 0.06, 4, false);
          geometriesToDispose.push(cableGeo);
          group.add(new THREE.Mesh(cableGeo, cableMat));
        }
      }
    }

    // Outer Corrugated W-Beam Steel Crash Barriers + H-Posts, Hill Double-Pipe & B&W Parapets, Acoustic Panels & Yellow/Black Hoop Rails
    if (
      seg.roadClass === 'expressway' ||
      seg.roadClass === 'gt_road' ||
      isHill ||
      seg.elevated ||
      seg.surfaceVariant === 'loop_ramp' ||
      seg.surfaceVariant === 'exit_slip' ||
      seg.id === 'spr_gurugram'
    ) {
      for (const side of [-1, 1]) {
        if ((isHill || isLowerNh5) && side === 1) {
          // Intermittent weathered stone khud-side parapet blocks separated by open valley vistas (skip tunnel interiors)
          for (let s = 14; s < seg.worldLength - 14; s += 6.2) {
            const t = s / seg.worldLength;
            if (seg.tunnels?.some((tun) => t >= tun.tStart - 0.005 && t <= tun.tEnd + 0.005)) {
              continue;
            }
            const pt = network.sampleAtS(seg.id, s);
            const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
            const blockOff = seg.width * 0.5 + 0.52;
            dummy.position.set(
              pt.position.x + pt.right.x * blockOff,
              pt.position.y + 0.34,
              pt.position.z + pt.right.z * blockOff
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 0.94 + ((s % 3) * 0.05), 1);
            dummy.updateMatrix();
            stoneParapetMatrices.push(dummy.matrix.clone());
          }
        } else {
          const railGeo = buildBarrierStripGeometry(
            seg,
            side * (seg.width * 0.5 + 0.55),
            0.12,
            0.64,
            0.16,
            4.2
          );
          geometriesToDispose.push(railGeo);
          group.add(new THREE.Mesh(railGeo, mats.steelGuardrail));

          // Galvanized steel H-posts anchoring W-beam guardrail every 4.2m
          for (let s = 18; s < seg.worldLength - 18; s += 4.2) {
            const pt = network.sampleAtS(seg.id, s);
            const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
            const postOff = side * (seg.width * 0.5 + 0.72);
            dummy.position.set(
              pt.position.x + pt.right.x * postOff,
              pt.position.y + 0.43,
              pt.position.z + pt.right.z * postOff
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            guardrailPostMatrices.push(dummy.matrix.clone());
          }
        }

        if (seg.elevated) {
          const noiseGeo = buildBarrierStripGeometry(
            seg,
            side * (seg.width * 0.5 + 0.72),
            0.08,
            1.65,
            0.52,
            10
          );
          geometriesToDispose.push(noiseGeo);
          group.add(new THREE.Mesh(noiseGeo, mats.acousticBarrierMat));
        } else if (seg.id === 'zirakpur_chd_border') {
          // Alternating Green/White Flyover & Interchange Anti-Glare Acoustic Parapet on Zirakpur flyover approach
          const gwGeo = buildBarrierStripGeometry(
            seg,
            side * (seg.width * 0.5 + 0.72),
            0.08,
            1.35,
            0.62,
            12
          );
          geometriesToDispose.push(gwGeo);
          group.add(new THREE.Mesh(gwGeo, mats.flyoverGreenWhitePanelMat));
        }

        if (seg.id === 'uer_ii' || seg.id === 'spr_gurugram' || seg.id === 'dwarka_expy') {
          const hoopRailGeo = buildBarrierStripGeometry(
            seg,
            side * (seg.width * 0.5 + 1.15),
            0.07,
            1.04,
            0.0,
            6.2
          );
          geometriesToDispose.push(hoopRailGeo);
          group.add(new THREE.Mesh(hoopRailGeo, mats.yellowBlackHoopRailMat));
        }
      }
    }

    // Cat's-eye reflective studs along medians & mountain curves
    const panStudSample = isCustomPan ? network.getPanSampleAt(seg.id, 0.5) : null;
    const studStep = isCustomPan
      ? (panStudSample?.elevationM ?? 0) > 1000
        ? 16
        : 9
      : seg.roadClass === 'expressway'
        ? 28
        : 34;
    for (let s = 18; s < seg.worldLength - 18; s += studStep) {
      const pt = network.sampleAtS(seg.id, s);
      const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
      if (seg.hasMedian) {
        for (const side of [-0.65, 0.65]) {
          dummy.position.set(
            pt.position.x + pt.right.x * side,
            pt.position.y + 0.07,
            pt.position.z + pt.right.z * side
          );
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          catEyeMatrices.push(dummy.matrix.clone());
        }
      }
      // Retro-reflective edge studs on every carriageway edge so headlights
      // bounce back along the lane boundary at night, median or not.
      for (const side of [-1, 1]) {
        const edge = side * (seg.width * 0.5 - 0.35);
        dummy.position.set(
          pt.position.x + pt.right.x * edge,
          pt.position.y + 0.07,
          pt.position.z + pt.right.z * edge
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        catEyeMatrices.push(dummy.matrix.clone());
      }
    }

    // Fitted dry-stone masonry retaining embankments, cut/fill sandstone faces & side V-drains + Himachal residences
    if (!isCustomPan && (isHill || seg.id === 'himalayan_expy_dharampur' || seg.id === 'pinjore_nh5')) {
      const embGeo = buildRoadEmbankmentGeometry(seg, seg.width + 2.8, 24, 10);
      geometriesToDispose.push(embGeo);
      group.add(new THREE.Mesh(embGeo, mats.stoneRetainingMat));

      // Low dry-stone retaining toe wall along upper Dharampur / Kumarhatti / Tata Myst hillside so natural slope cut stays visible
      const cliffWallGeo = buildBarrierStripGeometry(
        seg,
        -(seg.width * 0.5 + 1.15),
        0.52,
        0.85,
        0,
        9.5
      );
      geometriesToDispose.push(cliffWallGeo);
      group.add(new THREE.Mesh(cliffWallGeo, mats.stoneRetainingMat));

      // Corridor Cut/Fill Geological Engineering (uphill rock cut banks, side V-drains, downhill retaining buttresses)
      for (let s = 32; s < seg.worldLength - 32; s += 24) {
        const pt = network.sampleAtS(seg.id, s);
        const cf = computeCorridorCutFill(
          pt.position.x,
          pt.position.z,
          pt.position.y,
          seg.width * 0.5,
          pt.right
        );
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        if (cf.hasCutBank) {
          const cutH = Math.min(3.4, Math.max(1.1, cf.cutDepthM * 0.28));
          const cutLat = cf.uphillSide * (seg.width * 0.5 + 3.65);
          dummy.position.set(
            pt.position.x + pt.right.x * cutLat,
            pt.position.y + cutH * 0.36 - 0.18,
            pt.position.z + pt.right.z * cutLat
          );
          dummy.rotation.set(0, yaw, cf.uphillSide * -0.44);
          dummy.scale.set(1.75, cutH, 26.5);
          dummy.updateMatrix();
          cutBankMatrices.push(dummy.matrix.clone());

          const drainLat = cf.uphillSide * (seg.width * 0.5 + 1.18);
          dummy.position.set(
            pt.position.x + pt.right.x * drainLat,
            pt.position.y - 0.14,
            pt.position.z + pt.right.z * drainLat
          );
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(0.85, 0.24, 26.5);
          dummy.updateMatrix();
          drainMatrices.push(dummy.matrix.clone());
        }
        if (cf.hasRetainingWall) {
          const wallH = Math.min(12, Math.max(2.0, cf.fillDropM));
          const downLat = -cf.uphillSide * (seg.width * 0.5 + 1.25);
          dummy.position.set(
            pt.position.x + pt.right.x * downLat,
            pt.position.y - wallH * 0.46,
            pt.position.z + pt.right.z * downLat
          );
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1.15, wallH, 26.5);
          dummy.updateMatrix();
          retainingWallMatrices.push(dummy.matrix.clone());
        }
      }

      // Himachal concrete roadside utility poles + Y-crossarms + sagging overhead power wires (isHill)
      if (isHill) {
        const wireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 });
        materialsToDispose.push(wireMat);
        const poleMat = mats.concreteViaduct;
        const armMat = mats.brushedSteel;
        const poleGeo = new THREE.CylinderGeometry(0.11, 0.17, 7.6, 7);
        const armGeo = new THREE.BoxGeometry(1.4, 0.08, 0.08);
        const vArmGeo = new THREE.BoxGeometry(0.08, 0.75, 0.08);
        geometriesToDispose.push(poleGeo, armGeo, vArmGeo);

        const polePts: THREE.Vector3[] = [];
        for (let s = 34; s < seg.worldLength - 24; s += 56) {
          const pt = network.sampleAtS(seg.id, s);
          const px = pt.position.x + pt.right.x * (seg.width * 0.5 + 1.25);
          const pz = pt.position.z + pt.right.z * (seg.width * 0.5 + 1.25);
          const py = pt.position.y;
          const pole = new THREE.Mesh(poleGeo, poleMat);
          pole.position.set(px, py + 3.8, pz);
          const cross = new THREE.Mesh(armGeo, armMat);
          cross.position.set(px, py + 7.25, pz);
          cross.lookAt(px + pt.tangent.x, py + 7.25, pz + pt.tangent.z);
          const diagL = new THREE.Mesh(vArmGeo, armMat);
          diagL.position.set(px - pt.right.x * 0.35, py + 7.55, pz - pt.right.z * 0.35);
          diagL.rotation.z = 0.45;
          const diagR = new THREE.Mesh(vArmGeo, armMat);
          diagR.position.set(px + pt.right.x * 0.35, py + 7.55, pz + pt.right.z * 0.35);
          diagR.rotation.z = -0.45;
          group.add(pole, cross, diagL, diagR);
          polePts.push(new THREE.Vector3(px, py + 7.55, pz));
        }

        // Sagging twin overhead utility lines along the hill curve
        for (let pi = 0; pi < polePts.length - 1; pi++) {
          const a = polePts[pi];
          const b = polePts[pi + 1];
          const mid = a.clone().lerp(b, 0.5);
          mid.y -= 0.95;
          for (const sideOff of [-0.45, 0.45]) {
            const c = new THREE.CatmullRomCurve3([
              a.clone().add(new THREE.Vector3(sideOff, 0, sideOff * 0.4)),
              mid.clone().add(new THREE.Vector3(sideOff, 0, sideOff * 0.4)),
              b.clone().add(new THREE.Vector3(sideOff, 0, sideOff * 0.4)),
            ]);
            const wGeo = new THREE.TubeGeometry(c, 6, 0.032, 4, false);
            geometriesToDispose.push(wGeo);
            group.add(new THREE.Mesh(wGeo, wireMat));
          }
        }
      }

      // Green-roofed cream Himachal hillside residences perched on ridges along NH-5 Dharampur & Kumarhatti
      for (const ht of [0.38, 0.56, 0.78]) {
        if (seg.id === 'joharji_tata_myst' && ht > 0.7) continue;
        const hpt = network.sampleAtS(seg.id, ht * seg.worldLength);
        const sideSign = ht === 0.56 ? 1 : -1;
        const hx = hpt.position.x + hpt.right.x * sideSign * (seg.width * 0.5 + 13);
        const hz = hpt.position.z + hpt.right.z * sideSign * (seg.width * 0.5 + 13);
        if (!isNearAnyRoad(hx, hz, 8)) {
          const house = createGreenRoofHillHouse(mats);
          house.position.set(hx, getSculptedHillY(hx, hz) - 0.5, hz);
          house.lookAt(hpt.position.x, house.position.y, hpt.position.z);
          group.add(house);
        }
      }
    }

    // Pan-North routes: terrain-following shoulder on every leg so the asphalt
    // always transitions smoothly into the sampled hill/plain heightfield.
    if (isCustomPan) {
      const shoulderGeo = buildTerrainBlendedShoulderGeometry(
        seg,
        seg.width * 0.5,
        18,
        (x, z) => getCustomPanTerrainY(x, z, true),
        8
      );
      geometriesToDispose.push(shoulderGeo);
      group.add(new THREE.Mesh(shoulderGeo, mats.terrainHills));
    }

    // Viaduct Concrete Piers + Tapered Hammerhead Caps + Safety Bumpers on ALL undulating flyover crests & elevated ramps
    if ((seg.elevated || (!isHill && !isChd && seg.id !== 'himalayan_expy_dharampur')) && seg.worldLength > 100) {
      for (let s = 34; s < seg.worldLength - 28; s += 46) {
        const pt = network.sampleAtS(seg.id, s);
        if (pt.position.y > 4.2) {
          const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
          dummy.position.set(pt.position.x, pt.position.y - 9.2, pt.position.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pierMatrices.push(dummy.matrix.clone());

          dummy.position.set(pt.position.x, pt.position.y - 0.75, pt.position.z);
          dummy.scale.set(Math.max(1.0, seg.width / 12), 1, 1);
          dummy.updateMatrix();
          capMatrices.push(dummy.matrix.clone());

          dummy.position.set(pt.position.x, 0.72, pt.position.z);
          dummy.scale.set(1.18, 0.08, 1.18);
          dummy.updateMatrix();
          pierBumperMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // Diverging curved & banked multi-level interchange slip-ramps at highway splits (tight & flush with highway lanes)
    if (seg.nextOptions.length > 1 && !isChd) {
      for (const opt of seg.nextOptions) {
        if (opt.direction === 'straight') continue;
        if (opt.targetSegmentId.includes('cloverleaf')) continue;
        const turnSign = opt.direction === 'left' ? -1 : 1;
        const pSplit = network.sampleAtS(seg.id, Math.max(12, seg.worldLength - 118));
        const rampPts: THREE.Vector3[] = [];
        const targetElevDelta = turnSign > 0 ? 6.8 : 5.0;
        for (let k = 0; k <= 7; k++) {
          const u = k / 7;
          const fwd = u * 118;
          const lat = turnSign * (seg.width * 0.5 - 0.35 + Math.pow(u, 1.65) * 32);
          const climbU = Math.max(0, (u - 0.14) / 0.86);
          const archClimb = Math.sin(climbU * Math.PI * 0.65) * targetElevDelta;
          rampPts.push(
            new THREE.Vector3(
              pSplit.position.x + pSplit.tangent.x * fwd + pSplit.right.x * lat,
              Math.max(pSplit.position.y + 0.02, pSplit.position.y + archClimb),
              pSplit.position.z + pSplit.tangent.z * fwd + pSplit.right.z * lat
            )
          );
        }
        const rampCurve = new THREE.CatmullRomCurve3(rampPts);
        const slipGroup = buildBankedRampRibbon(
          rampCurve,
          26,
          4.8,
          0.11,
          mats,
          mats.asphaltExitSlip,
          true
        );
        group.add(slipGroup);

        // Support piers under grade-separated elevated branch slip-ramp
        const pierGeo = new THREE.CylinderGeometry(0.68, 0.82, 1, 10);
        geometriesToDispose.push(pierGeo);
        for (const ptT of [0.42, 0.68, 0.92]) {
          const sp = rampCurve.getPointAt(ptT);
          const h = sp.y - pSplit.position.y + 0.6;
          if (h > 1.8) {
            const pier = new THREE.Mesh(pierGeo, mats.concreteViaduct);
            pier.scale.set(1, h, 1);
            pier.position.set(sp.x, sp.y - h * 0.5 - 0.35, sp.z);
            group.add(pier);
          }
        }
      }
    }

    // Perpendicular Flyover Overpass Bridges & 8 Procedural 3D Interchange Topologies
    if (seg.flyoverCrossings) {
      for (const cross of seg.flyoverCrossings) {
        const bridge = cross.interchangeStyle
          ? createInterchangeByStyle(
              cross.interchangeStyle,
              seg.width,
              mats,
              cross.width ?? 22,
              cross.clearanceY ?? 9.4,
              cross.label,
              cross.skipLoopQuadrants ?? []
            )
          : createCrossFlyoverBridge(
              seg.width,
              cross.width ?? 18,
              cross.clearanceY ?? 8.5,
              cross.label,
              mats
            );
        orientOnRoad(bridge, seg, cross.t);
        if (cross.angleDeg && cross.angleDeg !== 90) {
          bridge.rotateY(THREE.MathUtils.degToRad(cross.angleDeg - 90));
        }
        group.add(bridge);
      }
    }

    // Open-ended Shivalik Highway Tunnels (Pinjore NH-5 & Himalayan Expy)
    if (seg.tunnels) {
      for (const tun of seg.tunnels) {
        const tunLen = Math.max(48, (tun.tEnd - tun.tStart) * seg.worldLength);
        const tunMidT = (tun.tStart + tun.tEnd) * 0.5;
        const tunnelObj = createHighwayTunnelPortal(seg.width, tunLen, tun.name, mats);
        orientOnRoad(tunnelObj, seg, tunMidT);
        group.add(tunnelObj);
      }
    }

    // UNESCO Kalka–Shimla Narrow-Gauge Heritage Toy Train gliding parallel to Himalayan Expy NH-5
    if (seg.hasHeritageRailway) {
      const railRig = createKalkaShimlaTrainRig(mats);
      const railT = 0.34;
      const rpt = network.sampleAtS(seg.id, railT * seg.worldLength);
      railRig.group.position.set(
        rpt.position.x + rpt.right.x * (seg.width * 0.5 + 15.5),
        rpt.position.y + 4.2,
        rpt.position.z + rpt.right.z * (seg.width * 0.5 + 15.5)
      );
      railRig.group.lookAt(
        railRig.group.position.x + rpt.tangent.x,
        railRig.group.position.y + rpt.tangent.y,
        railRig.group.position.z + rpt.tangent.z
      );
      group.add(railRig.group);
      heritageTrainRig = {
        trainMesh: railRig.trainMesh,
        spanMeters: railRig.spanMeters,
      };
    }

    // Overhead Expressway IRC-67 Signs (authored corridor landmarks)
    for (const sign of seg.signs) {
      const signObj = createHighwaySign(
        seg.width,
        sign.shield ?? 'NHAI',
        sign.title,
        sign.subtitle,
        mats,
        sign.destinations,
        sign.bgHex
      );
      orientOnRoad(signObj, seg, sign.t);
      group.add(signObj);
    }

    // ANPR Overhead Speed Camera Enforcement Gantries matching turnNotifications.SPEED_CAMERA_ZONES
    for (const cam of SPEED_CAMERA_ZONES) {
      if (cam.segmentId !== seg.id) continue;
      const gantry = createSpeedCameraGantry(
        seg.width,
        cam.speedLimitKmh,
        cam.name,
        mats
      );
      orientOnRoad(gantry, seg, cam.t);
      group.add(gantry);
    }

    // NHAI Live Traffic Surveillance CCTV Masts matching HIGHWAY_TRAFFIC_CAMERAS
    for (const tCam of HIGHWAY_TRAFFIC_CAMERAS) {
      if (tCam.segmentId !== seg.id) continue;
      const pt = network.sampleAtS(seg.id, tCam.t * seg.worldLength);
      const mast = createTrafficCameraMast(mats);
      const sideOffset = tCam.sideSign * (seg.width * 0.5 + 2.1);
      mast.position.set(
        pt.position.x + pt.right.x * sideOffset,
        pt.position.y,
        pt.position.z + pt.right.z * sideOffset
      );
      mast.lookAt(
        pt.position.x - pt.tangent.x * 24,
        pt.position.y,
        pt.position.z - pt.tangent.z * 24
      );
      group.add(mast);
    }

    // Mountain hairpin & banked cloverleaf loop curve warning chevrons
    if (
      isHill ||
      seg.surfaceVariant === 'loop_ramp' ||
      seg.surfaceVariant === 'exit_slip'
    ) {
      const chevStep = seg.surfaceVariant === 'loop_ramp' ? 0.12 : 0.14;
      for (let t = 0.14; t < 0.88; t += chevStep) {
        const pt = network.sampleAtS(seg.id, t * seg.worldLength);
        const ptNext = network.sampleAtS(
          seg.id,
          Math.min(seg.worldLength, (t + 0.04) * seg.worldLength)
        );
        const turnCrossY =
          pt.tangent.x * ptNext.tangent.z - pt.tangent.z * ptNext.tangent.x;
        if (Math.abs(turnCrossY) > 0.04) {
          const outerSide = turnCrossY > 0 ? -1 : 1;
          const tilt = computeRoadBankAngleRad(seg, pt.s);
          const chev = createChevronSign(mats);
          chev.position.set(
            pt.position.x + pt.right.x * outerSide * (seg.width * 0.5 + 1.3),
            pt.position.y + Math.sin(tilt) * outerSide * (seg.width * 0.5 + 1.3),
            pt.position.z + pt.right.z * outerSide * (seg.width * 0.5 + 1.3)
          );
          chev.lookAt(
            chev.position.x + pt.tangent.x,
            chev.position.y,
            chev.position.z + pt.tangent.z
          );
          group.add(chev);
        }
      }
    }

    // Features: tolls + high-mast floodlight towers, breakers, rest stops, dhabas, landmarks
    for (const feat of seg.features) {
      if (feat.kind === 'toll') {
        const toll = createTollPlaza(feat.name, seg.width, mats);
        orientOnRoad(toll, seg, feat.t);
        group.add(toll);

        // Twin 22m Galvanized High-Mast Floodlight Towers flanking every FASTag toll plaza
        const pt = network.sampleAtS(seg.id, feat.t * seg.worldLength);
        for (const side of [-1, 1]) {
          const mast = createHighMastTower(mats);
          mast.position.set(
            pt.position.x + pt.right.x * side * (seg.width * 0.5 + 5.2),
            pt.position.y,
            pt.position.z + pt.right.z * side * (seg.width * 0.5 + 5.2)
          );
          group.add(mast);
        }

        // Place Parwanoo Timber Trail Ropeway just beyond Parwanoo Toll in the Shivalik gorge!
        if (feat.id === 'parwanoo_toll') {
          const ropeway = createParwanooTimberTrail(mats);
          orientOnRoad(ropeway.group, seg, 0.44);
          group.add(ropeway.group);
          timberGondolas = ropeway.gondolas;
        }
      } else if (feat.kind === 'speed_breaker') {
        const sb = createSpeedBreaker(seg.width, mats);
        orientOnRoad(sb, seg, feat.t);
        group.add(sb);
      } else if (feat.kind === 'rest_stop') {
        const rs = createRestStop(feat.name, mats);
        orientOnRoad(rs, seg, feat.t);
        group.add(rs);
      } else if (feat.kind === 'dhaba') {
        if (feat.id === 'giani_dhaba') {
          const giani = createGianiDhaba(mats);
          orientOnRoad(giani, seg, feat.t);
          group.add(giani);
        } else {
          const rs = createRestStop(feat.name, mats);
          orientOnRoad(rs, seg, feat.t);
          group.add(rs);
        }
      } else if (feat.kind === 'landmark') {
        if (feat.id === 'white_bldg') {
          const wb = createWhiteBuildingLandmark(mats);
          wb.position.set(-56, 0, -56);
          wb.rotation.y = Math.PI * 0.36;
          group.add(wb);
        } else if (feat.id === 'saha_chowk') {
          const saha = createSahaChowkLandmark(mats);
          orientOnRoad(saha, seg, feat.t);
          group.add(saha);
        } else if (feat.id === 'chd_s17') {
          const chd = createChandigarhSector17(mats);
          orientOnRoad(chd.group, seg, feat.t);
          group.add(chd.group);
          openHandHead = chd.openHandHead;
        } else if (feat.id === 'tata_myst_arrival') {
          const myst = createTataMystSanctuary(mats);
          const endSample = seg.samples[seg.samples.length - 1];
          myst.position.copy(endSample.position);
          myst.lookAt(
            endSample.position.x - endSample.tangent.x,
            endSample.position.y,
            endSample.position.z - endSample.tangent.z
          );
          group.add(myst);
        } else {
          const himachalKind =
            feat.id === 'pinjore_gardens'
              ? 'pinjore_gardens_turnoff'
              : feat.id === 'barog_tunnel_climb'
                ? 'barog_tunnel_portal'
                : feat.id === 'solan_brewery_ridge'
                  ? 'solan_brewery_ridge'
                  : feat.id === 'shimla_ridge_jakhoo'
                    ? 'shimla_ridge_jakhoo'
                    : feat.id === 'narkanda_view'
                      ? 'narkanda_apple_orchards'
                      : feat.id === 'sutlej_gorge_view'
                        ? 'rampur_sutlej_gorge'
                        : null;
          if (himachalKind) {
            const handle = createHimachalLandmark(himachalKind);
            orientOnRoad(handle.group, seg, feat.t);
            handle.group.translateX(seg.width * 0.5 + 15);
            group.add(handle.group);
            himachalLandmarks.push(handle);
          }
        }
      }
    }

    // Add High-Mast Floodlight Towers at major expressway interchanges
    if (seg.nextOptions.length > 1) {
      const ptSplit = network.sampleAtS(seg.id, seg.worldLength * 0.94);
      const mast = createHighMastTower(mats);
      mast.position.set(
        ptSplit.position.x + ptSplit.right.x * (seg.width * 0.5 + 4.8),
        ptSplit.position.y,
        ptSplit.position.z + ptSplit.right.z * (seg.width * 0.5 + 4.8)
      );
      group.add(mast);
    }
  }

  // 6a. Procedural NHAI / IRC:67 Signage (Exit Identifiers, Distance Confirmation Boards, Speed Limits & KM Milestones)
  placeProceduralSignage(
    group,
    network,
    mats,
    geometriesToDispose,
    materialsToDispose
  );

  if (pierMatrices.length > 0) {
    const pierInst = new THREE.InstancedMesh(
      pierGeo,
      mats.concreteViaduct,
      pierMatrices.length
    );
    pierMatrices.forEach((m, idx) => pierInst.setMatrixAt(idx, m));
    pierInst.instanceMatrix.needsUpdate = true;
    pierInst.frustumCulled = false;
    group.add(pierInst);
  }
  if (capMatrices.length > 0) {
    const capInst = new THREE.InstancedMesh(
      hammerheadCapGeo,
      mats.concreteViaduct,
      capMatrices.length
    );
    capMatrices.forEach((m, idx) => capInst.setMatrixAt(idx, m));
    capInst.instanceMatrix.needsUpdate = true;
    capInst.frustumCulled = false;
    group.add(capInst);
  }
  if (pierBumperMatrices.length > 0) {
    const bInst = new THREE.InstancedMesh(
      pierGeo,
      mats.pierBumperMat,
      pierBumperMatrices.length
    );
    pierBumperMatrices.forEach((m, idx) => bInst.setMatrixAt(idx, m));
    bInst.instanceMatrix.needsUpdate = true;
    bInst.frustumCulled = false;
    group.add(bInst);
  }
  if (guardrailPostMatrices.length > 0) {
    const postInst = new THREE.InstancedMesh(
      guardrailPostGeo,
      mats.brushedSteel,
      guardrailPostMatrices.length
    );
    guardrailPostMatrices.forEach((m, idx) => postInst.setMatrixAt(idx, m));
    postInst.instanceMatrix.needsUpdate = true;
    postInst.frustumCulled = false;
    group.add(postInst);
  }
  if (stoneParapetMatrices.length > 0) {
    const parapetInst = new THREE.InstancedMesh(
      stoneParapetGeo,
      mats.bwBarrierMat,
      stoneParapetMatrices.length
    );
    stoneParapetMatrices.forEach((m, idx) => parapetInst.setMatrixAt(idx, m));
    parapetInst.instanceMatrix.needsUpdate = true;
    parapetInst.frustumCulled = false;
    group.add(parapetInst);
  }
  if (antiGlarePaddleMatrices.length > 0) {
    const paddleInst = new THREE.InstancedMesh(
      antiGlarePaddleGeo,
      mats.greenAntiGlareMat,
      antiGlarePaddleMatrices.length
    );
    antiGlarePaddleMatrices.forEach((m, idx) => paddleInst.setMatrixAt(idx, m));
    paddleInst.instanceMatrix.needsUpdate = true;
    paddleInst.frustumCulled = false;
    group.add(paddleInst);
  }

  if (catEyeMatrices.length > 0) {
    const catInst = new THREE.InstancedMesh(
      catEyeGeo,
      mats.catEyeYellow,
      catEyeMatrices.length
    );
    catEyeMatrices.forEach((m, idx) => catInst.setMatrixAt(idx, m));
    catInst.instanceMatrix.needsUpdate = true;
    catInst.frustumCulled = false;
    group.add(catInst);
  }
  if (cutBankMatrices.length > 0 || drainMatrices.length > 0 || retainingWallMatrices.length > 0) {
    const cutFillUnitGeo = new THREE.BoxGeometry(1, 1, 1);
    geometriesToDispose.push(cutFillUnitGeo);
    if (cutBankMatrices.length > 0) {
      // Battered trapezoidal stone toe-bench (wider base x∈[-0.5,0.5], tapered crest x∈[-0.24,0.24], continuous along z∈[-0.5,0.5])
      const bw = 0.5;
      const tw = 0.24;
      const h = 0.5;
      const d = 0.5;
      const verts = new Float32Array([
        // Left sloped face (-X)
        -bw, -h, -d,  -bw, -h,  d,  -tw,  h,  d,
        -bw, -h, -d,  -tw,  h,  d,  -tw,  h, -d,
        // Right sloped face (+X)
         bw, -h,  d,   bw, -h, -d,   tw,  h, -d,
         bw, -h,  d,   tw,  h, -d,   tw,  h,  d,
        // Top crest (+Y)
        -tw,  h,  d,   tw,  h,  d,   tw,  h, -d,
        -tw,  h,  d,   tw,  h, -d,  -tw,  h, -d,
        // Front cap (+Z)
        -bw, -h,  d,   bw, -h,  d,   tw,  h,  d,
        -bw, -h,  d,   tw,  h,  d,  -tw,  h,  d,
        // Back cap (-Z)
         bw, -h, -d,  -bw, -h, -d,  -tw,  h, -d,
         bw, -h, -d,  -tw,  h, -d,   tw,  h, -d,
      ]);
      const uvs = new Float32Array([
        0, 0,  4, 0,  4, 1,   0, 0,  4, 1,  0, 1,
        0, 0,  4, 0,  4, 1,   0, 0,  4, 1,  0, 1,
        0, 0,  1, 0,  1, 4,   0, 0,  1, 4,  0, 4,
        0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
        0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
      ]);
      const batteredCutGeo = new THREE.BufferGeometry();
      batteredCutGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      batteredCutGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      batteredCutGeo.computeVertexNormals();
      geometriesToDispose.push(batteredCutGeo);

      const cutInst = new THREE.InstancedMesh(
        batteredCutGeo,
        mats.stoneRetainingMat,
        cutBankMatrices.length
      );
      cutBankMatrices.forEach((m, idx) => cutInst.setMatrixAt(idx, m));
      cutInst.instanceMatrix.needsUpdate = true;
      cutInst.frustumCulled = false;
      group.add(cutInst);
    }
    if (drainMatrices.length > 0) {
      const drainMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88 });
      materialsToDispose.push(drainMat);
      const drainInst = new THREE.InstancedMesh(cutFillUnitGeo, drainMat, drainMatrices.length);
      drainMatrices.forEach((m, idx) => drainInst.setMatrixAt(idx, m));
      drainInst.instanceMatrix.needsUpdate = true;
      drainInst.frustumCulled = false;
      group.add(drainInst);
    }
    if (retainingWallMatrices.length > 0) {
      const retInst = new THREE.InstancedMesh(
        cutFillUnitGeo,
        mats.stoneRetainingMat,
        retainingWallMatrices.length
      );
      retainingWallMatrices.forEach((m, idx) => retInst.setMatrixAt(idx, m));
      retInst.instanceMatrix.needsUpdate = true;
      retInst.frustumCulled = false;
      group.add(retInst);
    }
  }

  // 6a-bis. Chandigarh Strict Orthogonal Sector Grid (Cross Avenues + Landscaped Sector Parks & Perimeter Walls)
  const sectorParkMat = new THREE.MeshStandardMaterial({
    color: 0x45863d,
    roughness: 0.9,
    metalness: 0.03,
  });
  materialsToDispose.push(sectorParkMat);

  if (!isCustomPan) {
  for (const ave of CHANDIGARH_CROSS_AVENUES) {
    // Skip avenues already promoted to full drivable RoadSegmentDefs
    if (
      ave.id === 'chd_sarovar_path' ||
      ave.id === 'chd_udyog_path' ||
      ave.id === 'chd_sukhna_path'
    ) {
      continue;
    }
    const pA = new THREE.Vector3(...ave.start);
    const pB = new THREE.Vector3(...ave.end);
    const len = pA.distanceTo(pB);
    const mid = pA.clone().lerp(pB, 0.5);
    const yaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);

    const aveGroup = new THREE.Group();
    aveGroup.position.copy(mid);
    aveGroup.rotation.y = yaw;

    const aveRoadGeo = new THREE.BoxGeometry(ave.width, 0.14, len);
    const aveCurbGeo = new THREE.BoxGeometry(0.42, 0.34, len);
    const aveFenceGeo = new THREE.BoxGeometry(0.12, 0.85, len);
    const aveWalkGeo = new THREE.BoxGeometry(3.0, 0.1, len);
    geometriesToDispose.push(aveRoadGeo, aveCurbGeo, aveFenceGeo, aveWalkGeo);

    const aveRoad = new THREE.Mesh(aveRoadGeo, mats.asphaltUrban);
    aveRoad.position.y = 0.01;
    aveGroup.add(aveRoad);

    const medCurb = new THREE.Mesh(aveCurbGeo, mats.bwBarrierMat);
    medCurb.position.y = 0.18;
    const medFence = new THREE.Mesh(aveFenceGeo, mats.chdGreenFenceMat);
    medFence.position.y = 0.72;
    aveGroup.add(medCurb, medFence);

    for (const s of [-1, 1]) {
      const walk = new THREE.Mesh(aveWalkGeo, mats.chdBrickPathMat);
      walk.position.set(s * (ave.width * 0.5 + 1.8), 0.02, 0);
      aveGroup.add(walk);
    }
    group.add(aveGroup);
  }

  for (const sector of CHANDIGARH_SECTORS) {
    const [sx, sy, sz] = sector.center;
    const [sw, sd] = sector.size;
    const parkGeo = new THREE.BoxGeometry(sw * sector.parkGrassRatio, 0.16, sd * sector.parkGrassRatio);
    geometriesToDispose.push(parkGeo);
    const parkMesh = new THREE.Mesh(parkGeo, sectorParkMat);
    parkMesh.position.set(sx, sy - 0.12, sz);
    group.add(parkMesh);

    // Low terracotta/corrugated perimeter compound walls framing each Chandigarh Sector block
    const wallThick = 0.36;
    const wallH = 1.9;
    const wallXGeo = new THREE.BoxGeometry(sw * 0.84, wallH, wallThick);
    const wallZGeo = new THREE.BoxGeometry(wallThick, wallH, sd * 0.84);
    geometriesToDispose.push(wallXGeo, wallZGeo);

    for (const s of [-1, 1]) {
      const wx = new THREE.Mesh(wallXGeo, mats.chdCorrugatedFenceMat);
      wx.position.set(sx, sy + wallH * 0.5 - 0.1, sz + s * (sd * 0.42));
      const wz = new THREE.Mesh(wallZGeo, mats.chdBrickWallMat);
      wz.position.set(sx + s * (sw * 0.42), sy + wallH * 0.5 - 0.1, sz);
      group.add(wx, wz);
    }

    // Orthogonal Le Corbusier perimeter SCO / Sector buildings framing the rectangular sector grid
    if (sector.buildingStyle === 'institutional' && sector.id === 'sec_1_capitol') {
      // Monumental Capitol Complex Secretariat & High Court Concrete Slabs
      const secGeo = new THREE.BoxGeometry(116, 22, 16);
      const roofVaultGeo = new THREE.BoxGeometry(74, 4.5, 22);
      geometriesToDispose.push(secGeo, roofVaultGeo);
      const secMesh = new THREE.Mesh(secGeo, mats.buildingChandigarhMat);
      secMesh.position.set(sx, sy + 11, sz - 18);
      const vaultMesh = new THREE.Mesh(roofVaultGeo, mats.concreteViaduct);
      vaultMesh.position.set(sx + 68, sy + 18.5, sz + 14);
      const legMesh = new THREE.Mesh(new THREE.BoxGeometry(70, 16, 16), mats.chdBrickWallMat);
      geometriesToDispose.push(legMesh.geometry);
      legMesh.position.set(sx + 68, sy + 8, sz + 14);
      group.add(secMesh, vaultMesh, legMesh);
    } else if (sector.buildingStyle !== 'garden') {
      const scoH = sector.buildingStyle === 'piazza' ? 14.5 : 11.2;
      const scoGeo = new THREE.BoxGeometry(32, scoH, 13);
      const brickPierGeo = new THREE.BoxGeometry(8.5, scoH * 0.92, 13.6);
      geometriesToDispose.push(scoGeo, brickPierGeo);
      for (const side of [-1, 1]) {
        for (const offset of [-sw * 0.24, sw * 0.24]) {
          const bx = sx + offset;
          const bz = sz + side * (sd * 0.34);
          const sco = new THREE.Mesh(scoGeo, mats.buildingChandigarhMat);
          sco.position.set(bx, sy + scoH * 0.5, bz);
          const pier = new THREE.Mesh(brickPierGeo, mats.chdBrickWallMat);
          pier.position.set(bx + side * 12, sy + scoH * 0.46, bz);
          group.add(sco, pier);
        }
      }
    }
  }
  }

  // 6b. Corridor-Distinct Custom Streetlighting (KMP Curved Gull-Wing, NE-5 Tall T-Mast, NH-152D Slim Y, Dwarka Octagonal, Chandigarh Central V-Arm Plinth & Heritage Gooseneck, Hill Brackets + Emitted White Light Halos)
  const buildDualYGeo = (
    height: number,
    baseR: number,
    topR: number,
    armLen: number,
    armAngle: number,
    withPlinth: boolean
  ): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [];
    if (withPlinth) {
      const plinth = new THREE.CylinderGeometry(baseR * 1.9, baseR * 2.2, 0.78, 8);
      plinth.translate(0, 0.39, 0);
      parts.push(plinth);
    }
    const shaft = new THREE.CylinderGeometry(topR, baseR, height, 8);
    shaft.translate(0, height * 0.5, 0);
    parts.push(shaft);

    const dx = Math.sin(armAngle) * (armLen * 0.5);
    const dy = Math.cos(armAngle) * (armLen * 0.5);
    for (const sgn of [-1, 1]) {
      const arm = new THREE.CylinderGeometry(topR * 0.55, topR * 0.85, armLen, 6);
      arm.rotateZ(-sgn * armAngle);
      arm.translate(sgn * dx, height - 0.1 + dy * 0.65, 0);
      parts.push(arm);
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    return merged;
  };

  // KMP Curved Gull-Wing Spline Mast
  const buildKmpSweptGeo = (): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [];
    const shaft = new THREE.CylinderGeometry(0.11, 0.19, 8.2, 8);
    shaft.translate(0, 4.1, 0);
    parts.push(shaft);
    for (const sgn of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 7.2, 0),
        new THREE.Vector3(sgn * 0.75, 8.45, 0),
        new THREE.Vector3(sgn * 1.75, 9.15, 0),
        new THREE.Vector3(sgn * 2.45, 9.25, 0),
      ]);
      parts.push(new THREE.TubeGeometry(curve, 8, 0.065, 6, false));
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    return merged;
  };

  // NE-5 & Zirakpur Flyover Tall Angular T/V High-Mast
  const kmpSweptGeo = buildKmpSweptGeo();
  const ne5AngularGeo = buildDualYGeo(9.6, 0.21, 0.11, 2.55, 1.32, true);
  const nh152dSlimGeo = buildDualYGeo(8.8, 0.14, 0.08, 2.15, 1.18, false);
  const dwarkaOctaGeo = buildDualYGeo(9.0, 0.22, 0.14, 2.25, 1.24, true);
  const chdDakshinMastGeo = buildDualYGeo(8.5, 0.15, 0.085, 2.35, 1.12, true);

  // Single-Arm Hill & SPR Pole
  const sPoleVert = new THREE.CylinderGeometry(0.085, 0.16, 8.2, 8);
  sPoleVert.translate(0, 4.1, 0);
  const sPoleArm = new THREE.CylinderGeometry(0.045, 0.075, 2.2, 6);
  sPoleArm.rotateZ(1.16);
  sPoleArm.translate(-1.02, 8.4, 0);
  const singlePoleGeo = mergeGeometries([sPoleVert, sPoleArm])!;
  sPoleVert.dispose();
  sPoleArm.dispose();

  // Chandigarh Heritage Gooseneck Lamp Geometry (fluted base collar + curved swan-neck arm)
  const chdCollar = new THREE.CylinderGeometry(0.16, 0.22, 1.2, 8);
  chdCollar.translate(0, 0.6, 0);
  const chdShaft = new THREE.CylinderGeometry(0.08, 0.14, 7.2, 8);
  chdShaft.translate(0, 3.6, 0);
  const chdArc = new THREE.TorusGeometry(1.15, 0.075, 6, 12, Math.PI * 0.74);
  chdArc.rotateY(Math.PI);
  chdArc.translate(-1.15, 7.2, 0);
  const chdPoleGeo = mergeGeometries([chdCollar, chdShaft, chdArc])!;
  chdCollar.dispose();
  chdShaft.dispose();
  chdArc.dispose();

  const lampHeadGeo = new THREE.BoxGeometry(0.95, 0.15, 0.38);
  const globeHeadGeo = new THREE.SphereGeometry(0.28, 10, 8);
  const whiteConeGeo = new THREE.ConeGeometry(2.35, 7.2, 10, 1, true);
  whiteConeGeo.translate(0, -3.6, 0);
  const groundPoolGeo = new THREE.CircleGeometry(6.2, 16);
  groundPoolGeo.rotateX(-Math.PI / 2);

  geometriesToDispose.push(
    kmpSweptGeo,
    ne5AngularGeo,
    nh152dSlimGeo,
    dwarkaOctaGeo,
    chdDakshinMastGeo,
    singlePoleGeo,
    chdPoleGeo,
    lampHeadGeo,
    globeHeadGeo,
    whiteConeGeo,
    groundPoolGeo
  );

  const kmpLampMatrices: THREE.Matrix4[] = [];
  const ne5LampMatrices: THREE.Matrix4[] = [];
  const nh152dLampMatrices: THREE.Matrix4[] = [];
  const dwarkaLampMatrices: THREE.Matrix4[] = [];
  const chdDakshinMatrices: THREE.Matrix4[] = [];
  const singleLampMatrices: THREE.Matrix4[] = [];
  const chdLampMatrices: THREE.Matrix4[] = [];
  const ledHeadMatrices: THREE.Matrix4[] = [];
  const sodiumHeadMatrices: THREE.Matrix4[] = [];
  const chdHeadMatrices: THREE.Matrix4[] = [];
  const whiteConeMatrices: THREE.Matrix4[] = [];
  const amberConeMatrices: THREE.Matrix4[] = [];
  const whitePoolMatrices: THREE.Matrix4[] = [];
  const amberPoolMatrices: THREE.Matrix4[] = [];
  const whiteLampPositions: THREE.Vector3[] = [];

  for (const seg of network.segmentList) {
    // Pan-North India route-tier lighting: dense cool LED in urban NCR, sparse
    // warm sodium in rural plains, valley-side warm LED in Shivalik foothills,
    // and near-unlit tungsten accents on high winding hill roads.
    if (isCustomPan) {
      const mid = network.getPanSampleAt(seg.id, 0.5);
      const midElev = mid?.elevationM ?? 0;
      const bw = mid?.biomeWeights;
      const urbanScore = (bw?.urban ?? 0) + (bw?.plains ?? 0) * 0.25;
      const isHighHill = midElev > 1150 || (bw?.high_himalaya ?? 0) > 0.34;
      const isFoothill =
        !isHighHill && ((bw?.shivalik_foothills ?? 0) > 0.3 || midElev > 620);
      const isUrban =
        !isHighHill && !isFoothill && urbanScore > 0.4;
      const step = isHighHill ? 220 : isFoothill ? 54 : isUrban ? 38 : 150;

      for (let s = 34; s < seg.worldLength - 28; s += step) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        const si = Math.min(
          seg.samples.length - 1,
          Math.max(0, Math.round((s / seg.worldLength) * (seg.samples.length - 1)))
        );
        const curveK = Math.abs(seg.samples[si].kappa);
        const sides: Array<1 | -1> = [];
        let kind: 'led' | 'sodium' = 'led';
        let headH = 8.8;
        let armReach = 2.0;
        let withCone = true;

        if (isHighHill) {
          if (curveK < 0.004 && Math.sin(s * 0.13) < 0.55) continue;
          sides.push(Math.sin(s * 0.07) > 0 ? 1 : -1);
          kind = 'sodium';
          headH = 7.6;
          armReach = 1.7;
        } else if (isFoothill) {
          const yL = getSculptedHillY(
            pt.position.x - pt.right.x * 26,
            pt.position.z - pt.right.z * 26
          );
          const yR = getSculptedHillY(
            pt.position.x + pt.right.x * 26,
            pt.position.z + pt.right.z * 26
          );
          sides.push(yL < yR ? -1 : 1);
          headH = 8.4;
          armReach = 1.9;
        } else if (isUrban) {
          sides.push(-1, 1);
          headH = 9.2;
          armReach = 2.1;
        } else {
          if (Math.sin(s * 0.09) < 0.35) continue;
          sides.push(Math.sin(s * 0.05) > 0 ? 1 : -1);
          kind = 'sodium';
          headH = 7.4;
          armReach = 1.7;
          withCone = false;
        }

        for (const side of sides) {
          const offset = seg.width * 0.5 + 0.95;
          const lx = pt.position.x + pt.right.x * side * offset;
          const lz = pt.position.z + pt.right.z * side * offset;
          const poleYaw = side === 1 ? yaw : yaw + Math.PI;
          dummy.position.set(lx, pt.position.y, lz);
          dummy.rotation.set(0, poleYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          singleLampMatrices.push(dummy.matrix.clone());

          const armDirX = -Math.cos(poleYaw);
          const armDirZ = Math.sin(poleYaw);
          const hx = lx + armDirX * armReach;
          const hy = pt.position.y + headH;
          const hz = lz + armDirZ * armReach;
          dummy.position.set(hx, hy, hz);
          dummy.rotation.set(0, poleYaw, 0);
          dummy.updateMatrix();
          if (kind === 'led') {
            ledHeadMatrices.push(dummy.matrix.clone());
            if (withCone) whiteConeMatrices.push(dummy.matrix.clone());
            dummy.position.set(hx, pt.position.y + 0.05, hz);
            dummy.updateMatrix();
            whitePoolMatrices.push(dummy.matrix.clone());
            whiteLampPositions.push(new THREE.Vector3(hx, hy - 1.2, hz));
          } else {
            sodiumHeadMatrices.push(dummy.matrix.clone());
            if (withCone) amberConeMatrices.push(dummy.matrix.clone());
            dummy.position.set(hx, pt.position.y + 0.05, hz);
            dummy.updateMatrix();
            amberPoolMatrices.push(dummy.matrix.clone());
          }
        }
      }
      continue;
    }

    const style = seg.streetLightStyle;
    const isSingleRamp =
      !seg.hasMedian &&
      (seg.surfaceVariant === 'loop_ramp' || seg.surfaceVariant === 'exit_slip');
    if (isSingleRamp) {
      for (let s = 22; s < seg.worldLength - 18; s += 38) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        const tilt = computeRoadBankAngleRad(seg, s);
        const offset = seg.width * 0.5 + 0.85;
        const lx = pt.position.x + pt.right.x * offset;
        const ly = pt.position.y + Math.sin(tilt) * offset;
        const lz = pt.position.z + pt.right.z * offset;
        dummy.position.set(lx, ly, lz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        singleLampMatrices.push(dummy.matrix.clone());

        const armDirX = -Math.cos(yaw);
        const armDirZ = Math.sin(yaw);
        const hx = lx + armDirX * 1.95;
        const hy = ly + 8.78;
        const hz = lz + armDirZ * 1.95;
        dummy.position.set(hx, hy, hz);
        dummy.updateMatrix();
        ledHeadMatrices.push(dummy.matrix.clone());
        whiteConeMatrices.push(dummy.matrix.clone());
        whiteLampPositions.push(new THREE.Vector3(hx, hy - 1.2, hz));
      }
      continue;
    }

    if (
      style === 'kmp_swept_y' ||
      style === 'ne5_angular_t' ||
      style === 'nh152d_slim' ||
      style === 'dwarka_octa' ||
      style === 'chd_dakshin_mast' ||
      style === 'gt_amber_sodium'
    ) {
      const step =
        style === 'kmp_swept_y' || style === 'chd_dakshin_mast' || style === 'dwarka_octa'
          ? 40
          : 54;
      const headH =
        style === 'ne5_angular_t'
          ? 10.2
          : style === 'kmp_swept_y'
            ? 9.55
            : style === 'dwarka_octa'
              ? 9.5
              : style === 'chd_dakshin_mast'
                ? 9.25
                : 9.2;
      const armReach =
        style === 'kmp_swept_y'
          ? 2.42
          : style === 'ne5_angular_t'
            ? 2.45
            : style === 'chd_dakshin_mast'
              ? 2.1
              : 2.02;
      const bucket =
        style === 'kmp_swept_y'
          ? kmpLampMatrices
          : style === 'ne5_angular_t'
            ? ne5LampMatrices
            : style === 'nh152d_slim'
              ? nh152dLampMatrices
              : style === 'chd_dakshin_mast'
                ? chdDakshinMatrices
                : dwarkaLampMatrices;

      for (let s = 26; s < seg.worldLength - 22; s += step) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        dummy.position.set(pt.position.x, pt.position.y + 0.35, pt.position.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bucket.push(dummy.matrix.clone());

        for (const armSign of [-1, 1]) {
          const hx = pt.position.x + pt.right.x * armSign * armReach;
          const hy = pt.position.y + headH;
          const hz = pt.position.z + pt.right.z * armSign * armReach;
          dummy.position.set(hx, hy, hz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          if (style === 'gt_amber_sodium') {
            sodiumHeadMatrices.push(dummy.matrix.clone());
            amberConeMatrices.push(dummy.matrix.clone());
            dummy.position.set(hx, pt.position.y + 0.05, hz);
            dummy.updateMatrix();
            amberPoolMatrices.push(dummy.matrix.clone());
          } else {
            ledHeadMatrices.push(dummy.matrix.clone());
            whiteConeMatrices.push(dummy.matrix.clone());
            dummy.position.set(hx, pt.position.y + 0.05, hz);
            dummy.updateMatrix();
            whitePoolMatrices.push(dummy.matrix.clone());
            if (armSign === 1) whiteLampPositions.push(new THREE.Vector3(hx, hy - 1.2, hz));
          }
        }
      }
    } else if (style === 'chd_gooseneck') {
      for (let s = 24; s < seg.worldLength - 20; s += 38) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        for (const side of [-1, 1]) {
          const offset = seg.width * 0.5 + 1.1;
          const lx = pt.position.x + pt.right.x * side * offset;
          const lz = pt.position.z + pt.right.z * side * offset;
          const poleYaw = side === 1 ? yaw : yaw + Math.PI;

          dummy.position.set(lx, pt.position.y, lz);
          dummy.rotation.set(0, poleYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          chdLampMatrices.push(dummy.matrix.clone());

          const armDirX = -Math.cos(poleYaw);
          const armDirZ = Math.sin(poleYaw);
          const hx = lx + armDirX * 1.85;
          const hz = lz + armDirZ * 1.85;
          dummy.position.set(hx, pt.position.y + 7.75, hz);
          dummy.updateMatrix();
          chdHeadMatrices.push(dummy.matrix.clone());
          amberConeMatrices.push(dummy.matrix.clone());
          dummy.position.set(hx, pt.position.y + 0.05, hz);
          dummy.updateMatrix();
          amberPoolMatrices.push(dummy.matrix.clone());
        }
      }
    } else if (seg.id === 'spr_gurugram') {
      for (let s = 26; s < seg.worldLength - 22; s += 42) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        for (const side of [-1, 1]) {
          const offset = seg.width * 0.5 + 1.05;
          const lx = pt.position.x + pt.right.x * side * offset;
          const lz = pt.position.z + pt.right.z * side * offset;
          const poleYaw = side === 1 ? yaw : yaw + Math.PI;

          dummy.position.set(lx, pt.position.y, lz);
          dummy.rotation.set(0, poleYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          singleLampMatrices.push(dummy.matrix.clone());

          const armDirX = -Math.cos(poleYaw);
          const armDirZ = Math.sin(poleYaw);
          const hx = lx + armDirX * 2.02;
          const hy = pt.position.y + 8.78;
          const hz = lz + armDirZ * 2.02;
          dummy.position.set(hx, hy, hz);
          dummy.updateMatrix();
          ledHeadMatrices.push(dummy.matrix.clone());
          whiteConeMatrices.push(dummy.matrix.clone());
          dummy.position.set(hx, pt.position.y + 0.05, hz);
          dummy.updateMatrix();
          whitePoolMatrices.push(dummy.matrix.clone());
          if (side === 1) whiteLampPositions.push(new THREE.Vector3(hx, hy - 1.2, hz));
        }
      }
    } else if (style === 'hill_bracket') {
      const isWhiteHillLed =
        seg.id === 'pinjore_nh5' || seg.id === 'himalayan_expy_dharampur';
      const step = isWhiteHillLed ? 56 : 90;
      for (let s = 30; s < seg.worldLength - 24; s += step) {
        const pt = network.sampleAtS(seg.id, s);
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        const offset = seg.width * 0.5 + 1.15;
        const lx = pt.position.x + pt.right.x * offset;
        const lz = pt.position.z + pt.right.z * offset;
        dummy.position.set(lx, pt.position.y, lz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        singleLampMatrices.push(dummy.matrix.clone());

        const armDirX = -Math.cos(yaw);
        const armDirZ = Math.sin(yaw);
        const hx = lx + armDirX * 2.02;
        const hy = pt.position.y + 8.78;
        const hz = lz + armDirZ * 2.02;
        dummy.position.set(hx, hy, hz);
        dummy.updateMatrix();
        if (isWhiteHillLed) {
          ledHeadMatrices.push(dummy.matrix.clone());
          whiteConeMatrices.push(dummy.matrix.clone());
          dummy.position.set(hx, pt.position.y + 0.05, hz);
          dummy.updateMatrix();
          whitePoolMatrices.push(dummy.matrix.clone());
          whiteLampPositions.push(new THREE.Vector3(hx, hy - 1.2, hz));
        } else {
          chdHeadMatrices.push(dummy.matrix.clone());
          amberConeMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  const addPoleInst = (geo: THREE.BufferGeometry, matsList: THREE.Matrix4[]) => {
    if (matsList.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mats.brushedSteel, matsList.length);
    matsList.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
  };
  addPoleInst(kmpSweptGeo, kmpLampMatrices);
  addPoleInst(ne5AngularGeo, ne5LampMatrices);
  addPoleInst(nh152dSlimGeo, nh152dLampMatrices);
  addPoleInst(dwarkaOctaGeo, dwarkaLampMatrices);
  addPoleInst(chdDakshinMastGeo, chdDakshinMatrices);
  addPoleInst(singlePoleGeo, singleLampMatrices);
  addPoleInst(chdPoleGeo, chdLampMatrices);

  if (ledHeadMatrices.length > 0) {
    const ledInst = new THREE.InstancedMesh(
      lampHeadGeo,
      mats.lampLedCoolMat,
      ledHeadMatrices.length
    );
    ledHeadMatrices.forEach((m, i) => ledInst.setMatrixAt(i, m));
    ledInst.instanceMatrix.needsUpdate = true;
    ledInst.frustumCulled = false;
    group.add(ledInst);

    const ledHaloGeo = new THREE.CircleGeometry(0.68, 12);
    ledHaloGeo.rotateX(Math.PI / 2);
    const ledHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    geometriesToDispose.push(ledHaloGeo);
    materialsToDispose.push(ledHaloMat);
    const ledHaloInst = new THREE.InstancedMesh(
      ledHaloGeo,
      ledHaloMat,
      ledHeadMatrices.length
    );
    const haloMatTmp = new THREE.Matrix4();
    ledHeadMatrices.forEach((m, i) => {
      haloMatTmp.copy(m);
      haloMatTmp.elements[13] -= 0.12;
      ledHaloInst.setMatrixAt(i, haloMatTmp);
    });
    ledHaloInst.instanceMatrix.needsUpdate = true;
    ledHaloInst.frustumCulled = false;
    group.add(ledHaloInst);
  }
  if (whiteConeMatrices.length > 0) {
    const coneInst = new THREE.InstancedMesh(
      whiteConeGeo,
      mats.lampWhiteConeMat,
      whiteConeMatrices.length
    );
    whiteConeMatrices.forEach((m, i) => coneInst.setMatrixAt(i, m));
    coneInst.instanceMatrix.needsUpdate = true;
    coneInst.frustumCulled = false;
    group.add(coneInst);
  }
  if (whitePoolMatrices.length > 0) {
    const whitePoolInst = new THREE.InstancedMesh(
      groundPoolGeo,
      mats.lampWhiteConeMat,
      whitePoolMatrices.length
    );
    whitePoolMatrices.forEach((m, i) => whitePoolInst.setMatrixAt(i, m));
    whitePoolInst.instanceMatrix.needsUpdate = true;
    whitePoolInst.frustumCulled = false;
    group.add(whitePoolInst);
  }
  if (amberConeMatrices.length > 0) {
    const amberConeInst = new THREE.InstancedMesh(
      whiteConeGeo,
      mats.lampAmberConeMat,
      amberConeMatrices.length
    );
    amberConeMatrices.forEach((m, i) => amberConeInst.setMatrixAt(i, m));
    amberConeInst.instanceMatrix.needsUpdate = true;
    amberConeInst.frustumCulled = false;
    group.add(amberConeInst);
  }
  if (amberPoolMatrices.length > 0) {
    const amberPoolInst = new THREE.InstancedMesh(
      groundPoolGeo,
      mats.lampAmberConeMat,
      amberPoolMatrices.length
    );
    amberPoolMatrices.forEach((m, i) => amberPoolInst.setMatrixAt(i, m));
    amberPoolInst.instanceMatrix.needsUpdate = true;
    amberPoolInst.frustumCulled = false;
    group.add(amberPoolInst);
  }
  if (sodiumHeadMatrices.length > 0) {
    const sodInst = new THREE.InstancedMesh(
      lampHeadGeo,
      mats.lampSodiumWarmMat,
      sodiumHeadMatrices.length
    );
    sodiumHeadMatrices.forEach((m, i) => sodInst.setMatrixAt(i, m));
    sodInst.instanceMatrix.needsUpdate = true;
    sodInst.frustumCulled = false;
    group.add(sodInst);
  }
  if (chdHeadMatrices.length > 0) {
    const chdLumInst = new THREE.InstancedMesh(
      globeHeadGeo,
      mats.lampChdWarmMat,
      chdHeadMatrices.length
    );
    chdHeadMatrices.forEach((m, i) => chdLumInst.setMatrixAt(i, m));
    chdLumInst.instanceMatrix.needsUpdate = true;
    chdLumInst.frustumCulled = false;
    group.add(chdLumInst);
  }

  // 3 Pooled Dynamic White Streetlight PointLights (active in dawn/dusk/night/monsoon)
  const pooledWhiteLights: THREE.PointLight[] = [];
  for (let i = 0; i < 3; i++) {
    const pl = new THREE.PointLight(0xffffff, 0, 56, 1.35);
    pooledWhiteLights.push(pl);
    group.add(pl);
  }
  let pooledLightTargetIntensity = 0;

  // 7. Distinct Non-Monotonic Regional Architectural Skylines (Stepped NCR Towers, Courtyard Apartments, Chandigarh Béton Brut & Plazas)
  const cityClusters: CityClusterSpec[] = [
    // Gurugram CyberHub / Golf Course / SPR glass towers & luxury high-rises
    {
      cx: 95,
      cz: -280,
      cy: 0,
      count: 62,
      spreadX: 250,
      spreadZ: 620,
      minH: 18,
      maxH: 108,
      styles: ['glass', 'glass', 'apartment', 'commercial'],
      tintPalette: [0xf8fafc, 0xe2e8f0, 0xdbeafe, 0xfef3c7],
    },
    {
      cx: -165,
      cz: -380,
      cy: 0,
      count: 54,
      spreadX: 250,
      spreadZ: 580,
      minH: 16,
      maxH: 92,
      styles: ['apartment', 'glass', 'commercial'],
      tintPalette: [0xf8fafc, 0xf1f5f9, 0xe2e8f0, 0xfde68a],
    },
    // Dwarka Expressway Sector 102–113 varied high-rise skyline
    {
      cx: -430,
      cz: -1350,
      cy: 0,
      count: 64,
      spreadX: 430,
      spreadZ: 1120,
      minH: 15,
      maxH: 86,
      styles: ['apartment', 'glass', 'commercial'],
      tintPalette: [0xf8fafc, 0xe2e8f0, 0xf5f5f4],
    },
    // West & Outer Delhi UER II (Dwarka / Najafgarh / Mundka)
    {
      cx: -360,
      cz: -3050,
      cy: 0,
      count: 78,
      spreadX: 560,
      spreadZ: 1150,
      minH: 11,
      maxH: 46,
      styles: ['apartment', 'commercial', 'commercial'],
      tintPalette: [0xf5f5f4, 0xe7e5e4, 0xfef9c3],
    },
    // GT Road / Panipat / Karnal / Ambala corridor towns
    {
      cx: -280,
      cz: -10200,
      cy: 3.5,
      count: 54,
      spreadX: 480,
      spreadZ: 3400,
      minH: 9,
      maxH: 32,
      styles: ['commercial', 'apartment'],
      tintPalette: [0xfafaf9, 0xfef3c7, 0xe5e7eb],
    },
    // Chandigarh Modernist Sectors (Le Corbusier low-rise béton brut & courtyard grid)
    {
      cx: -820,
      cz: -16580,
      cy: 11,
      count: 104,
      spreadX: 660,
      spreadZ: 840,
      minH: 8,
      maxH: 21,
      styles: ['chandigarh'],
      tintPalette: [0xf1f5f9, 0xe2e8f0, 0xe7e5e4],
    },
    // Zirakpur / Panchkula Gateway high-rises & malls (east of Chandigarh border)
    {
      cx: -300,
      cz: -15860,
      cy: 8.5,
      count: 34,
      spreadX: 210,
      spreadZ: 340,
      minH: 14,
      maxH: 56,
      styles: ['apartment', 'commercial', 'glass'],
      tintPalette: [0xf8fafc, 0xf1f5f9, 0xe2e8f0],
    },
    // IMT Manesar / Kundli Industrial & Logistics Parks along KMP / NH-152D edge
    {
      cx: -540,
      cz: -4550,
      cy: 0,
      count: 38,
      spreadX: 460,
      spreadZ: 880,
      minH: 7,
      maxH: 15,
      styles: ['industrial', 'commercial'],
      tintPalette: [0xe2e8f0, 0xdbeafe, 0xf1f5f9, 0xcbd5e1],
    },
    // Dharampur / Kumarhatti / Kasauli Colonial Hill Bungalows & Sloped Terraced Estates
    {
      cx: 310,
      cz: -19100,
      cy: 120,
      count: 42,
      spreadX: 520,
      spreadZ: 980,
      minH: 6,
      maxH: 14,
      styles: ['colonial_hill', 'colonial_hill', 'commercial'],
      tintPalette: [0xfefce8, 0xfafaf9, 0xfef3c7, 0xf1f5f9],
      groundFollowTerrain: true,
    },
  ];

  const customCityClusters: CityClusterSpec[] =
    isCustomPan && panPlan && panEndPos
      ? [
          {
            cx: 0,
            cz: -360,
            cy: 0,
            count: Math.max(12, Math.round(panPlan.start.biome_weights.urban * 68)),
            spreadX: 340,
            spreadZ: 640,
            minH: panPlan.start.elevation_m > 900 ? 7 : 12,
            maxH: panPlan.start.elevation_m > 900 ? 18 : 68,
            styles:
              panPlan.start.elevation_m > 900
                ? ['colonial_hill', 'commercial']
                : ['glass', 'apartment', 'commercial'],
            tintPalette: [0xf8fafc, 0xe2e8f0, 0xfef3c7, 0xdbeafe],
            groundFollowTerrain: panPlan.start.elevation_m > 450,
          },
          {
            cx: panEndPos.x,
            cz: panEndPos.z + 240,
            cy: panEndPos.y,
            count: Math.max(14, Math.round((panPlan.end.biome_weights.urban + 0.25) * 44)),
            spreadX: 360,
            spreadZ: 540,
            minH: panPlan.end.elevation_m > 900 ? 6 : 10,
            maxH: panPlan.end.elevation_m > 900 ? 16 : 48,
            styles:
              panPlan.end.elevation_m > 900
                ? ['colonial_hill', 'colonial_hill', 'commercial']
                : ['apartment', 'commercial', 'glass'],
            tintPalette: [0xfefce8, 0xf8fafc, 0xe2e8f0, 0xfef3c7],
            groundFollowTerrain: true,
          },
        ]
      : cityClusters;

  buildNonMonotonicCityBuildings({
    group,
    mats,
    clusters: customCityClusters,
    isNearAnyRoad,
    geometriesToDispose,
    sampleTerrainHeight: getSculptedHillY,
  });

  const tmpColor = new THREE.Color();

  // 8. Native Haryana–Himachal Transition Vegetation & Expressway Median Bougainvillea
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 6.2, 7);

  // Crooked multi-branch Chir pine bark trunk (Pinus roxburghii) with extended root anchor
  const pMainTrunk = new THREE.CylinderGeometry(0.16, 0.38, 8.4, 7);
  const pBranchL = new THREE.CylinderGeometry(0.06, 0.12, 2.5, 5);
  pBranchL.rotateZ(0.68);
  pBranchL.translate(-0.75, 2.4, 0.15);
  const pBranchR = new THREE.CylinderGeometry(0.06, 0.12, 2.3, 5);
  pBranchR.rotateZ(-0.62);
  pBranchR.translate(0.7, 2.8, -0.2);
  const pineTrunkGeo = mergeGeometries([pMainTrunk, pBranchL, pBranchR])!;
  pMainTrunk.dispose();
  pBranchL.dispose();
  pBranchR.dispose();

  // 8a. Feathery Multi-Plane Alpha-Cutout Himalayan Chir Pines (lower, mid & upper tufted tiers)
  const pLow1 = new THREE.PlaneGeometry(5.6, 5.2);
  pLow1.rotateY(0.25);
  pLow1.translate(0, -1.85, 0);
  const pLow2 = new THREE.PlaneGeometry(5.6, 5.2);
  pLow2.rotateY(1.82);
  pLow2.translate(0, -1.75, 0);
  const pPlane1 = new THREE.PlaneGeometry(6.4, 5.8);
  pPlane1.translate(0, -0.35, 0);
  const pPlane2 = new THREE.PlaneGeometry(6.4, 5.8);
  pPlane2.rotateY(Math.PI / 3);
  pPlane2.translate(0, -0.3, 0);
  const pPlane3 = new THREE.PlaneGeometry(6.4, 5.8);
  pPlane3.rotateY((Math.PI * 2) / 3);
  pPlane3.translate(0, -0.25, 0);
  const pTop1 = new THREE.PlaneGeometry(4.9, 4.6);
  pTop1.rotateY(0.52);
  pTop1.translate(0.15, 2.05, 0);
  const pTop2 = new THREE.PlaneGeometry(4.9, 4.6);
  pTop2.rotateY(2.1);
  pTop2.translate(-0.15, 2.15, 0);
  const pineCanopyGeo = mergeGeometries([
    pLow1,
    pLow2,
    pPlane1,
    pPlane2,
    pPlane3,
    pTop1,
    pTop2,
  ])!;
  pLow1.dispose();
  pLow2.dispose();
  pPlane1.dispose();
  pPlane2.dispose();
  pPlane3.dispose();
  pTop1.dispose();
  pTop2.dispose();

  // 8b. Alpha-Cutout Multi-Plane Broadleaf / Amaltas / Chandigarh Pink Blossom Tree Canopies (zero polygon blobs!)
  const makeCrossedCanopyGeo = (w: number, h: number, yShift = 0): THREE.BufferGeometry => {
    const pl1 = new THREE.PlaneGeometry(w, h);
    pl1.translate(0, yShift, 0);
    const pl2 = new THREE.PlaneGeometry(w, h);
    pl2.rotateY(Math.PI / 4);
    pl2.translate(0, yShift + 0.15, 0);
    const pl3 = new THREE.PlaneGeometry(w, h);
    pl3.rotateY(Math.PI / 2);
    pl3.translate(0, yShift - 0.1, 0);
    const pl4 = new THREE.PlaneGeometry(w, h);
    pl4.rotateY((Math.PI * 3) / 4);
    pl4.translate(0, yShift + 0.1, 0);
    const topCap = new THREE.PlaneGeometry(w * 0.88, w * 0.88);
    topCap.rotateX(-Math.PI * 0.38);
    topCap.translate(0, yShift + h * 0.25, 0);
    const merged = mergeGeometries([pl1, pl2, pl3, pl4, topCap])!;
    pl1.dispose();
    pl2.dispose();
    pl3.dispose();
    pl4.dispose();
    topCap.dispose();
    return merged;
  };
  const leafCanopyGeo = makeCrossedCanopyGeo(6.8, 6.2, 0.15);

  // 8c. Native Haryana Tall Slender Eucalyptus (Safeda) Windbreaks (alpha-cutout crossed planes)
  const eucaTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 8.6, 6);
  const eucaCanopyGeo = makeCrossedCanopyGeo(5.2, 7.6, 0.6);

  // 8d. Native Haryana Semi-Arid Layered Flat-Top Kikar (Acacia) (alpha-cutout wide planes)
  const kikarCanopyGeo = makeCrossedCanopyGeo(7.6, 4.4, -0.15);

  // 8e. Alpha-Cutout Crossed Median Bougainvillea / Oleander Bush & Shivalik Shrub Geometry
  const shrubGeo = makeCrossedCanopyGeo(1.75, 1.35, -0.05);
  const bloomGeo = makeCrossedCanopyGeo(1.35, 1.05, 0.12);

  // 8f. Shivalik Cliff Rock Boulders
  const rockGeo = new THREE.DodecahedronGeometry(1.45, 0);
  rockGeo.scale(1.3, 0.72, 1.05);

  geometriesToDispose.push(
    trunkGeo,
    pineTrunkGeo,
    pineCanopyGeo,
    leafCanopyGeo,
    eucaTrunkGeo,
    eucaCanopyGeo,
    kikarCanopyGeo,
    shrubGeo,
    bloomGeo,
    rockGeo
  );

  const treeSamples: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    spreadXZ?: number;
    species:
      | 'pine'
      | 'eucalyptus'
      | 'kikar'
      | 'broad'
      | 'amaltas'
      | 'ashoka'
      | 'pink_blossom';
    leanX?: number;
    leanZ?: number;
    whitewashed?: boolean;
  }> = [];
  const medianBushMatrices: THREE.Matrix4[] = [];
  const medianBloomMatrices: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const hillShrubMatrices: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const hillRockMatrices: THREE.Matrix4[] = [];

  let tSeed = 777;
  const tRand = () => {
    tSeed = (tSeed * 16807) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };

  for (const seg of network.segmentList) {
    const isHill =
      seg.roadClass === 'hill_nahan' ||
      seg.roadClass === 'hill_myst' ||
      seg.id === 'himalayan_expy_dharampur' ||
      seg.id === 'pinjore_nh5' ||
      seg.id === 'nh5_narkanda';
    const isUk =
      seg.id === 'uttarakhand_dehradun' || seg.id === 'kgp_uttarakhand';
    const isChd = seg.id.startsWith('chandigarh_');
    const isGtOrSaha =
      seg.id === 'gt_road_north' ||
      seg.id === 'nh152_saha_road' ||
      seg.id === 'trans_haryana_north';
    const isKmpOrNe5 =
      seg.id === 'nh9_to_kmp' ||
      seg.id === 'delhi_katra_trans_haryana' ||
      seg.id === 'delhi_katra_spur' ||
      seg.id === 'uer_ii';

    // Expressway & Chandigarh central median flowering bougainvillea / oleander planters
    if (
      seg.hasMedian &&
      !seg.elevated &&
      (seg.roadClass === 'expressway' || isChd) &&
      seg.id !== 'himalayan_expy_dharampur'
    ) {
      const planterStep = isChd ? 7.5 : 16;
      for (let s = 20; s < seg.worldLength - 20; s += planterStep) {
        const pt = network.sampleAtS(seg.id, s);
        const t = s / seg.worldLength;
        // Skip near toll plazas
        if (seg.features.some((f) => f.kind === 'toll' && Math.abs(f.t - t) < 0.04)) {
          continue;
        }
        const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
        dummy.position.set(pt.position.x, pt.position.y + 0.84, pt.position.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(0.75, 0.72, 1.25);
        dummy.updateMatrix();
        medianBushMatrices.push(dummy.matrix.clone());

        if (tRand() > 0.35) {
          dummy.position.set(
            pt.position.x + (tRand() - 0.5) * 0.25,
            pt.position.y + 1.15,
            pt.position.z + (tRand() - 0.5) * 0.25
          );
          dummy.scale.setScalar(0.85);
          dummy.updateMatrix();
          const bloomPalette = [0xdb2777, 0xec4899, 0xf8fafc, 0xf97316];
          medianBloomMatrices.push({
            matrix: dummy.matrix.clone(),
            color: bloomPalette[Math.floor(tRand() * bloomPalette.length)],
          });
        }
      }
    }

    const panMidSample = isCustomPan ? network.getPanSampleAt(seg.id, 0.5) : null;
    const step = isCustomPan
      ? isSoftwareGl
        ? 11.5
        : 8.5
      : isHill
        ? isSoftwareGl
          ? 5.2
          : 3.6
        : isUk
          ? isSoftwareGl
            ? 7.2
            : 5.2
          : isChd
            ? 18.0
            : isGtOrSaha
              ? 28
              : 50;
    for (let s = 14; s < seg.worldLength - 14; s += step) {
      const pt = network.sampleAtS(seg.id, s);
      const t = s / seg.worldLength;
      const panSmp = isCustomPan ? network.getPanSampleAt(seg.id, t) : null;
      const elevationHereM = panSmp
        ? panSmp.elevationM
        : Math.max(0, pt.position.y) / 0.14 + 252;
      const mountainSection = panSmp
        ? isMountainSection(panSmp.elevationM)
        : (isHill || isUk) && elevationHereM > 600;
      let uphillSide: 1 | -1 = 1;
      if (isHill || isUk || isCustomPan) {
        const probe = 45;
        const yLeft = getSculptedHillY(
          pt.position.x - pt.right.x * probe,
          pt.position.z - pt.right.z * probe
        );
        const yRight = getSculptedHillY(
          pt.position.x + pt.right.x * probe,
          pt.position.z + pt.right.z * probe
        );
        uphillSide = yRight >= yLeft ? 1 : -1;
      }
      // Open-mountain sightline rule: dense trees hug the uphill cut slope only;
      // the valley side stays open even when the nearby shelf reads flat.
      const openValleyGating = mountainSection;
      for (const side of [-1, 1]) {
        if (
          openValleyGating &&
          !shouldPlaceDenseTrees(elevationHereM, side === uphillSide ? 1 : -1)
        ) {
          continue;
        }
        const dist =
          seg.width * 0.5 +
          (isChd
            ? 3.8
            : isHill || isUk || (panSmp && panSmp.elevationM >= 750)
              ? 4.2 + tRand() * 18
              : 8.5 + tRand() * 26);
        const tx = pt.position.x + pt.right.x * side * dist;
        const tz = pt.position.z + pt.right.z * side * dist;
        if (isNearAnyRoad(tx, tz, isChd ? 4.2 : isHill || isUk ? 5.5 : 7.5)) continue;
        const ty =
          isHill || isUk || isCustomPan ? getSculptedHillY(tx, tz) - 1.45 : pt.position.y;

        let species:
          | 'pine'
          | 'eucalyptus'
          | 'kikar'
          | 'broad'
          | 'amaltas'
          | 'ashoka'
          | 'pink_blossom' = 'broad';
        let spreadXZ = 1.0;
        let thinAlpine = false;

        if (isCustomPan && panSmp) {
          const bw = panSmp.biomeWeights;
          const isAlpine = panSmp.elevationM >= 1150 || bw.high_himalaya >= 0.34;
          const isDesert = bw.aravalli_desert >= 0.36 && !isAlpine;
          const isFoothill = bw.shivalik_foothills >= 0.36 && !isAlpine;
          const isUrban = bw.urban >= 0.45 && !isAlpine;
          if (isAlpine) {
            // Real timberline: above ~3,200 m conifers give way to sparse alpine scrub.
            const aboveTimberline = panSmp.elevationM >= 3200;
            if (aboveTimberline && tRand() < 0.72) thinAlpine = true;
            species = aboveTimberline ? 'broad' : tRand() > 0.22 ? 'pine' : 'broad';
          } else if (isDesert) {
            species = tRand() > 0.35 ? 'kikar' : 'broad';
          } else if (isFoothill) {
            species = tRand() > 0.25 ? 'broad' : 'kikar';
            spreadXZ = 1.15;
          } else if (isUrban) {
            const ur = tRand();
            species = ur > 0.96 ? 'pink_blossom' : ur > 0.54 ? 'ashoka' : 'broad';
          } else {
            species = tRand() > 0.45 ? 'eucalyptus' : tRand() > 0.2 ? 'kikar' : 'broad';
          }

          if (panSmp.treeDensity > 0.42 && tRand() > 0.32) {
            const dist2 = seg.width * 0.5 + 17 + tRand() * 36;
            const tx2 = pt.position.x + pt.right.x * side * dist2;
            const tz2 = pt.position.z + pt.right.z * side * dist2;
            if (!isNearAnyRoad(tx2, tz2, 5.5)) {
              const ty2 = getSculptedHillY(tx2, tz2) - 1.45;
              treeSamples.push({
                x: tx2,
                y: ty2,
                z: tz2,
                scale: 1.05 + tRand() * 0.9,
                species: isAlpine ? 'pine' : isDesert ? 'kikar' : 'broad',
              });
            }
          }

          // Upper uphill-slope conifer tier for Pan-North mountain sections (never spills into the valley)
          if (openValleyGating && side === uphillSide && tRand() > 0.18) {
            const dist3 = seg.width * 0.5 + 46 + tRand() * 58;
            const tx3 = pt.position.x + pt.right.x * side * dist3;
            const tz3 = pt.position.z + pt.right.z * side * dist3;
            if (!isNearAnyRoad(tx3, tz3, 7.2)) {
              const ty3 = getSculptedHillY(tx3, tz3) - 1.45;
              treeSamples.push({
                x: tx3,
                y: ty3,
                z: tz3,
                scale: 1.24 + tRand() * 1.0,
                species: panSmp.elevationM >= 1150 ? 'pine' : 'broad',
              });
            }
          }
        } else {
        // Hard elevation & coordinate gate: Chir/Deodar pines strictly >= 800m ASL (ty >= 82 && tz <= -18200)
        const allowPineHere = ty >= 82 && tz <= -18200;

        if (isUk) {
          // Dehradun / Saharanpur Sal valley (< 800m): lush broadleaf Sal & Shisham, zero misplaced pines
          species = tRand() > 0.25 ? 'broad' : 'eucalyptus';
          spreadXZ = 1.15;
        } else if (isHill) {
          // Species mix follows the biome's real elevation-zoned flora profile
          // instead of a single hard-coded pine/broadleaf coin flip.
          const hillBiome = classifyBiomeAt(tx, tz, ty);
          const flora = getBiomeFloraProfile(hillBiome, elevationHereM);
          const pineShare = flora.speciesWeights.reduce(
            (sum, w) =>
              sum +
              (w.species === 'chir_pine' || w.species === 'deodar' ? w.weight : 0),
            0
          );
          if (allowPineHere && tRand() < pineShare) {
            species = 'pine';
          } else if (elevationHereM < 800) {
            // Lower Pinjore / Parwanoo foothills (< 800m): tropical broadleaf & Acacia transitions
            species = tRand() > 0.35 ? 'broad' : 'kikar';
          } else {
            species = 'broad';
          }

          // Add Shivalik understory oak/fern/rhododendron shrubs + jagged cliff rock boulders near verge
          if (tRand() > 0.16) {
            const sx = pt.position.x + pt.right.x * side * (seg.width * 0.5 + 3.0);
            const sz = pt.position.z + pt.right.z * side * (seg.width * 0.5 + 3.0);
            if (!isNearAnyRoad(sx, sz, 2.0)) {
              const sy = getSculptedHillY(sx, sz) + 0.15;
              dummy.position.set(sx, sy, sz);
              dummy.rotation.set(0, tRand() * Math.PI, 0);
              dummy.scale.setScalar(1.08 + tRand() * 0.85);
              dummy.updateMatrix();
              const lushShrubTint = [0x48a842, 0x62be54, 0x7fd268];
              hillShrubMatrices.push({
                matrix: dummy.matrix.clone(),
                color:
                  tRand() > 0.9
                    ? 0xbe123c
                    : lushShrubTint[Math.floor(tRand() * lushShrubTint.length)],
              });
            }
          }
          if (side === -1 && tRand() > 0.26) {
            const rx = pt.position.x + pt.right.x * side * (seg.width * 0.5 + 1.85 + tRand() * 4.5);
            const rz = pt.position.z + pt.right.z * side * (seg.width * 0.5 + 1.85 + tRand() * 4.5);
            if (!isNearAnyRoad(rx, rz, 1.8)) {
              dummy.position.set(rx, getSculptedHillY(rx, rz) + 0.2, rz);
              dummy.rotation.set(tRand() * 0.5, tRand() * Math.PI, tRand() * 0.4);
              dummy.scale.setScalar(0.75 + tRand() * 1.15);
              dummy.updateMatrix();
              hillRockMatrices.push(dummy.matrix.clone());
            }
          }
        } else if (isChd) {
          // Chandigarh Sector avenues: lush Banyan/Peepal (wide spreading crowns), Ashoka columns, Amaltas & Pink Blossom — ZERO pines
          const r = tRand();
          if (r > 0.96) {
            species = 'pink_blossom';
          } else if (r > 0.70) {
            species = 'amaltas';
          } else if (r > 0.28) {
            species = 'ashoka';
            spreadXZ = 0.68;
          } else {
            species = 'broad'; // Banyan & Peepal broad canopy
            spreadXZ = 0.95;
          }
        } else if (isGtOrSaha) {
          species = tRand() > 0.42 ? 'eucalyptus' : tRand() > 0.2 ? 'kikar' : 'broad';
        } else if (isKmpOrNe5) {
          species = tRand() > 0.45 ? 'kikar' : tRand() > 0.35 ? 'eucalyptus' : 'broad';
        }
        }

        // Chandigarh avenue trees arch gently inward with municipal whitewashed trunks
        const archAmt = isChd ? 0.07 : 0;
        if (thinAlpine) continue;
        treeSamples.push({
          x: tx,
          y: ty,
          z: tz,
          scale: (isHill || isUk || (panMidSample && panMidSample.elevationM > 800) ? 1.05 : 0.72) + tRand() * (isHill ? 0.75 : 0.38),
          spreadXZ,
          species,
          leanX: isChd ? -pt.right.x * side * archAmt : 0,
          leanZ: isChd ? -pt.right.z * side * archAmt : 0,
          whitewashed: isChd,
        });

        // Second mid-slope tier (pines only at >= 800m elevation, Sal/broadleaf below)
        if (!isCustomPan && (isHill || isUk) && tRand() > 0.05) {
          const dist2 = seg.width * 0.5 + 16 + tRand() * 34;
          const tx2 = pt.position.x + pt.right.x * side * dist2;
          const tz2 = pt.position.z + pt.right.z * side * dist2;
          if (!isNearAnyRoad(tx2, tz2, 6.2)) {
            const ty2 = getSculptedHillY(tx2, tz2) - 1.45;
            treeSamples.push({
              x: tx2,
              y: ty2,
              z: tz2,
              scale: 1.24 + tRand() * 0.96,
              species: isHill && ty2 >= 82 && tz2 <= -18200 ? 'pine' : 'broad',
            });
          }
        }

        // Third upper-slope Shivalik ridge tier (pines strictly >= 800m elevation)
        if (!isCustomPan && (isHill || isUk) && tRand() > 0.16) {
          const dist3 = seg.width * 0.5 + 46 + tRand() * 58;
          const tx3 = pt.position.x + pt.right.x * side * dist3;
          const tz3 = pt.position.z + pt.right.z * side * dist3;
          if (!isNearAnyRoad(tx3, tz3, 7.2)) {
            const ty3 = getSculptedHillY(tx3, tz3) - 1.45;
            treeSamples.push({
              x: tx3,
              y: ty3,
              z: tz3,
              scale: 1.32 + tRand() * 1.05,
              species: isHill && ty3 >= 82 && tz3 <= -18200 ? 'pine' : 'broad',
            });
          }
        }
      }
    }
  }

  // State-identity roadside landmarks along custom Pan-North India corridors
  if (isCustomPan && panPlan) {
    const panLandmarkGroup = new THREE.Group();
    panLandmarkGroup.name = 'PanStateLandmarks';
    const panPathCities = getPanRouteCityPath(panPlan.start, panPlan.end);
    const placedGeographicLandmarks = new Set<string>();
    let lmSeed = 9187;
    const lmRand = () => {
      lmSeed = (lmSeed * 16807) % 2147483647;
      return (lmSeed - 1) / 2147483646;
    };
    for (const seg of network.segmentList) {
      if (!seg.id.startsWith('pan_leg_')) continue;
      const spacing = isSoftwareGl ? 520 : 340;
      const placements = Math.max(2, Math.floor(seg.worldLength / spacing));
      for (let i = 0; i < placements; i++) {
        const t = (i + 0.28 + lmRand() * 0.44) / placements;
        const pt = network.sampleAtS(seg.id, t * seg.worldLength);
        const smp = network.getPanSampleAt(seg.id, t);
        if (!smp) continue;
        let nearestCity = panPathCities[0];
        let bestCityD2 = Infinity;
        for (const c of panPathCities) {
          const dLat = c.lat - smp.lat;
          const dLon = c.lon - smp.lon;
          const d2 = dLat * dLat + dLon * dLon;
          if (d2 < bestCityD2) {
            bestCityD2 = d2;
            nearestCity = c;
          }
        }
        const kinds = getCityLandmarkKinds(nearestCity);
        if (kinds.length === 0) continue;
        if (panPlan.geographicSource && haversineKm(nearestCity.lat, nearestCity.lon, smp.lat, smp.lon) > 15) continue;
        const iconic = [
          'india_gate',
          'golden_temple',
          'hawa_mahal',
          'shimla_church',
          'taj_mahal',
          'qutub_minar',
          'lotus_temple',
          'hadimba_temple',
          'naina_lake',
          'lakshman_jhula',
        ];
        const nearCity = haversineKm(nearestCity.lat, nearestCity.lon, smp.lat, smp.lon) <= 15;
        const choices = kinds.filter(k => !iconic.includes(k));
        const kind: StateLandmarkKind = nearCity && iconic.includes(kinds[0])
          ? kinds[0] : (choices.length ? choices[(i + seg.id.length) % choices.length] : kinds[0]);
        const landmarkKey = `${nearestCity.id}:${kind}`;
        if ((panPlan.geographicSource || iconic.includes(kind)) && placedGeographicLandmarks.has(landmarkKey)) continue;
        const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
        let dist: number;
        let scale: number;
        if (kind === 'snow_peak') {
          dist = 280 + lmRand() * 220;
          scale = 2.2 + lmRand() * 1.4;
        } else if (kind === 'fort_ridge') {
          dist = 260 + lmRand() * 180;
          scale = 1.8 + lmRand() * 0.8;
        } else if (kind === 'beas_bridge') {
          dist = 120 + lmRand() * 90;
          scale = 1.4 + lmRand() * 0.5;
        } else if (kind === 'tunnel_portal') {
          dist = seg.width * 0.5 + 22 + lmRand() * 8;
          scale = 1.0 + lmRand() * 0.2;
        } else if (kind === 'tata_myst_enclave') {
          dist = seg.width * 0.5 + 26 + lmRand() * 10;
          scale = 1.0 + lmRand() * 0.25;
        } else if (kind === 'golden_temple_arch') {
          dist = seg.width * 0.5 + 20 + lmRand() * 8;
          scale = 1.15 + lmRand() * 0.25;
        } else if (kind === 'bro_milestone') {
          dist = seg.width * 0.5 + 3.4 + lmRand() * 2.2;
          scale = 0.85 + lmRand() * 0.25;
        } else if (kind === 'lit_dhaba') {
          dist = seg.width * 0.5 + 11 + lmRand() * 6;
          scale = 0.9 + lmRand() * 0.22;
        } else if (kind === 'mustard_field') {
          dist = seg.width * 0.5 + 17 + lmRand() * 14;
          scale = 1.0 + lmRand() * 0.4;
        } else if (kind === 'red_sandstone_arch') {
          dist = seg.width * 0.5 + 14 + lmRand() * 10;
          scale = 0.9 + lmRand() * 0.3;
        } else if (kind === 'stupa') {
          dist = seg.width * 0.5 + 20 + lmRand() * 14;
          scale = 1.15 + lmRand() * 0.5;
        } else if (kind === 'taj_mahal') {
          dist = 190 + lmRand() * 70;
          scale = 1.7 + lmRand() * 0.55;
        } else if (kind === 'qutub_minar') {
          dist = 170 + lmRand() * 70;
          scale = 1.5 + lmRand() * 0.45;
        } else if (kind === 'lotus_temple') {
          dist = 170 + lmRand() * 80;
          scale = 1.35 + lmRand() * 0.4;
        } else if (kind === 'hadimba_temple') {
          dist = seg.width * 0.5 + 24 + lmRand() * 16;
          scale = 1.25 + lmRand() * 0.4;
        } else if (kind === 'naina_lake') {
          dist = 210 + lmRand() * 90;
          scale = 1.55 + lmRand() * 0.45;
        } else if (kind === 'lakshman_jhula') {
          dist = 130 + lmRand() * 70;
          scale = 1.2 + lmRand() * 0.35;
        } else {
          dist = seg.width * 0.5 + 18 + lmRand() * 16;
          scale = 0.95 + lmRand() * 0.3;
        }
        const wx = pt.position.x + pt.right.x * side * dist;
        const wz = pt.position.z + pt.right.z * side * dist;
        if (kind !== 'snow_peak' && isNearAnyRoad(wx, wz, 6.5)) continue;
        const groundY = getSculptedHillY(wx, wz);
        const wy = kind === 'snow_peak' ? groundY - 2 : groundY + 0.04;
        const obj = createStateLandmarkObject(kind, scale);
        obj.position.set(wx, wy, wz);
        if (kind !== 'snow_peak') {
          obj.rotation.y = Math.atan2(-side * pt.right.x, -side * pt.right.z);
        }
        panLandmarkGroup.add(obj);
        if (panPlan.geographicSource || iconic.includes(kind)) placedGeographicLandmarks.add(landmarkKey);
      }
    }
    group.add(panLandmarkGroup);
  }

  if (!isCustomPan) {
  // Lush Sector Park Trees inside Chandigarh Sectors (Banyan, Peepal, Ashoka, Amaltas & Pink Blossom — 0 pines)
  for (const sector of CHANDIGARH_SECTORS) {
    const [sx, sy, sz] = sector.center;
    const [sw, sd] = sector.size;
    for (let i = 0; i < 24; i++) {
      const tx = sx + (tRand() - 0.5) * (sw * 0.78);
      const tz = sz + (tRand() - 0.5) * (sd * 0.78);
      if (isNearAnyRoad(tx, tz, 6.0)) continue;
      const roll = tRand();
      const sp =
        roll < sector.pinkBlossomWeight
          ? 'pink_blossom'
          : roll > 0.65
            ? 'amaltas'
            : roll > 0.42
              ? 'ashoka'
              : 'broad';
      treeSamples.push({
        x: tx,
        y: sy,
        z: tz,
        scale: 0.95 + tRand() * 0.55,
        spreadXZ: sp === 'broad' ? 1.38 : sp === 'ashoka' ? 0.68 : 1.0,
        species: sp,
        whitewashed: true,
      });
    }
  }

  // Extra dense Himalayan Chir/Deodar pine forest grove around Tata Myst Kasauli, Kumarhatti & NH-5 Narkanda (>= 800m only)
  const extraHillPines = isSoftwareGl ? 2200 : 4200;
  for (let i = 0; i < extraHillPines; i++) {
    const px = -240 + tRand() * 1750;
    const pz = -18600 - tRand() * 7600;
    if (Math.hypot(px - 460, pz + 20920) < 58) continue;
    if (isNearAnyRoad(px, pz, 6.8)) continue;
    const py = getSculptedHillY(px, pz) - (isSoftwareGl ? 2.6 : 1.7);
    treeSamples.push({
      x: px,
      y: py,
      z: pz,
      scale: 1.05 + tRand() * 0.95,
      species: py >= 80 ? 'pine' : 'broad',
    });
  }

  // Dense Uttarakhand Shivalik / Dehradun Sal Forest Grove (broadleaf Sal/Shisham below 800m, zero misplaced pines)
  const extraUkSal = isSoftwareGl ? 520 : 950;
  for (let i = 0; i < extraUkSal; i++) {
    const px = 260 + tRand() * 1650;
    const pz = -4600 - tRand() * 8800;
    if (isNearAnyRoad(px, pz, 7.2)) continue;
    const py = getSculptedHillY(px, pz) - 1.45;
    treeSamples.push({
      x: px,
      y: py,
      z: pz,
      scale: 1.05 + tRand() * 0.8,
      spreadXZ: 1.2,
      species: 'broad',
    });
  }

  // Hard elevation/zone guard: never allow any pine below 800m ASL (y < 80 or south of Kasauli climb z > -18200)
  for (const t of treeSamples) {
    if (t.species === 'pine' && (t.y < 80 || t.z > -18200)) {
      t.species = 'broad';
    }
  }
  }

  const pines = treeSamples.filter((t) => t.species === 'pine');
  const eucas = treeSamples.filter((t) => t.species === 'eucalyptus');
  const kikars = treeSamples.filter((t) => t.species === 'kikar');
  const broadsPlain = treeSamples.filter(
    (t) => (t.species === 'broad' || t.species === 'amaltas' || t.species === 'ashoka') && !t.whitewashed
  );
  const broadsChd = treeSamples.filter(
    (t) => (t.species === 'broad' || t.species === 'amaltas' || t.species === 'ashoka') && t.whitewashed
  );
  const pinks = treeSamples.filter((t) => t.species === 'pink_blossom');

  if (pines.length > 0) {
    const pineTrunks = new THREE.InstancedMesh(
      pineTrunkGeo,
      mats.pineTrunkMat,
      pines.length
    );
    const pineCrowns = new THREE.InstancedMesh(
      pineCanopyGeo,
      mats.pineFoliageMat,
      pines.length
    );
    const pineShades = [0xcfdcc8, 0xb6ccb0, 0x94b08e, 0xdbe8d8, 0x87a283];
    pines.forEach((p, idx) => {
      const lean = ((idx % 7) - 3) * 0.028;
      const heightStretch = 0.88 + ((idx * 37) % 100) / 260;
      const widthSpread = 0.86 + ((idx * 53) % 100) / 310;
      dummy.position.set(p.x, p.y + 3.6 * p.scale * heightStretch, p.z);
      dummy.rotation.set(lean, idx * 0.7, lean * 0.7);
      dummy.scale.set(p.scale * widthSpread, p.scale * heightStretch, p.scale * widthSpread);
      dummy.updateMatrix();
      pineTrunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, p.y + 6.9 * p.scale * heightStretch, p.z);
      dummy.rotation.set(lean * 0.45, idx * 0.7, lean * 0.45);
      dummy.scale.set(p.scale * widthSpread, p.scale * heightStretch, p.scale * widthSpread);
      dummy.updateMatrix();
      pineCrowns.setMatrixAt(idx, dummy.matrix);

      tmpColor.setHex(pineShades[idx % pineShades.length]);
      pineCrowns.setColorAt(idx, tmpColor);
    });
    pineTrunks.instanceMatrix.needsUpdate = true;
    pineCrowns.instanceMatrix.needsUpdate = true;
    if (pineCrowns.instanceColor) pineCrowns.instanceColor.needsUpdate = true;
    pineTrunks.frustumCulled = false;
    pineCrowns.frustumCulled = false;
    pineTrunks.computeBoundingSphere();
    pineCrowns.computeBoundingSphere();
    group.add(pineTrunks, pineCrowns);
  }

  if (eucas.length > 0) {
    const eucaTrunks = new THREE.InstancedMesh(
      eucaTrunkGeo,
      mats.eucalyptusTrunkMat,
      eucas.length
    );
    const eucaCrowns = new THREE.InstancedMesh(
      eucaCanopyGeo,
      mats.eucalyptusFoliageMat,
      eucas.length
    );
    const eucaShades = [0xffffff, 0xe8f3e8, 0xdbe8d8];
    eucas.forEach((e, idx) => {
      dummy.position.set(e.x, e.y + 4.3 * e.scale, e.z);
      dummy.rotation.set(0, idx * 0.9, 0);
      dummy.scale.setScalar(e.scale);
      dummy.updateMatrix();
      eucaTrunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(e.x, e.y + 8.6 * e.scale, e.z);
      dummy.updateMatrix();
      eucaCrowns.setMatrixAt(idx, dummy.matrix);

      tmpColor.setHex(eucaShades[idx % eucaShades.length]);
      eucaCrowns.setColorAt(idx, tmpColor);
    });
    eucaTrunks.instanceMatrix.needsUpdate = true;
    eucaCrowns.instanceMatrix.needsUpdate = true;
    if (eucaCrowns.instanceColor) eucaCrowns.instanceColor.needsUpdate = true;
    eucaTrunks.frustumCulled = false;
    eucaCrowns.frustumCulled = false;
    group.add(eucaTrunks, eucaCrowns);
  }

  if (kikars.length > 0) {
    const kikarTrunks = new THREE.InstancedMesh(
      trunkGeo,
      mats.pineTrunkMat,
      kikars.length
    );
    const kikarCrowns = new THREE.InstancedMesh(
      kikarCanopyGeo,
      mats.kikarFoliageMat,
      kikars.length
    );
    const kikarShades = [0xffffff, 0xeef2e2, 0xe0e8d0];
    kikars.forEach((k, idx) => {
      dummy.position.set(k.x, k.y + 2.0 * k.scale, k.z);
      dummy.rotation.set(0, idx * 1.3, 0);
      dummy.scale.setScalar(k.scale * 0.9);
      dummy.updateMatrix();
      kikarTrunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(k.x, k.y + 4.6 * k.scale, k.z);
      dummy.scale.setScalar(k.scale);
      dummy.updateMatrix();
      kikarCrowns.setMatrixAt(idx, dummy.matrix);

      tmpColor.setHex(kikarShades[idx % kikarShades.length]);
      kikarCrowns.setColorAt(idx, tmpColor);
    });
    kikarTrunks.instanceMatrix.needsUpdate = true;
    kikarCrowns.instanceMatrix.needsUpdate = true;
    if (kikarCrowns.instanceColor) kikarCrowns.instanceColor.needsUpdate = true;
    kikarTrunks.frustumCulled = false;
    kikarCrowns.frustumCulled = false;
    group.add(kikarTrunks, kikarCrowns);
  }

  const renderBroadGroup = (
    list: typeof broadsPlain,
    trunkMat: THREE.Material
  ) => {
    if (list.length === 0) return;
    const broadTrunks = new THREE.InstancedMesh(
      trunkGeo,
      trunkMat,
      list.length
    );
    const broadCrowns = new THREE.InstancedMesh(
      leafCanopyGeo,
      mats.broadleafFoliageMat,
      list.length
    );
    const broadShades = [0xffffff, 0xeaf5e8, 0xdcf0dc, 0xf3f8e6];
    list.forEach((b, idx) => {
      const xzSpread = b.spreadXZ ?? 1.0;
      const yStretch = b.species === 'ashoka' ? 1.38 : b.spreadXZ && b.spreadXZ > 1.2 ? 0.92 : 1.0;
      dummy.position.set(b.x + (b.leanX ?? 0) * 1.4, b.y + 2.1 * b.scale, b.z + (b.leanZ ?? 0) * 1.4);
      dummy.rotation.set(b.leanZ ?? 0, idx * 1.1, -(b.leanX ?? 0));
      dummy.scale.setScalar(b.scale);
      dummy.updateMatrix();
      broadTrunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(b.x + (b.leanX ?? 0) * 3.8, b.y + (5.7 * yStretch) * b.scale, b.z + (b.leanZ ?? 0) * 3.8);
      dummy.rotation.set(0, idx * 1.1, 0);
      dummy.scale.set(b.scale * xzSpread, b.scale * yStretch, b.scale * xzSpread);
      dummy.updateMatrix();
      broadCrowns.setMatrixAt(idx, dummy.matrix);

      tmpColor.setHex(
        b.species === 'amaltas'
          ? 0xfef08a
          : b.species === 'ashoka'
            ? 0x4ca64c
            : broadShades[idx % broadShades.length]
      );
      broadCrowns.setColorAt(idx, tmpColor);
    });
    broadTrunks.instanceMatrix.needsUpdate = true;
    broadCrowns.instanceMatrix.needsUpdate = true;
    if (broadCrowns.instanceColor) broadCrowns.instanceColor.needsUpdate = true;
    broadTrunks.frustumCulled = false;
    broadCrowns.frustumCulled = false;
    group.add(broadTrunks, broadCrowns);
  };
  renderBroadGroup(broadsPlain, mats.pineTrunkMat);
  renderBroadGroup(broadsChd, mats.chdWhitewashedTrunkMat);

  if (pinks.length > 0) {
    const pinkTrunks = new THREE.InstancedMesh(
      trunkGeo,
      mats.chdWhitewashedTrunkMat,
      pinks.length
    );
    const pinkCrowns = new THREE.InstancedMesh(
      leafCanopyGeo,
      mats.pinkBlossomFoliageMat,
      pinks.length
    );
    const pinkShades = [0xffffff, 0xfce7f3, 0xfbcfe8, 0xfff1f2];
    pinks.forEach((b, idx) => {
      dummy.position.set(b.x + (b.leanX ?? 0) * 1.4, b.y + 2.1 * b.scale, b.z + (b.leanZ ?? 0) * 1.4);
      dummy.rotation.set(b.leanZ ?? 0, idx * 1.37, -(b.leanX ?? 0));
      dummy.scale.setScalar(b.scale);
      dummy.updateMatrix();
      pinkTrunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(b.x + (b.leanX ?? 0) * 3.8, b.y + 5.7 * b.scale, b.z + (b.leanZ ?? 0) * 3.8);
      dummy.rotation.set(0, idx * 1.37, 0);
      dummy.updateMatrix();
      pinkCrowns.setMatrixAt(idx, dummy.matrix);

      tmpColor.setHex(pinkShades[idx % pinkShades.length]);
      pinkCrowns.setColorAt(idx, tmpColor);
    });
    pinkTrunks.instanceMatrix.needsUpdate = true;
    pinkCrowns.instanceMatrix.needsUpdate = true;
    if (pinkCrowns.instanceColor) pinkCrowns.instanceColor.needsUpdate = true;
    pinkTrunks.frustumCulled = false;
    pinkCrowns.frustumCulled = false;
    group.add(pinkTrunks, pinkCrowns);
  }

  // 8g. Terraced Himalayan Apple Orchards & Roadside Wooden Stalls (>= 1,050m ASL, driven by FBM noise)
  const appleTreeCoords: Array<{ x: number; y: number; z: number; scale: number }> = [];
  const appleFruitMatrices: THREE.Matrix4[] = [];
  const orchardStallCoords: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const appleSegmentIds = [
    'himalayan_expy_dharampur',
    'kumarhatti_nahan_joharji',
    'kasauli_old_mall',
    'nh5_narkanda',
  ];

  for (const segId of appleSegmentIds) {
    const seg = network.segments.get(segId);
    if (!seg) continue;
    const appleStep = isSoftwareGl ? 24 : 16;
    for (let s = 32; s < seg.worldLength - 32; s += appleStep) {
      const pt = network.sampleAtS(seg.id, s);
      if (pt.position.y < 105) continue; // Strictly >= 1,050m ASL
      const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);

      for (const side of [-1, 1]) {
        const pocketVal = fbmNoise2D(pt.position.x * 0.011 + side * 3.7, pt.position.z * 0.011);
        if (pocketVal < 0.02) continue;

        // 2x2 terraced orchard mini-grid beside hillside verge
        for (let row = 0; row < 2; row++) {
          const lat = seg.width * 0.5 + 8.5 + row * 6.4;
          const ax = pt.position.x + pt.right.x * side * lat;
          const az = pt.position.z + pt.right.z * side * lat;
          if (isNearAnyRoad(ax, az, 4.4)) continue;
          const ay = getSculptedHillY(ax, az) - 0.55;
          if (ay < 102) continue;
          const sc = 0.78 + ((row + Math.abs(Math.round(ax))) % 3) * 0.14;
          appleTreeCoords.push({ x: ax, y: ay, z: az, scale: sc });

          // Scatter 5 bright crimson apples per tree crown
          const fruitCount = isSoftwareGl ? 3 : 5;
          for (let f = 0; f < fruitCount; f++) {
            const ang = (f / fruitCount) * Math.PI * 2 + row * 0.9;
            const rad = (1.15 + (f % 2) * 0.35) * sc;
            dummy.position.set(
              ax + Math.cos(ang) * rad,
              ay + (3.1 + (f % 3) * 0.42) * sc,
              az + Math.sin(ang) * rad
            );
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(0.19 * sc);
            dummy.updateMatrix();
            appleFruitMatrices.push(dummy.matrix.clone());
          }
        }

        // Occasional wooden roadside Himalayan Apple & Cider Stall on fertile terraces
        if (side === 1 && s % (appleStep * 5) < appleStep && pocketVal > 0.14) {
          const sx = pt.position.x + pt.right.x * (seg.width * 0.5 + 5.2);
          const sz = pt.position.z + pt.right.z * (seg.width * 0.5 + 5.2);
          if (!isNearAnyRoad(sx, sz, 3.6)) {
            const sy = getSculptedHillY(sx, sz);
            if (sy >= 105) {
              orchardStallCoords.push({ x: sx, y: sy, z: sz, yaw });
            }
          }
        }
      }
    }
  }

  if (appleTreeCoords.length > 0) {
    const appleTrunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 2.5, 6);
    const appleCrownGeo = new THREE.DodecahedronGeometry(1.75, 1);
    const appleFruitGeo = new THREE.IcosahedronGeometry(1, 0);
    const appleTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x5b402c,
      roughness: 0.94,
    });
    const appleCrownMat = new THREE.MeshStandardMaterial({
      color: 0x3b7f36,
      roughness: 0.85,
    });
    const appleFruitMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      roughness: 0.36,
      emissive: 0x4c0519,
      emissiveIntensity: 0.28,
    });
    geometriesToDispose.push(appleTrunkGeo, appleCrownGeo, appleFruitGeo);
    materialsToDispose.push(appleTrunkMat, appleCrownMat, appleFruitMat);

    const aTrunkInst = new THREE.InstancedMesh(appleTrunkGeo, appleTrunkMat, appleTreeCoords.length);
    const aCrownInst = new THREE.InstancedMesh(appleCrownGeo, appleCrownMat, appleTreeCoords.length);
    const aCrownShades = [0x46913d, 0x387c32, 0x529b42];
    appleTreeCoords.forEach((a, idx) => {
      dummy.position.set(a.x, a.y + 1.2 * a.scale, a.z);
      dummy.rotation.set(0, idx * 0.8, 0);
      dummy.scale.setScalar(a.scale);
      dummy.updateMatrix();
      aTrunkInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(a.x, a.y + 3.25 * a.scale, a.z);
      dummy.scale.set(a.scale * 1.15, a.scale * 0.92, a.scale * 1.15);
      dummy.updateMatrix();
      aCrownInst.setMatrixAt(idx, dummy.matrix);
      tmpColor.setHex(aCrownShades[idx % aCrownShades.length]);
      aCrownInst.setColorAt(idx, tmpColor);
    });
    aTrunkInst.instanceMatrix.needsUpdate = true;
    aCrownInst.instanceMatrix.needsUpdate = true;
    if (aCrownInst.instanceColor) aCrownInst.instanceColor.needsUpdate = true;
    aTrunkInst.frustumCulled = false;
    aCrownInst.frustumCulled = false;
    group.add(aTrunkInst, aCrownInst);

    if (appleFruitMatrices.length > 0) {
      const aFruitInst = new THREE.InstancedMesh(appleFruitGeo, appleFruitMat, appleFruitMatrices.length);
      appleFruitMatrices.forEach((m, i) => aFruitInst.setMatrixAt(i, m));
      aFruitInst.instanceMatrix.needsUpdate = true;
      aFruitInst.frustumCulled = false;
      group.add(aFruitInst);
    }
  }

  if (orchardStallCoords.length > 0) {
    const stallBoxGeo = new THREE.BoxGeometry(3.2, 2.0, 2.2);
    const stallRoofGeo = new THREE.BoxGeometry(3.7, 0.25, 2.7);
    const stallWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c4a26, roughness: 0.9 });
    const stallAwningMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.72 });
    geometriesToDispose.push(stallBoxGeo, stallRoofGeo);
    materialsToDispose.push(stallWoodMat, stallAwningMat);

    const stallBaseInst = new THREE.InstancedMesh(stallBoxGeo, stallWoodMat, orchardStallCoords.length);
    const stallRoofInst = new THREE.InstancedMesh(stallRoofGeo, stallAwningMat, orchardStallCoords.length);
    orchardStallCoords.forEach((st, idx) => {
      dummy.position.set(st.x, st.y + 1.0, st.z);
      dummy.rotation.set(0, st.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      stallBaseInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(st.x, st.y + 2.22, st.z);
      dummy.rotation.set(0.12, st.yaw, 0);
      dummy.updateMatrix();
      stallRoofInst.setMatrixAt(idx, dummy.matrix);
    });
    stallBaseInst.instanceMatrix.needsUpdate = true;
    stallRoofInst.instanceMatrix.needsUpdate = true;
    stallBaseInst.frustumCulled = false;
    stallRoofInst.frustumCulled = false;
    group.add(stallBaseInst, stallRoofInst);
  }

  if (hillRockMatrices.length > 0) {
    const rockInst = new THREE.InstancedMesh(
      rockGeo,
      mats.stoneRetainingMat,
      hillRockMatrices.length
    );
    hillRockMatrices.forEach((m, i) => rockInst.setMatrixAt(i, m));
    rockInst.instanceMatrix.needsUpdate = true;
    rockInst.frustumCulled = false;
    group.add(rockInst);
  }

  if (medianBushMatrices.length > 0) {
    const bushInst = new THREE.InstancedMesh(
      shrubGeo,
      mats.shivalikShrubMat,
      medianBushMatrices.length
    );
    medianBushMatrices.forEach((m, i) => bushInst.setMatrixAt(i, m));
    bushInst.instanceMatrix.needsUpdate = true;
    bushInst.frustumCulled = false;
    group.add(bushInst);
  }
  if (medianBloomMatrices.length > 0) {
    const bloomInst = new THREE.InstancedMesh(
      bloomGeo,
      mats.bougainvilleaBloomMat,
      medianBloomMatrices.length
    );
    medianBloomMatrices.forEach((b, i) => {
      bloomInst.setMatrixAt(i, b.matrix);
      tmpColor.setHex(b.color);
      bloomInst.setColorAt(i, tmpColor);
    });
    bloomInst.instanceMatrix.needsUpdate = true;
    if (bloomInst.instanceColor) bloomInst.instanceColor.needsUpdate = true;
    bloomInst.frustumCulled = false;
    group.add(bloomInst);
  }
  if (hillShrubMatrices.length > 0) {
    const hShrubInst = new THREE.InstancedMesh(
      shrubGeo,
      mats.shivalikShrubMat,
      hillShrubMatrices.length
    );
    hillShrubMatrices.forEach((s, i) => {
      hShrubInst.setMatrixAt(i, s.matrix);
      tmpColor.setHex(s.color);
      hShrubInst.setColorAt(i, tmpColor);
    });
    hShrubInst.instanceMatrix.needsUpdate = true;
    if (hShrubInst.instanceColor) hShrubInst.instanceColor.needsUpdate = true;
    hShrubInst.frustumCulled = false;
    group.add(hShrubInst);
  }

  // Authentic Haryana & Punjab Agricultural Khets (sarson mustard, emerald wheat/paddy, sugarcane plots, earthen medh bunds, rajbaha canals & brick tubewells)
  const khetSegIds = [
    'nh9_to_kmp',
    'delhi_katra_trans_haryana',
    'trans_haryana_north',
    'nh152_saha_road',
    'nh152d_ambala',
    'gt_road_north',
  ];
  const khetPlotMatrices: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const khetSarsonMatrices: THREE.Matrix4[] = [];
  const khetCaneMatrices: THREE.Matrix4[] = [];
  const khetBundMatrices: THREE.Matrix4[] = [];
  const khetCanalMatrices: THREE.Matrix4[] = [];
  const khetTubewellMatrices: THREE.Matrix4[] = [];
  const bhattaChimneyMatrices: THREE.Matrix4[] = [];
  const bhattaBaseMatrices: THREE.Matrix4[] = [];
  const khetPalette = [0x4c9a32, 0x6ab03a, 0x8db642, 0xb8c43a, 0x7b6542];

  for (const segId of khetSegIds) {
    const seg = network.segments.get(segId);
    if (!seg) continue;
    for (let s = 38; s < seg.worldLength - 38; s += 78) {
      const pt = network.sampleAtS(seg.id, s);
      const yaw = Math.atan2(-pt.tangent.x, -pt.tangent.z);
      for (const side of [-1, 1]) {
        for (const tierOffset of [34, 96]) {
          const latCenter = seg.width * 0.5 + tierOffset;
          const kx = pt.position.x + pt.right.x * side * latCenter;
          const kz = pt.position.z + pt.right.z * side * latCenter;
          if (isNearAnyRoad(kx, kz, 22)) continue;

          const fieldW = 54;
          const fieldL = 72;
          const baseY = pt.position.y <= 4.5 ? pt.position.y - 0.32 : -0.24;

          // Cultivated field patch
          dummy.position.set(kx, baseY, kz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(fieldW, 0.25, fieldL);
          dummy.updateMatrix();
          const plotRoll = tRand();
          const plotColor =
            plotRoll < 0.34
              ? 0xeab308 // blooming golden yellow sarson mustard
              : plotRoll < 0.58
                ? 0x2f8527 // tall emerald sugarcane
                : khetPalette[Math.floor(tRand() * khetPalette.length)];
          khetPlotMatrices.push({ matrix: dummy.matrix.clone(), color: plotColor });

          // Earthen medh bund borders framing the rectangular khet
          for (const endSign of [-1, 1]) {
            dummy.position.set(
              kx + pt.tangent.x * endSign * (fieldL * 0.5),
              baseY + 0.28,
              kz + pt.tangent.z * endSign * (fieldL * 0.5)
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(fieldW + 1.4, 0.56, 1.35);
            dummy.updateMatrix();
            khetBundMatrices.push(dummy.matrix.clone());
          }
          dummy.position.set(
            kx - pt.right.x * side * (fieldW * 0.5),
            baseY + 0.28,
            kz - pt.right.z * side * (fieldW * 0.5)
          );
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1.35, 0.56, fieldL + 1.4);
          dummy.updateMatrix();
          khetBundMatrices.push(dummy.matrix.clone());

          // Crop texture strips (dense mustard/wheat/sugarcane rows rising clearly into expressway sightline)
          if (plotRoll < 0.34) {
            for (let r = -2; r <= 2; r++) {
              const rx = kx + pt.right.x * side * (r * 9.5);
              const rz = kz + pt.right.z * side * (r * 9.5);
              dummy.position.set(rx, baseY + 0.65, rz);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(7.8, 1.1, fieldL * 0.88);
              dummy.updateMatrix();
              khetSarsonMatrices.push(dummy.matrix.clone());
            }
          } else if (plotRoll < 0.58) {
            for (let r = -2; r <= 2; r++) {
              const rx = kx + pt.right.x * side * (r * 9.5);
              const rz = kz + pt.right.z * side * (r * 9.5);
              dummy.position.set(rx, baseY + 1.25, rz);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(7.4, 2.3, fieldL * 0.88);
              dummy.updateMatrix();
              khetCaneMatrices.push(dummy.matrix.clone());
            }
          }

          // Brick tubewell pumphouse or rajbaha irrigation canal
          if (tierOffset === 34 && s % 234 < 80 && side === 1) {
            dummy.position.set(
              kx - pt.right.x * 22,
              baseY + 1.55,
              kz - pt.right.z * 22
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(3.4, 2.9, 3.4);
            dummy.updateMatrix();
            khetTubewellMatrices.push(dummy.matrix.clone());

            dummy.position.set(
              kx + pt.right.x * 24,
              baseY + 0.16,
              kz + pt.right.z * 24
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(2.4, 0.24, fieldL + 10);
            dummy.updateMatrix();
            khetCanalMatrices.push(dummy.matrix.clone());
          }

          // Haryana rural Brick Kilns (Bhattas): tapered terracotta chimneys + oval kiln rings
          if (tierOffset === 96 && s % 390 < 85 && side === -1) {
            const bkx = kx - pt.right.x * 26;
            const bkz = kz - pt.right.z * 26;
            if (!isNearAnyRoad(bkx, bkz, 34)) {
              dummy.position.set(bkx, baseY + 11.0, bkz);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              bhattaChimneyMatrices.push(dummy.matrix.clone());

              dummy.position.set(bkx, baseY + 1.6, bkz);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              bhattaBaseMatrices.push(dummy.matrix.clone());
            }
          }
        }
      }
    }
  }

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  geometriesToDispose.push(unitBoxGeo);
  if (khetPlotMatrices.length > 0) {
    const plotMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.0 });
    materialsToDispose.push(plotMat);
    const plotInst = new THREE.InstancedMesh(unitBoxGeo, plotMat, khetPlotMatrices.length);
    khetPlotMatrices.forEach((p, i) => {
      plotInst.setMatrixAt(i, p.matrix);
      tmpColor.setHex(p.color);
      plotInst.setColorAt(i, tmpColor);
    });
    plotInst.instanceMatrix.needsUpdate = true;
    if (plotInst.instanceColor) plotInst.instanceColor.needsUpdate = true;
    plotInst.frustumCulled = false;
    group.add(plotInst);
  }
  if (khetSarsonMatrices.length > 0) {
    const sarsonMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.85, metalness: 0.0 });
    materialsToDispose.push(sarsonMat);
    const sarsonInst = new THREE.InstancedMesh(unitBoxGeo, sarsonMat, khetSarsonMatrices.length);
    khetSarsonMatrices.forEach((m, i) => sarsonInst.setMatrixAt(i, m));
    sarsonInst.instanceMatrix.needsUpdate = true;
    sarsonInst.frustumCulled = false;
    group.add(sarsonInst);
  }
  if (khetCaneMatrices.length > 0) {
    const caneMat = new THREE.MeshStandardMaterial({ color: 0x3f8f2d, roughness: 0.78, metalness: 0.0 });
    materialsToDispose.push(caneMat);
    const caneInst = new THREE.InstancedMesh(unitBoxGeo, caneMat, khetCaneMatrices.length);
    khetCaneMatrices.forEach((m, i) => caneInst.setMatrixAt(i, m));
    caneInst.instanceMatrix.needsUpdate = true;
    caneInst.frustumCulled = false;
    group.add(caneInst);
  }
  if (khetBundMatrices.length > 0) {
    const bundMat = new THREE.MeshStandardMaterial({ color: 0x7c6040, roughness: 0.96, metalness: 0.0 });
    materialsToDispose.push(bundMat);
    const bundInst = new THREE.InstancedMesh(unitBoxGeo, bundMat, khetBundMatrices.length);
    khetBundMatrices.forEach((m, i) => bundInst.setMatrixAt(i, m));
    bundInst.instanceMatrix.needsUpdate = true;
    bundInst.frustumCulled = false;
    group.add(bundInst);
  }
  if (khetCanalMatrices.length > 0) {
    const canalMat = new THREE.MeshStandardMaterial({ color: 0x2a7ab0, roughness: 0.25, metalness: 0.1 });
    materialsToDispose.push(canalMat);
    const canalInst = new THREE.InstancedMesh(unitBoxGeo, canalMat, khetCanalMatrices.length);
    khetCanalMatrices.forEach((m, i) => canalInst.setMatrixAt(i, m));
    canalInst.instanceMatrix.needsUpdate = true;
    canalInst.frustumCulled = false;
    group.add(canalInst);
  }
  if (khetTubewellMatrices.length > 0) {
    const hutMat = new THREE.MeshStandardMaterial({ color: 0xb95c44, roughness: 0.88, metalness: 0.0 });
    materialsToDispose.push(hutMat);
    const hutInst = new THREE.InstancedMesh(unitBoxGeo, hutMat, khetTubewellMatrices.length);
    khetTubewellMatrices.forEach((m, i) => hutInst.setMatrixAt(i, m));
    hutInst.instanceMatrix.needsUpdate = true;
    hutInst.frustumCulled = false;
    group.add(hutInst);
  }

  if (bhattaChimneyMatrices.length > 0) {
    const kilnChimneyGeo = new THREE.CylinderGeometry(1.05, 2.35, 22, 12);
    const kilnBaseGeo = new THREE.CylinderGeometry(7.2, 8.8, 3.2, 16);
    geometriesToDispose.push(kilnChimneyGeo, kilnBaseGeo);
    const kilnMat = new THREE.MeshStandardMaterial({
      color: 0xa1422c,
      roughness: 0.9,
      metalness: 0.04,
    });
    materialsToDispose.push(kilnMat);
    const chimInst = new THREE.InstancedMesh(kilnChimneyGeo, kilnMat, bhattaChimneyMatrices.length);
    bhattaChimneyMatrices.forEach((m, i) => chimInst.setMatrixAt(i, m));
    chimInst.instanceMatrix.needsUpdate = true;
    chimInst.frustumCulled = false;

    const baseInst = new THREE.InstancedMesh(kilnBaseGeo, kilnMat, bhattaBaseMatrices.length);
    bhattaBaseMatrices.forEach((m, i) => baseInst.setMatrixAt(i, m));
    baseInst.instanceMatrix.needsUpdate = true;
    baseInst.frustumCulled = false;
    group.add(chimInst, baseInst);
  }

  scene.add(group);

  let animTime = 0;
  let horizonEnabled = true;

  return {
    group,
    applyWeather: (
      weather,
      timeOfDay,
      altitudeFactor,
      hillVisibility = 'auto',
      liveWeather = null,
      microClimate = null,
      routeProgress01 = 0,
      elevationM
    ) => {
      farMountainGroup.visible =
        hillVisibility === 'far'
          ? true
          : hillVisibility === 'near'
            ? altitudeFactor > 0.35
            : true;
      const timeHours =
        typeof timeOfDay === 'number' ? timeOfDay : presetModeToTimeHours(timeOfDay);
      const cont = evaluateContinuousTimeLighting(timeHours, weather, altitudeFactor);
      pooledLightTargetIntensity = Math.min(
        42,
        Math.max(
          weather === 'monsoon' || (weather === 'auto' && microClimate?.isRaining) ? 8 : 0,
          (cont.lampBoost - 0.55) * 18
        )
      );
      if (pooledLightTargetIntensity === 0) {
        for (const pl of pooledWhiteLights) pl.intensity = 0;
      }

      latestLighting = applyWeatherVisuals(
        weather,
        timeOfDay,
        mats,
        scene,
        sky,
        hemi,
        dirLight,
        rainStreaks,
        altitudeFactor,
        hillVisibility,
        liveWeather,
        skyDomeMesh,
        microClimate,
        routeProgress01,
        elevationM
      );

      const himachal = evaluateHimalayanConditions({
        hours: timeHours,
        rainIntensity:
          microClimate?.rainIntensity ??
          (weather === 'monsoon' ? 0.62 : weather === 'winter' ? 0.12 : 0),
        mistBandStrength:
          microClimate?.mistBandStrength ??
          (weather === 'winter' ? 0.72 : weather === 'monsoon' ? 0.5 : 0.12),
      });
      himachalGlow = himachal.nightGlow;
      for (const handle of himachalLandmarks) {
        applyHimachalLandmarkGlow(handle, himachalGlow);
      }

      const { mountainWeather, heightFog } = latestLighting.atmosphere;
      hemi.intensity = Math.min(hemi.intensity, 0.95);
      if (isCustomPan && panPlan) {
        const tintSample = interpolatePanRouteAtU(
          panPlan.start,
          panPlan.end,
          THREE.MathUtils.clamp(routeProgress01, 0, 1)
        );
        const tint = new THREE.Color(tintSample.fogColorHex);
        const daylight = THREE.MathUtils.clamp(
          (latestLighting.atmosphere.solar.elevDeg + 6) / 30,
          0.1,
          1
        );
        const tintStrength = 0.22 * daylight;
        if (scene.fog) scene.fog.color.lerp(tint, tintStrength);
        if (scene.fog instanceof THREE.FogExp2) {
          const elevNorm = THREE.MathUtils.clamp((tintSample.elevationM - 200) / 2200, 0, 1);
          scene.fog.density =
            THREE.MathUtils.lerp(0.00062, 0.00034, elevNorm) *
            (1 + mountainWeather.fogParticleStrength * 0.8);
        }
        if (scene.background instanceof THREE.Color) {
          scene.background.lerp(tint, tintStrength * 0.8);
        }
        mats.heightFogUniforms.uHeightFogColor.value.lerp(tint, tintStrength * 0.85);
        mats.skyDomeUniforms.uHorizonColor.value.lerp(tint, tintStrength * 0.65);
      }
      const fogP = mountainWeather.fogParticleStrength;
      const rainP = mountainWeather.torrentialRainStrength;

      mistPoints.visible = fogP > 0.22;
      mistMat.opacity = THREE.MathUtils.clamp(0.10 + fogP * 0.34, 0, 0.44);
      mistMat.color.setHex(heightFog.heightFogHex);

      fogBanksPoints.visible = fogP > 0.34;
      bankMat.opacity = THREE.MathUtils.clamp((fogP - 0.25) * 0.34, 0, 0.26);
      bankMat.color.setHex(heightFog.heightFogHex);

      rainSplashPoints.visible = rainP > 0.35;
      splashMat.opacity = THREE.MathUtils.clamp((rainP - 0.2) * 0.36, 0, 0.32);

      const activeRainCount = Math.round(
        rainDropSeeds.length * THREE.MathUtils.clamp(0.28 + rainP * 0.72, 0, 1)
      );
      rainGeo.setDrawRange(0, activeRainCount * 2);
      rainMat.opacity = THREE.MathUtils.clamp(0.20 + rainP * 0.32, 0, 0.52);

      heatShimmerMesh.visible =
        weather === 'auto' && Boolean(microClimate && microClimate.heatShimmerStrength > 0.12);
      heatShimmerUniforms.uStrength.value =
        weather === 'auto' && microClimate ? microClimate.heatShimmerStrength : 0;

      const ridgeAtmos = computeDistantRidgeAtmosphere(
        microClimate ?? {
          mistBandStrength: fogP,
          isRaining: rainP > 0.1,
        },
        timeHours
      );
      frontRidgeMat.color.set(ridgeAtmos.nearRidgeHex);
      midBrownRidgeMat.color.set(ridgeAtmos.midRidgeHex);
      oliveCrestRidgeMat.color.set(ridgeAtmos.midRidgeHex);
      farRidgeMat.color.set(ridgeAtmos.farRidgeHex);

      return latestLighting;
    },
    setShivalikReliefScale: (reliefScale) => {
      farMountainGroup.scale.y = THREE.MathUtils.clamp(reliefScale, 0.85, 1.35);
    },
    updateDynamic: (
      dt,
      playerPos,
      weather,
      microClimate = null,
      playerSpeedKmh = 0,
      playerYaw = 0
    ) => {
      animTime += dt;
      sky.position.copy(playerPos);
      skyDomeMesh.position.copy(playerPos);
      dirLight.position.set(playerPos.x + 220, playerPos.y + 320, playerPos.z + 140);
      dirLight.target.position.copy(playerPos);
      dirLight.target.updateMatrixWorld();
      mats.skyDomeUniforms.uTime.value = animTime;
      mats.dappleUniforms.uDappleTime.value = animTime;
      mats.heightFogUniforms.uHeightFogBaseY.value = playerPos.y - 6;

      // Distant valley lights fade in as you climb above the Panchkula/Chandigarh basin
      const climbFade = THREE.MathUtils.clamp((playerPos.y - 46) / 68, 0, 1);
      const duskLightFactor = THREE.MathUtils.clamp(
        1.15 - (latestLighting.atmosphere.solar.elevDeg + 2) / 28,
        0.22,
        1
      );
      valleyLightsPoints.visible = climbFade > 0.05;
      if (valleyLightsPoints.visible) {
        valleyLightsMat.opacity = climbFade * duskLightFactor * 0.85;
      }

      // Show vivid terracotta-brown distant Kasauli / Shivalik horizon when driving North from Ambala (-10400) through Zirakpur & Chandigarh (-18600)
      if (!isCustomPan && farMountainGroup.visible && playerPos.z <= -10400 && playerPos.z > -18800) {
        ambalaZirakpurShivalikVista.visible = true;
        const approachProgress = THREE.MathUtils.clamp((-playerPos.z - 10400) / 8200, 0, 1);
        const horizonDist = 2250 - approachProgress * 550;
        ambalaZirakpurShivalikVista.position.set(
          playerPos.x * 0.5 + 140,
          playerPos.y * 0.25 + 6,
          playerPos.z - horizonDist
        );
        const verticalGrow = 0.62 + approachProgress * 0.72;
        ambalaZirakpurShivalikVista.scale.set(1.0, verticalGrow, 1.0);
      } else {
        ambalaZirakpurShivalikVista.visible = false;
      }
      // Distant jagged Himalayan backdrop: always around the player on pan
      // routes, and on the canonical route it grows monotonically with altitude
      // instead of popping into view at full size.
      if (!isCustomPan) {
        // Keep the layered Himalayan backdrop ~8 km ahead instead of letting the
        // road run straight through it once the player passes Kumarhatti/Narkanda.
        himalayaBackdrop.position.z = Math.min(0, playerPos.z + 14150);
      }
      const altFade = THREE.MathUtils.clamp((playerPos.y - 18) / 150, 0, 1);
      const showHorizon = horizonEnabled && (isCustomPan || altFade > 0.02);
      panHorizonGroup.visible = showHorizon;
      if (showHorizon) {
        const grow = isCustomPan ? 1 : 0.32 + 0.68 * altFade;
        panHorizonGroup.scale.set(1, grow, 1);
        panHorizonMat.opacity = isCustomPan ? 1 : 0.12 + 0.88 * altFade;
        panHorizonGroup.position.set(playerPos.x, playerPos.y * 0.45 - 6, playerPos.z);
      }      if (pooledLightTargetIntensity > 0 && whiteLampPositions.length > 0) {
        let idx0 = -1;
        let idx1 = -1;
        let idx2 = -1;
        let d0 = Infinity;
        let d1 = Infinity;
        let d2 = Infinity;
        for (let i = 0; i < whiteLampPositions.length; i++) {
          const lp = whiteLampPositions[i];
          const d2v =
            (lp.x - playerPos.x) * (lp.x - playerPos.x) +
            (lp.z - playerPos.z) * (lp.z - playerPos.z);
          if (d2v < d0) {
            d2 = d1; idx2 = idx1;
            d1 = d0; idx1 = idx0;
            d0 = d2v; idx0 = i;
          } else if (d2v < d1) {
            d2 = d1; idx2 = idx1;
            d1 = d2v; idx1 = i;
          } else if (d2v < d2) {
            d2 = d2v; idx2 = i;
          }
        }
        const nearest = [idx0, idx1, idx2];
        for (let k = 0; k < 3; k++) {
          const li = nearest[k];
          if (li >= 0) {
            pooledWhiteLights[k].position.copy(whiteLampPositions[li]);
            pooledWhiteLights[k].intensity = pooledLightTargetIntensity;
          } else {
            pooledWhiteLights[k].intensity = 0;
          }
        }
      }
      if (openHandHead) {
        openHandHead.rotation.y = Math.sin(animTime * 0.35) * 0.65;
      }
      if (timberGondolas.length >= 2) {
        timberGondolas[0].position.x = Math.sin(animTime * 0.45) * 18;
        timberGondolas[1].position.x = -Math.sin(animTime * 0.45) * 18;
      }
      for (const handle of himachalLandmarks) {
        handle.animatedCabins.forEach((cabin, i) => {
          const baseX = (cabin.userData.baseX as number | undefined) ?? 0;
          cabin.position.x = baseX + Math.sin(animTime * 0.42 + i * 2.1) * 6;
          cabin.position.y += Math.sin(animTime * 1.7 + i) * 0.002;
        });
      }
      if (heritageTrainRig) {
        const travelHalf = Math.max(40, heritageTrainRig.spanMeters * 0.5 - 32);
        heritageTrainRig.trainMesh.position.z = Math.sin(animTime * 0.24) * travelHalf;
      }

      const windGust = Math.sin(animTime * 0.85) * 0.06;
      const windX = latestLighting.atmosphere.mountainWeather.windSlantX + windGust;
      const windZ = latestLighting.atmosphere.mountainWeather.windSlantZ;

      if (rainStreaks.visible) {
        const attr = rainGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < rainDropSeeds.length; i++) {
          const drop = rainDropSeeds[i];
          drop.oy -= dt * drop.speed;
          drop.ox -= dt * windX * 14;
          drop.oz -= dt * windZ * 14;
          if (drop.oy < -2) drop.oy += 34;
          if (drop.ox < -43) drop.ox += 86;
          if (drop.ox > 43) drop.ox -= 86;
          if (drop.oz < -45) drop.oz += 90;
          if (drop.oz > 45) drop.oz -= 90;

          const wx = playerPos.x + drop.ox;
          const wy = playerPos.y + drop.oy;
          const wz = playerPos.z + drop.oz;
          const vIdx = i * 2;
          attr.setXYZ(vIdx, wx, wy, wz);
          attr.setXYZ(vIdx + 1, wx + windX * drop.len, wy + drop.len, wz + windZ * drop.len);
        }
        attr.needsUpdate = true;
      }
      if (rainSplashPoints.visible) {
        const attr = splashGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < splashSeeds.length; i++) {
          const sp = splashSeeds[i];
          sp.ox += dt * sp.driftX;
          sp.oz += dt * sp.driftZ;
          if (sp.ox < -32) sp.ox += 64;
          if (sp.ox > 32) sp.ox -= 64;
          if (sp.oz < -36) sp.oz += 72;
          if (sp.oz > 36) sp.oz -= 72;
          attr.setXYZ(i, playerPos.x + sp.ox, playerPos.y + sp.oy, playerPos.z + sp.oz);
        }
        attr.needsUpdate = true;
      }
      if (mistPoints.visible) {
        const attr = mistGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < mistSeeds.length; i++) {
          const m = mistSeeds[i];
          m.ox += dt * m.driftX;
          m.oz += dt * m.driftZ;
          if (m.ox < -68) m.ox += 136;
          if (m.ox > 68) m.ox -= 136;
          if (m.oz < -75) m.oz += 150;
          if (m.oz > 75) m.oz -= 150;
          attr.setXYZ(i, playerPos.x + m.ox, playerPos.y + m.oy, playerPos.z + m.oz);
        }
        attr.needsUpdate = true;
      }
      if (fogBanksPoints.visible) {
        const attr = bankGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < bankSeeds.length; i++) {
          const b = bankSeeds[i];
          b.ox += dt * b.driftX;
          b.oz += dt * b.driftZ;
          if (b.ox < -105) b.ox += 210;
          if (b.ox > 105) b.ox -= 210;
          if (b.oz < -115) b.oz += 230;
          if (b.oz > 115) b.oz -= 230;
          attr.setXYZ(i, playerPos.x + b.ox, playerPos.y + b.oy, playerPos.z + b.oz);
        }
        attr.needsUpdate = true;
      }

      // Rear wheel tire spray particles on wet asphalt at driving speed
      const wetness =
        weather === 'monsoon'
          ? 0.85
          : weather === 'auto' && microClimate
            ? microClimate.asphaltWetness
            : 0;
      const showSpray = wetness > 0.3 && playerSpeedKmh > 22;
      tireSprayPoints.visible = showSpray;
      if (showSpray) {
        sprayMat.opacity = Math.min(0.45, wetness * 0.42 * Math.min(1, playerSpeedKmh / 75));
        const sinY = Math.sin(playerYaw);
        const cosY = Math.cos(playerYaw);
        const attr = sprayGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < spraySeeds.length; i++) {
          const s = spraySeeds[i];
          s.life += dt * (1.8 + playerSpeedKmh * 0.015);
          if (s.life > 1) s.life -= 1;
          const lx = s.ox + s.vx * s.life;
          const ly = 0.15 + s.vy * s.life * (1 - 0.35 * s.life);
          const lz = 1.65 + s.vz * s.life;
          const wx = playerPos.x + lx * cosY + lz * sinY;
          const wz = playerPos.z - lx * sinY + lz * cosY;
          attr.setXYZ(i, wx, playerPos.y + ly, wz);
        }
        attr.needsUpdate = true;
      }

      // Asphalt heat shimmer ahead of car on hot Haryana plains
      if (heatShimmerMesh.visible) {
        heatShimmerUniforms.uTime.value = animTime;
        const sinY = Math.sin(playerYaw);
        const cosY = Math.cos(playerYaw);
        heatShimmerMesh.position.set(
          playerPos.x - sinY * 68,
          playerPos.y + 0.68,
          playerPos.z - cosY * 68
        );
        heatShimmerMesh.rotation.set(0, playerYaw, 0);
      }
    },
    setSceneryVisible: (visible: boolean) => {
      horizonEnabled = visible;
      for (const child of group.children) {
        if (!atmosphereObjects.has(child)) {
          child.visible = visible;
        }
      }
    },
    dispose: () => {
      scene.remove(group);
      mistTex.dispose();
      for (const g of geometriesToDispose) g.dispose();
      for (const m of materialsToDispose) m.dispose();
    },
  };
}
