import * as THREE from 'three';
import {
  evaluateContinuousTimeLighting,
  normalizeTimeHours,
  presetModeToTimeHours,
} from '../sim/timeOfDay';
import type {
  HillVisibilityMode,
  LiveWeatherOverride,
  TimeOfDayMode,
  WeatherMode,
} from '../sim/vehiclePhysics';
import type { GeofencedMicroClimate, LiveShivalikWeather } from './weatherState';

export interface SolarTrajectory {
  timeHours: number;
  elevDeg: number;
  azimDeg: number;
  direction: { x: number; y: number; z: number };
  solarWarmth: number; // 0 (high noon) .. 1 (horizon / sunset / sunrise)
  solarColorHex: number;
  isDaylight: boolean;
  isTwilight: boolean;
}

export interface HeightFogProfile {
  fogHex: number;
  heightFogHex: number;
  distanceFogDensity: number;
  heightFogDensity: number;
  heightFogFalloffM: number;
  horizonMistStrength: number; // 0..1 blend on sky dome near horizon
  visibilityMeters: number;
}

export interface MountainAscentWeather {
  altitudeFactor: number; // 0 (225m plains) .. 1 (1560m Kasauli)
  fogParticleStrength: number; // 0..1 billowing fog/mist wisps & banks
  torrentialRainStrength: number; // 0..1 heavy sloped rain + road splash
  asphaltWetness: number; // 0..1 specular wet road sheen
  windSlantX: number;
  windSlantZ: number;
  overcastFactor: number; // 0..1 cloud attenuation of direct sun disc
}

export interface SkyShaderColors {
  zenithHex: number;
  midSkyHex: number;
  horizonHex: number;
  cloudLitHex: number;
  cloudShadowHex: number;
  sunGlowHex: number;
  cloudCoverage: number; // 0..1
  starVisibility: number; // 0..1
  sunGlowStrength: number; // 0..1
  skyDomeOpacity: number; // 0..1
}

export interface AtmosphereSolveInput {
  weather: WeatherMode;
  timeOfDayOrHours: TimeOfDayMode | number;
  elevationM: number;
  routeProgress01?: number; // 0 (Gurugram) .. 1 (Kasauli)
  hillVisibility?: HillVisibilityMode;
  liveWeather?: LiveWeatherOverride | null;
  microClimate?: GeofencedMicroClimate | null;
}

export interface AtmosphereSolution {
  solar: SolarTrajectory;
  heightFog: HeightFogProfile;
  mountainWeather: MountainAscentWeather;
  sky: SkyShaderColors;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  dirColorHex: number;
  dirIntensity: number;
  envIntensity: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  lampBoost: number;
  coneOpacity: number;
  signGlow: number;
  exposure: number;
  headlightsOn: boolean;
  presetMode: TimeOfDayMode;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpHex(hexA: number, hexB: number, t: number): number {
  _cA.setHex(hexA);
  _cB.setHex(hexB);
  return _cA.lerp(_cB, clamp(t, 0, 1)).getHex();
}

function parseHexString(hexStr: string, fallback: number): number {
  if (!hexStr.startsWith('#')) return fallback;
  const parsed = Number.parseInt(hexStr.slice(1), 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Computes physically coherent sun direction, elevation, azimuth, and color temperature
 * from fractional time of day [0..24) and route progress [0..1] (28.4°N -> 30.9°N).
 */
export function computeSolarTrajectory(
  timeHoursInput: number,
  routeProgress01 = 0,
  overrideElevDeg?: number
): SolarTrajectory {
  const timeHours = normalizeTimeHours(timeHoursInput);
  const progress = clamp(routeProgress01, 0, 1);
  const cont = evaluateContinuousTimeLighting(timeHours, 'summer', progress * 0.5);

  // As the route climbs north from Gurugram into the Shivaliks, sun azimuth shifts slightly
  const azimDeg = cont.azimDeg + (progress - 0.5) * 8.5;
  const elevDeg = overrideElevDeg !== undefined ? overrideElevDeg : cont.elevDeg;

  const phi = THREE.MathUtils.degToRad(90 - Math.max(-18, elevDeg));
  const theta = THREE.MathUtils.degToRad(azimDeg);
  const sinPhi = Math.sin(phi);
  const dir = {
    x: sinPhi * Math.sin(theta),
    y: Math.cos(phi),
    z: sinPhi * Math.cos(theta),
  };
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  dir.x /= len;
  dir.y /= len;
  dir.z /= len;

  const solarWarmth = clamp(1 - Math.abs(elevDeg - 3) / 22, 0, 1);
  const solarColorHex =
    elevDeg < -2
      ? 0x6b93d6
      : elevDeg < 6
        ? lerpHex(0xff7b3b, 0xffb36b, clamp((elevDeg + 2) / 8, 0, 1))
        : lerpHex(0xffb36b, 0xfff5e0, clamp((elevDeg - 6) / 28, 0, 1));

  return {
    timeHours,
    elevDeg,
    azimDeg,
    direction: dir,
    solarWarmth,
    solarColorHex,
    isDaylight: elevDeg >= 3.5,
    isTwilight: elevDeg > -6 && elevDeg < 8.5,
  };
}

/**
 * Adapts ACES Filmic exposure dynamically across harsh noon plains, golden hour,
 * dark monsoon storms, dense Kasauli white-out fog, and illuminated night highways.
 */
export function computeExposureAdaptation(params: {
  elevDeg: number;
  baseExposure: number;
  overcastFactor: number;
  rainStrength: number;
  mistStrength: number;
  visibilityMeters: number;
}): number {
  const { elevDeg, baseExposure, overcastFactor, rainStrength, mistStrength, visibilityMeters } =
    params;

  let exposure = baseExposure;

  // Bright midday sun slightly compresses exposure so white clouds and IRC signboards don't clip
  if (elevDeg > 22 && overcastFactor < 0.45) {
    exposure -= lerp(0, 0.05, clamp((elevDeg - 22) / 26, 0, 1));
  }

  // Storm overcast darkens ambient light -> lift midtones subtly
  if (rainStrength > 0.1 || overcastFactor > 0.55) {
    exposure += 0.06 * Math.max(rainStrength, (overcastFactor - 0.5) * 1.4);
  }

  // Dense bright daytime white-out fog (40–150m in winter/Kasauli mist) -> prevent blown-out haze
  if (elevDeg > 6 && visibilityMeters <= 300 && rainStrength < 0.25) {
    const denseWhiteout = clamp((300 - visibilityMeters) / 260, 0, 1) * mistStrength;
    exposure -= 0.075 * denseWhiteout;
  }

  // Twilight & night highways benefit from slight exposure lift to read road & retroreflective signs
  if (elevDeg < 2) {
    exposure += lerp(0.04, 0.14, clamp((2 - elevDeg) / 14, 0, 1));
  }

  return Number(clamp(exposure, 0.86, 1.22).toFixed(3));
}

/**
 * Computes physical mountain ascent weather intensities (fog wisps/banks, torrential rain,
 * wind slant, and wet asphalt sheen) driven by altitude, WeatherMode, and micro-climate.
 */
export function computeMountainAscentWeather(params: {
  elevationM: number;
  weather: WeatherMode;
  microClimate?: GeofencedMicroClimate | null;
  liveWeather?: LiveWeatherOverride | null;
}): MountainAscentWeather {
  const elev = Math.max(180, params.elevationM);
  const altitudeFactor = clamp((elev - 225) / 1335, 0, 1);
  const hillAscentFactor = clamp((elev - 750) / 750, 0, 1);
  const { weather, microClimate, liveWeather } = params;

  let fogParticleStrength = 0.05 + altitudeFactor * 0.14;
  let torrentialRainStrength = 0;
  let asphaltWetness = 0;
  let overcastFactor = 0.18;

  if (weather === 'monsoon') {
    // Torrential rainfall intensifies noticeably on the Shivalik/Kasauli mountain climb
    torrentialRainStrength = lerp(0.72, 1.0, hillAscentFactor * 0.85 + altitudeFactor * 0.15);
    fogParticleStrength = lerp(0.45, 0.94, hillAscentFactor);
    asphaltWetness = lerp(0.78, 0.96, altitudeFactor);
    overcastFactor = lerp(0.78, 0.96, hillAscentFactor);
  } else if (weather === 'winter') {
    fogParticleStrength = lerp(0.38, 1.0, Math.max(hillAscentFactor, altitudeFactor * 0.65));
    torrentialRainStrength = 0;
    asphaltWetness = lerp(0.16, 0.56, hillAscentFactor);
    overcastFactor = lerp(0.42, 0.78, hillAscentFactor);
  } else if (weather === 'golden') {
    fogParticleStrength = lerp(0.08, 0.36, hillAscentFactor);
    torrentialRainStrength = 0;
    asphaltWetness = 0;
    overcastFactor = 0.28;
  } else if (weather === 'live' && liveWeather) {
    torrentialRainStrength = liveWeather.isRaining
      ? clamp(liveWeather.rainIntensity * (0.85 + hillAscentFactor * 0.35), 0.25, 1.0)
      : 0;
    fogParticleStrength = clamp(
      liveWeather.mistBandStrength * (0.65 + hillAscentFactor * 0.45),
      0,
      1
    );
    asphaltWetness = liveWeather.asphaltWetness;
    overcastFactor = liveWeather.cloudOpacity;
  } else if (weather === 'auto' && microClimate) {
    torrentialRainStrength = microClimate.isRaining
      ? clamp(microClimate.rainIntensity * (0.8 + hillAscentFactor * 0.45), 0.25, 1.0)
      : 0;
    fogParticleStrength = clamp(
      microClimate.mistBandStrength * (0.68 + hillAscentFactor * 0.42) +
        (microClimate.biomeZone === 'kasauli_hills' ? 0.18 : 0),
      0.04,
      1
    );
    asphaltWetness = microClimate.asphaltWetness;
    overcastFactor = microClimate.cloudOpacity;
  } else if (weather === 'auto') {
    // Fallback when microClimate is omitted (e.g., pure unit/static calls)
    fogParticleStrength = lerp(0.08, 0.92, hillAscentFactor);
    asphaltWetness = lerp(0, 0.42, hillAscentFactor);
    overcastFactor = lerp(0.2, 0.65, hillAscentFactor);
  }

  // Mountain winds tilt rain sheets sideways across valley ridges
  const windScale = 0.14 + torrentialRainStrength * 0.24 + hillAscentFactor * 0.16;
  return {
    altitudeFactor,
    fogParticleStrength: Number(fogParticleStrength.toFixed(3)),
    torrentialRainStrength: Number(torrentialRainStrength.toFixed(3)),
    asphaltWetness: Number(clamp(asphaltWetness, 0, 1).toFixed(3)),
    windSlantX: Number(windScale.toFixed(3)),
    windSlantZ: Number((windScale * 0.65).toFixed(3)),
    overcastFactor: Number(clamp(overcastFactor, 0.08, 0.98).toFixed(3)),
  };
}

/**
 * Computes combined distance exponential fog + vertical height fog profile.
 * Smoothly contracts mountain visibility from 500m down to 40m on steep climbs
 * while keeping Haryana plains crisp with warm golden horizon haze.
 */
export function computeHeightFogProfile(params: {
  elevationM: number;
  weather: WeatherMode;
  elevDeg: number;
  baseFogHex: number;
  baseFogDensity: number;
  mountainWeather: MountainAscentWeather;
  hillVisibility?: HillVisibilityMode;
  microClimate?: GeofencedMicroClimate | null;
  liveWeather?: LiveWeatherOverride | null;
}): HeightFogProfile {
  const {
    elevationM,
    weather,
    elevDeg,
    baseFogHex,
    baseFogDensity,
    mountainWeather,
    hillVisibility = 'auto',
    microClimate,
    liveWeather,
  } = params;

  const isNight = elevDeg < -2;
  const isDusk = elevDeg >= -2 && elevDeg < 6.5;
  const hillAscentFactor = clamp((elevationM - 750) / 750, 0, 1);

  let fogHex = baseFogHex;
  let heightFogHex = baseFogHex;
  let distanceFogDensity = baseFogDensity;
  let visibilityMeters = 3200;

  if (weather === 'auto' && microClimate) {
    visibilityMeters = microClimate.visibilityMeters;
    if (microClimate.biomeZone === 'kasauli_hills') {
      fogHex = isNight ? 0x0d1524 : isDusk ? 0x2e3b4e : 0xd3dfe9;
      heightFogHex = isNight ? 0x111c30 : isDusk ? 0x45536b : 0xe1ebf4;
      distanceFogDensity = Math.max(distanceFogDensity, microClimate.fogDensityBoost);
    } else if (microClimate.biomeZone === 'chandigarh_foothills') {
      fogHex = isNight ? 0x0b1222 : isDusk ? 0x2e3c52 : microClimate.isRaining ? 0x8a9cac : 0xbdd1e2;
      heightFogHex = isNight ? 0x0f182c : isDusk ? 0x3b4b63 : 0xa5b7c7;
      distanceFogDensity = Math.max(distanceFogDensity, microClimate.fogDensityBoost);
    } else {
      // Haryana plains: warm dust-gold horizon haze
      if (!isNight && !isDusk) {
        fogHex = lerpHex(fogHex, 0xe8cc9e, 0.24);
        heightFogHex = lerpHex(fogHex, 0xf2dab2, 0.35);
      }
      distanceFogDensity = clamp(distanceFogDensity, 0.00022, 0.00046);
    }
  } else if (weather === 'live' && liveWeather) {
    distanceFogDensity += liveWeather.fogDensityBoost;
    visibilityMeters = liveWeather.isRaining
      ? 950
      : liveWeather.mistBandStrength > 0.5
        ? 450
        : 2800;
    if (liveWeather.mistBandStrength > 0.35 && !isNight && !isDusk) {
      fogHex = liveWeather.isRaining ? 0x7c8e9e : 0xc3d3e2;
      heightFogHex = liveWeather.isRaining ? 0x8ea0b0 : 0xd9e6f0;
    }
  } else if (weather === 'monsoon') {
    fogHex = isNight ? 0x080f1f : isDusk ? 0x2c3850 : 0x77899b;
    heightFogHex = isNight ? 0x0e182e : isDusk ? 0x3c4b66 : 0x9aaab9;
    distanceFogDensity += 0.00072 + hillAscentFactor * 0.0038 + mountainWeather.altitudeFactor * 0.0008;
    visibilityMeters = Math.round(lerp(950, 95, hillAscentFactor));
  } else if (weather === 'winter') {
    fogHex = isNight ? 0x0d1526 : isDusk ? 0x3b4863 : 0xd2dee9;
    heightFogHex = isNight ? 0x131f36 : isDusk ? 0x4c5a78 : 0xe4edf5;
    // Smooth 500m -> 40m fog visibility curve up the Kasauli ridge
    visibilityMeters = Math.round(lerp(620, 42, hillAscentFactor));
    const ridgeDensity = (2.1 / Math.max(40, visibilityMeters)) * 0.34;
    distanceFogDensity = Math.max(distanceFogDensity + 0.0009, ridgeDensity);
  } else if (weather === 'golden') {
    if (elevDeg > 4) {
      const goldenBias = clamp((elevDeg - 4) / 22, 0, 1) * 0.62;
      fogHex = lerpHex(fogHex, 0xd99b66, goldenBias);
      heightFogHex = lerpHex(fogHex, 0xf3ba82, goldenBias * 0.8);
    }
    visibilityMeters = Math.round(lerp(2400, 900, hillAscentFactor));
  } else {
    visibilityMeters = Math.round(lerp(3600, 1100, hillAscentFactor));
  }

  if (hillVisibility === 'far') {
    distanceFogDensity = Math.min(distanceFogDensity, 0.00022 + mountainWeather.altitudeFactor * 0.00014);
    if (weather === 'monsoon') distanceFogDensity = 0.00052;
  } else if (hillVisibility === 'near') {
    distanceFogDensity = Math.max(distanceFogDensity, 0.00078 + mountainWeather.altitudeFactor * 0.00024);
  }

  // Height fog pools thicker in low valley layers & intensifies during mountain mist/monsoon
  const heightFogDensity = Number(
    clamp(
      0.00035 +
        mountainWeather.fogParticleStrength * 0.0056 +
        mountainWeather.torrentialRainStrength * 0.0024 +
        hillAscentFactor * 0.0022,
      0.00025,
      0.0115
    ).toFixed(5)
  );
  const heightFogFalloffM = Number(
    lerp(26, 86, clamp(mountainWeather.fogParticleStrength * 0.75 + hillAscentFactor * 0.45, 0, 1)).toFixed(1)
  );
  const horizonMistStrength = Number(
    clamp(
      0.16 +
        mountainWeather.fogParticleStrength * 0.58 +
        mountainWeather.torrentialRainStrength * 0.22 +
        (isDusk ? 0.14 : 0),
      0.12,
      0.96
    ).toFixed(3)
  );

  return {
    fogHex,
    heightFogHex,
    distanceFogDensity: Number(distanceFogDensity.toFixed(6)),
    heightFogDensity,
    heightFogFalloffM,
    horizonMistStrength,
    visibilityMeters,
  };
}

/**
 * Master pure atmosphere solver synchronizing solar trajectory, atmospheric sky dome,
 * distance + height fog, exposure adaptation, and Kasauli mountain ascent rain/fog intensity.
 */
export function solveAtmosphereState(input: AtmosphereSolveInput): AtmosphereSolution {
  const timeHours =
    typeof input.timeOfDayOrHours === 'number'
      ? normalizeTimeHours(input.timeOfDayOrHours)
      : presetModeToTimeHours(input.timeOfDayOrHours);
  const elevationM = Math.max(180, input.elevationM);
  const routeProgress01 = clamp(input.routeProgress01 ?? (elevationM - 225) / 1335, 0, 1);

  const mountainWeather = computeMountainAscentWeather({
    elevationM,
    weather: input.weather,
    microClimate: input.microClimate,
    liveWeather: input.liveWeather,
  });

  const effectiveSummaryForSky: LiveShivalikWeather | null =
    input.weather === 'live' && input.liveWeather
      ? {
          locationName: 'Shivalik',
          lat: 30.892,
          lon: 76.994,
          tempC: input.liveWeather.outsideTempC,
          humidityPct: 72,
          cloudCoverPct: Math.round(input.liveWeather.cloudOpacity * 100),
          rainMm: input.liveWeather.isRaining ? 2 : 0,
          visibilityM: input.liveWeather.mistBandStrength > 0.5 ? 2400 : 9000,
          windKmh: 10,
          weatherCode: input.liveWeather.isRaining ? 61 : 2,
          isDay: timeHours >= 6 && timeHours < 19,
          conditionLabel: input.liveWeather.conditionLabel,
          mistCeilingM: 1300,
          source: 'open-meteo',
          updatedIso: '',
        }
      : input.weather === 'auto' && input.microClimate
        ? {
            locationName: input.microClimate.biomeZone,
            lat: 30.7,
            lon: 76.8,
            tempC: input.microClimate.outsideTempC,
            humidityPct:
              input.microClimate.biomeZone === 'kasauli_hills'
                ? 92
                : input.microClimate.isRaining
                  ? 86
                  : 42,
            cloudCoverPct: Math.round(input.microClimate.cloudOpacity * 100),
            rainMm: input.microClimate.isRaining ? input.microClimate.rainIntensity * 4 : 0,
            visibilityM: input.microClimate.visibilityMeters,
            windKmh: 12,
            weatherCode: input.microClimate.isRaining
              ? 61
              : input.microClimate.biomeZone === 'kasauli_hills'
                ? 45
                : 1,
            isDay: timeHours >= 6 && timeHours < 19,
            conditionLabel: input.microClimate.conditionLabel,
            mistCeilingM: 1100,
            source: 'climatology',
            updatedIso: '',
          }
        : null;

  const base = evaluateContinuousTimeLighting(
    timeHours,
    input.weather,
    mountainWeather.altitudeFactor,
    effectiveSummaryForSky
  );

  let elevDeg = base.elevDeg;
  let hemiSkyHex = base.hemiSky;
  let hemiGroundHex = base.hemiGround;
  let hemiIntensity = base.hemiIntensity;
  let dirColorHex = base.dirColor;
  let dirIntensity = base.dirIntensity;
  let envIntensity = base.envIntensity;
  let turbidity = base.turbidity;
  let rayleigh = base.rayleigh;
  let mie = base.mie;
  const mieG = base.mieG;
  let lampBoost = base.lampBoost;
  let coneOpacity = base.coneOpacity;
  let headlightsOn = base.headlightsOn;

  if (input.weather === 'golden' && elevDeg > 7) {
    const goldenBias = clamp((elevDeg - 5) / 22, 0, 1) * 0.6;
    hemiSkyHex = lerpHex(hemiSkyHex, 0xfcd34d, goldenBias);
    hemiGroundHex = lerpHex(hemiGroundHex, 0x452d1a, goldenBias);
    dirColorHex = lerpHex(dirColorHex, 0xffa64d, goldenBias);
    elevDeg = lerp(elevDeg, 6.2, goldenBias * 0.75);
    lampBoost = Math.max(lampBoost, 0.95);
  }

  const solar = computeSolarTrajectory(timeHours, routeProgress01, elevDeg);
  const heightFog = computeHeightFogProfile({
    elevationM,
    weather: input.weather,
    elevDeg: solar.elevDeg,
    baseFogHex: base.fogHex,
    baseFogDensity: base.fogDensity,
    mountainWeather,
    hillVisibility: input.hillVisibility,
    microClimate: input.microClimate,
    liveWeather: input.liveWeather,
  });

  if (mountainWeather.torrentialRainStrength > 0.15) {
    const r = mountainWeather.torrentialRainStrength;
    turbidity = Math.max(turbidity, 11.4);
    rayleigh *= lerp(1.0, 0.52, r);
    mie = Math.max(mie, 0.032);
    dirIntensity *= lerp(1.0, 0.46, r);
    hemiIntensity *= lerp(1.0, 0.84, r);
    envIntensity *= lerp(1.0, 0.66, r);
    lampBoost = Math.max(lampBoost, 1.55);
    coneOpacity = Math.max(coneOpacity, 0.045);
    headlightsOn = true;
  } else if (mountainWeather.fogParticleStrength > 0.45) {
    const f = mountainWeather.fogParticleStrength;
    mie = Math.max(mie, 0.038);
    dirIntensity *= lerp(1.0, 0.62, f);
    hemiIntensity *= lerp(1.0, 0.88, f);
    envIntensity *= lerp(1.0, 0.74, f);
    lampBoost = Math.max(lampBoost, 1.4);
    coneOpacity = Math.max(coneOpacity, 0.036);
    headlightsOn = headlightsOn || heightFog.visibilityMeters <= 360;
  } else if (input.weather === 'auto' && input.microClimate) {
    dirIntensity *= input.microClimate.sunIntensityScale;
  }

  if (input.weather === 'live' && input.liveWeather) {
    dirIntensity *= input.liveWeather.sunIntensityScale;
    hemiIntensity *= Math.max(0.65, 1 - input.liveWeather.cloudOpacity * 0.28);
    envIntensity *= Math.max(0.55, 1 - input.liveWeather.cloudOpacity * 0.34);
  }

  const skyTheme = base.skyDomeTheme;
  let zenithHex = parseHexString(skyTheme.zenithHex, 0x2b6ab5);
  let midSkyHex = parseHexString(skyTheme.midSkyHex, 0x79aedb);
  let horizonHex = parseHexString(skyTheme.horizonHex, 0xd2e4f0);
  let cloudLitHex = parseHexString(skyTheme.cloudColorHex, 0xf8fafc);
  let cloudShadowHex = parseHexString(skyTheme.cloudShadowHex, 0xb8cadb);
  let sunGlowHex = parseHexString(skyTheme.sunGlowHex, solar.solarColorHex);
  let cloudCoverage = skyTheme.cloudCoverage;
  let sunGlowStrength = skyTheme.sunGlowStrength;

  // Keep sky horizon harmonized with physical height-fog tint during monsoon/winter ascent
  if (mountainWeather.torrentialRainStrength > 0.2) {
    const stormW = mountainWeather.torrentialRainStrength;
    const isNight = solar.elevDeg < -2;
    zenithHex = lerpHex(zenithHex, isNight ? 0x091120 : 0x3b4b5e, stormW * 0.82);
    midSkyHex = lerpHex(midSkyHex, isNight ? 0x152236 : 0x5d6e80, stormW * 0.82);
    horizonHex = lerpHex(horizonHex, heightFog.fogHex, Math.max(0.65, stormW));
    cloudLitHex = lerpHex(cloudLitHex, isNight ? 0x293548 : 0x748496, stormW * 0.85);
    cloudShadowHex = lerpHex(cloudShadowHex, isNight ? 0x0b1220 : 0x364352, stormW * 0.85);
    cloudCoverage = Math.max(cloudCoverage, lerp(0.72, 0.94, stormW));
    sunGlowStrength *= lerp(1.0, 0.22, stormW);
  } else if (mountainWeather.fogParticleStrength > 0.45) {
    const mistW = clamp((mountainWeather.fogParticleStrength - 0.35) / 0.65, 0, 1);
    horizonHex = lerpHex(horizonHex, heightFog.fogHex, 0.65 + mistW * 0.3);
    midSkyHex = lerpHex(midSkyHex, heightFog.heightFogHex, mistW * 0.55);
    sunGlowStrength *= lerp(1.0, 0.35, mistW);
  } else {
    // Gently pull sky horizon toward fog color so no seam appears on distant plains
    horizonHex = lerpHex(horizonHex, heightFog.fogHex, 0.45);
    // Warm golden-peach (#f4a261) blending into twilight indigo-slate (#2b2d42) around dusk
    if (solar.elevDeg >= -4.5 && solar.elevDeg <= 9.5) {
      const duskWeight = 1 - Math.abs(solar.elevDeg - 2.0) / 7.5;
      if (duskWeight > 0) {
        horizonHex = lerpHex(horizonHex, 0xf4a261, clamp(duskWeight * 0.42, 0, 0.42));
        zenithHex = lerpHex(zenithHex, 0x2b2d42, clamp(duskWeight * 0.36, 0, 0.36));
      }
    }
  }

  const exposure = computeExposureAdaptation({
    elevDeg: solar.elevDeg,
    baseExposure: base.exposure,
    overcastFactor: mountainWeather.overcastFactor,
    rainStrength: mountainWeather.torrentialRainStrength,
    mistStrength: mountainWeather.fogParticleStrength,
    visibilityMeters: heightFog.visibilityMeters,
  });

  return {
    solar,
    heightFog,
    mountainWeather,
    sky: {
      zenithHex,
      midSkyHex,
      horizonHex,
      cloudLitHex,
      cloudShadowHex,
      sunGlowHex,
      cloudCoverage: clamp(cloudCoverage, 0.08, 0.96),
      starVisibility: skyTheme.starVisibility * (1 - mountainWeather.overcastFactor * 0.72),
      sunGlowStrength: clamp(sunGlowStrength, 0.05, 1.0),
      skyDomeOpacity: base.skyDomeOpacity,
    },
    hemiSkyHex,
    hemiGroundHex,
    hemiIntensity,
    dirColorHex,
    dirIntensity,
    envIntensity,
    turbidity,
    rayleigh,
    mie,
    mieG,
    lampBoost,
    coneOpacity,
    signGlow: base.signGlow,
    exposure,
    headlightsOn,
    presetMode: base.presetMode,
  };
}
