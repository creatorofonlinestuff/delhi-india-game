export type WeatherStateId = 'auto' | 'live' | 'summer' | 'monsoon' | 'golden' | 'winter';
export type TimeOfDayId = 'day' | 'sunset' | 'night';
export type SeasonId = 'auto' | 'winter' | 'spring_premonsoon' | 'monsoon' | 'post_monsoon';

export function getCurrentRealSeason(date = new Date()): Exclude<SeasonId, 'auto'> {
  const month = date.getMonth(); // 0 = Jan .. 11 = Dec
  if (month === 11 || month <= 1) return 'winter';
  if (month >= 2 && month <= 4) return 'spring_premonsoon';
  if (month >= 5 && month <= 8) return 'monsoon';
  return 'post_monsoon';
}

export function resolveEffectiveSeason(
  season?: SeasonId,
  date = new Date()
): Exclude<SeasonId, 'auto'> {
  if (!season || season === 'auto') {
    return getCurrentRealSeason(date);
  }
  return season;
}

export interface LiveShivalikWeather {
  locationName: string;
  lat: number;
  lon: number;
  tempC: number;
  humidityPct: number;
  cloudCoverPct: number;
  rainMm: number;
  visibilityM: number;
  windKmh: number;
  weatherCode: number;
  isDay: boolean;
  conditionLabel: string;
  mistCeilingM: number;
  source: 'google-weather' | 'open-meteo' | 'climatology';
  updatedIso: string;
  quotaExceeded?: boolean;
}

export interface LiveWeatherVisualProfile {
  /** Underlying baseline physics grip bucket */
  physicsWeather: 'summer' | 'monsoon' | 'golden' | 'winter';
  isRaining: boolean;
  rainIntensity: number; // 0..1
  fogDensityBoost: number; // additive exponential fog density
  cloudOpacity: number; // 0.08..0.96
  sunIntensityScale: number; // 0.3..1.15
  asphaltWetness: number; // 0..1
  mistBandStrength: number; // 0..1
  outsideTempC: number;
}

export interface SkyDomeTheme {
  zenithHex: string;
  midSkyHex: string;
  horizonHex: string;
  cloudColorHex: string;
  cloudShadowHex: string;
  cloudCoverage: number; // 0..1
  mistDensity: number; // 0..1
  starVisibility: number; // 0..1
  sunGlowHex: string;
  sunGlowStrength: number; // 0..1
}

export interface ElevationSample {
  name: string;
  lat: number;
  lon: number;
  elevationM: number;
  roadKm: number;
}

export interface CorridorRouteResponse {
  encodedPolyline: string;
  distanceKm: number;
  durationMin: number;
  source: 'google-routes' | 'calibrated-fallback';
  quotaExceeded?: boolean;
}

export interface ShivalikTopoData {
  samples: ElevationSample[];
  minElevM: number;
  maxElevM: number;
  reliefScale: number; // multiplier around 1.0 calibrated from API elevations
  maxGradePct: number;
  source: 'google-elevation' | 'srtm-calibrated';
  staticTerrainUrl: string;
  staticHybridUrl: string;
  quotaExceeded?: boolean;
}

export const SHIVALIK_ANCHOR_COORDS = {
  lat: 30.892,
  lon: 76.994,
  name: 'Kasauli · Shivalik Range, HP',
};

export const CALIBRATED_NH5_WAYPOINTS: ReadonlyArray<ElevationSample> = [
  { name: 'Chandigarh Sec 17', lat: 30.7398, lon: 76.7827, elevationM: 334, roadKm: 282 },
  { name: 'Zirakpur NH-5', lat: 30.6425, lon: 76.8173, elevationM: 326, roadKm: 298 },
  { name: 'Pinjore Gardens', lat: 30.7944, lon: 76.9145, elevationM: 428, roadKm: 316 },
  { name: 'Parwanoo Entry', lat: 30.8372, lon: 76.9602, elevationM: 562, roadKm: 334 },
  { name: 'Timber Trail', lat: 30.8588, lon: 76.9854, elevationM: 842, roadKm: 344 },
  { name: 'Dharampur', lat: 30.8984, lon: 77.0185, elevationM: 1218, roadKm: 356 },
  { name: 'Kumarhatti', lat: 30.8872, lon: 77.0585, elevationM: 1412, roadKm: 364 },
  { name: 'Tata Myst Kasauli', lat: 30.8443, lon: 77.0444, elevationM: 1560, roadKm: 400 },
];

export function createDefaultLiveWeather(): LiveShivalikWeather {
  return {
    locationName: SHIVALIK_ANCHOR_COORDS.name,
    lat: SHIVALIK_ANCHOR_COORDS.lat,
    lon: SHIVALIK_ANCHOR_COORDS.lon,
    tempC: 19,
    humidityPct: 68,
    cloudCoverPct: 38,
    rainMm: 0,
    visibilityM: 9200,
    windKmh: 11,
    weatherCode: 2,
    isDay: true,
    conditionLabel: 'Partly Cloudy · Shivalik Mist',
    mistCeilingM: 1320,
    source: 'climatology',
    updatedIso: new Date().toISOString(),
  };
}

export function createDefaultShivalikTopo(): ShivalikTopoData {
  return computeShivalikElevationCalibration(
    CALIBRATED_NH5_WAYPOINTS.map((w) => ({ ...w })),
    'srtm-calibrated'
  );
}

/**
 * Pure mapper converting real-time Shivalik meteorological telemetry into 3D scene lighting,
 * mist density, cloud coverage, rain intensity, and tire grip behavior.
 */
export function mapLiveWeatherToVisualProfile(
  live: LiveShivalikWeather | null | undefined,
  altitudeFactor = 0
): LiveWeatherVisualProfile {
  const data = live ?? createDefaultLiveWeather();
  const rainMm = Math.max(0, data.rainMm);
  const humidity = Math.max(0, Math.min(100, data.humidityPct));
  const clouds = Math.max(0, Math.min(100, data.cloudCoverPct));
  const visibilityM = Math.max(300, data.visibilityM);

  const isRaining = rainMm >= 0.15 || data.weatherCode >= 51;
  const rainIntensity = isRaining ? Math.min(1, Math.max(0.25, rainMm / 4.5)) : 0;

  // Mist rises sharply in the Shivalik hills when humidity > 75% or visibility drops below 6 km
  const visibilityMist = Math.max(0, Math.min(1, (8500 - visibilityM) / 7200));
  const humidityMist = Math.max(0, (humidity - 68) / 32) * 0.55;
  const hillBoost = 0.25 + altitudeFactor * 0.75;
  const mistBandStrength = Math.min(1, (visibilityMist * 0.78 + humidityMist) * hillBoost);

  let physicsWeather: LiveWeatherVisualProfile['physicsWeather'] = 'summer';
  if (isRaining) {
    physicsWeather = 'monsoon';
  } else if (visibilityM < 3200 || mistBandStrength > 0.62) {
    physicsWeather = 'winter';
  } else if (!data.isDay && clouds < 45) {
    physicsWeather = 'golden';
  }

  return {
    physicsWeather,
    isRaining,
    rainIntensity,
    fogDensityBoost: visibilityMist * 0.0014 + rainIntensity * 0.00075 + mistBandStrength * 0.00055,
    cloudOpacity: Math.min(0.96, 0.14 + (clouds / 100) * 0.78),
    sunIntensityScale: Math.max(0.32, 1.08 - (clouds / 100) * 0.56 - rainIntensity * 0.28),
    asphaltWetness: isRaining ? Math.max(0.55, rainIntensity) : Math.max(0, (humidity - 80) / 40),
    mistBandStrength,
    outsideTempC: Math.round(data.tempC),
  };
}

export interface GeofencedMicroClimateInput {
  lat?: number;
  lon?: number;
  elevationM: number;
  segmentId: string;
  worldZ?: number;
  timeOfDayHours?: number;
  season?: SeasonId;
  weatherSeed?: number;
  slopeAspectRad?: number;
}

export interface GeofencedMicroClimate extends LiveWeatherVisualProfile {
  biomeZone: 'haryana_plains' | 'chandigarh_foothills' | 'kasauli_hills';
  visibilityMeters: number;
  heatShimmerStrength: number; // 0..1 on hot dry plains asphalt
  tireSprayStrength: number; // 0..1 behind wheels on wet roads
  gripMultiplier: number; // 0.82..1.0
  conditionLabel: string;
  seasonResolved?: Exclude<SeasonId, 'auto'>;
  dewPointC?: number;
  relativeHumidityPct?: number;
}

export interface DistantRidgeAtmosphere {
  nearRidgeHex: string;
  midRidgeHex: string;
  farRidgeHex: string;
  hazeOpacity: number;
  ridgeLightScale: number;
}

const MICROCLIMATE_SMOOTH_TAU_S = 14;

/**
 * Exponential temporal smoothing of geofenced micro-climate fields. Crossing a
 * zone boundary no longer flips rain/fog in two seconds: intensities ease over
 * roughly half a minute, while categorical labels switch only once the eased
 * values agree. Physics grip stays deterministic on the target state.
 */
export function smoothMicroClimate(
  previous: GeofencedMicroClimate | null,
  next: GeofencedMicroClimate,
  dtSeconds: number
): GeofencedMicroClimate {
  if (!previous || !(dtSeconds > 0)) return next;
  const k = 1 - Math.exp(-dtSeconds / MICROCLIMATE_SMOOTH_TAU_S);
  const mix = (a: number, b: number) => a + (b - a) * k;

  const rainIntensity = mix(previous.rainIntensity, next.rainIntensity);
  const isRaining =
    next.isRaining || (previous.isRaining && rainIntensity > 0.08);

  return {
    ...next,
    isRaining,
    rainIntensity,
    mistBandStrength: mix(previous.mistBandStrength, next.mistBandStrength),
    fogDensityBoost: mix(previous.fogDensityBoost, next.fogDensityBoost),
    cloudOpacity: mix(previous.cloudOpacity, next.cloudOpacity),
    sunIntensityScale: mix(previous.sunIntensityScale, next.sunIntensityScale),
    asphaltWetness: mix(previous.asphaltWetness, next.asphaltWetness),
    outsideTempC: mix(previous.outsideTempC, next.outsideTempC),
    visibilityMeters: mix(previous.visibilityMeters, next.visibilityMeters),
    heatShimmerStrength: mix(previous.heatShimmerStrength, next.heatShimmerStrength),
    tireSprayStrength: mix(previous.tireSprayStrength, next.tireSprayStrength),
    gripMultiplier: mix(previous.gripMultiplier, next.gripMultiplier),
    conditionLabel: isRaining
      ? next.rainIntensity >= previous.rainIntensity
        ? next.conditionLabel
        : previous.conditionLabel
      : next.conditionLabel,
  };
}

const HILL_SEGMENTS = new Set([
  'himalayan_expy_dharampur',
  'kumarhatti_nahan_joharji',
  'kasauli_old_mall',
  'joharji_tata_myst',
  'nh5_narkanda',
]);

const CHANDIGARH_FOOTHILL_SEGMENTS = new Set([
  'chandigarh_dakshin_marg',
  'chandigarh_himalaya_marg',
  'chandigarh_jan_marg',
  'chandigarh_madhya_marg',
  'zirakpur_chd_border',
  'pinjore_nh5',
]);

function seededUnit(seed: number, salt: number): number {
  const n = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Geofenced micro-climate resolver driven by GPS coordinates, segment zone, elevation,
 * seasonal climatology (auto -> Dec winter), lapse-rate cooling, dew-point condensation, and aspect.
 */
export function resolveGeofencedMicroClimate(
  input: GeofencedMicroClimateInput
): GeofencedMicroClimate {
  const elev = Math.max(180, input.elevationM);
  const seg = input.segmentId;
  const hour = input.timeOfDayHours ?? 14;
  const isDaylight = hour >= 6.5 && hour <= 18.25;

  const isKasauliHills =
    elev >= 800 ||
    HILL_SEGMENTS.has(seg) ||
    (input.worldZ !== undefined && input.worldZ <= -18450);

  const isChandigarhFoothills =
    !isKasauliHills &&
    (CHANDIGARH_FOOTHILL_SEGMENTS.has(seg) ||
      seg.startsWith('chandigarh_') ||
      elev >= 310 ||
      (input.lat !== undefined && input.lat >= 30.58));

  // When `season` is supplied, run full physical seasonal + lapse-rate + dew-point microclimate
  if (input.season !== undefined) {
    const resolved = resolveEffectiveSeason(input.season);
    const seed = input.weatherSeed ?? 2026;
    const seedJitter = (seededUnit(seed, Math.round(elev * 0.05) + hour) - 0.5) * 2;
    const biomeZone: GeofencedMicroClimate['biomeZone'] = isKasauliHills
      ? 'kasauli_hills'
      : isChandigarhFoothills
        ? 'chandigarh_foothills'
        : 'haryana_plains';

    // Base sea/plains temperature by season + diurnal curve + physical lapse rate (6.5°C / 1000m)
    const diurnal = Math.sin(((hour - 5.5) / 24) * Math.PI * 2); // peak afternoon, cool dawn
    const plainsBaseT =
      resolved === 'winter'
        ? 17.5 + diurnal * 5.0
        : resolved === 'spring_premonsoon'
          ? 29.5 + diurnal * 6.5
          : resolved === 'monsoon'
            ? 28.0 + diurnal * 3.5
            : 23.0 + diurnal * 5.2;

    const lapseCool = 0.0065 * Math.max(0, elev - 225);
    const aspectWarm =
      input.slopeAspectRad !== undefined && isDaylight
        ? Math.cos(input.slopeAspectRad - Math.PI) * 1.4
        : 0;
    const coldAirPool =
      !isDaylight && biomeZone !== 'haryana_plains' && hour >= 3 && hour <= 8 ? -2.2 : 0;
    const outsideTempC = Math.round(
      plainsBaseT - lapseCool + aspectWarm + coldAirPool + seedJitter * 0.8
    );

    const rhBase =
      resolved === 'monsoon'
        ? 86
        : resolved === 'winter'
          ? 68
          : resolved === 'post_monsoon'
            ? 62
            : 40;
    const rhVal = Math.max(
      24,
      Math.min(
        99,
        Math.round(
          rhBase +
            (biomeZone === 'kasauli_hills' ? 14 : biomeZone === 'chandigarh_foothills' ? 7 : 0) +
            (!isDaylight ? 11 : -4) +
            seedJitter * 5
        )
      )
    );
    const dewPointC = Number((outsideTempC - (100 - rhVal) / 5).toFixed(1));
    const dewSpread = outsideTempC - dewPointC;

    const rainShower =
      resolved === 'monsoon'
        ? biomeZone === 'haryana_plains'
          ? seedJitter > 0.25
          : true
        : resolved === 'winter' && biomeZone === 'chandigarh_foothills'
          ? seedJitter > 0.58
          : false;

    const rainIntensity = rainShower
      ? Number(
          Math.max(0.28, Math.min(0.88, (resolved === 'monsoon' ? 0.58 : 0.34) + seedJitter * 0.2)).toFixed(2)
        )
      : 0;

    let visibilityMeters = 4600;
    if (biomeZone === 'kasauli_hills') {
      const fogSeverity = Math.max(0, Math.min(1, (4.2 - dewSpread) / 3.5));
      const baseVis = resolved === 'winter' ? 1150 : resolved === 'monsoon' ? 320 : 1850;
      visibilityMeters = Math.round(Math.max(45, baseVis - fogSeverity * 380 - rainIntensity * 140));
    } else if (biomeZone === 'chandigarh_foothills') {
      visibilityMeters = rainShower
        ? Math.round(1350 - rainIntensity * 450)
        : resolved === 'winter' && !isDaylight
          ? 880
          : 3400;
    } else {
      visibilityMeters =
        resolved === 'winter' && !isDaylight ? 920 : resolved === 'monsoon' ? 2400 : 4800;
    }

    const mistBandStrength = Number(
      Math.max(
        0.06,
        Math.min(1, (2200 - visibilityMeters) / 2100 + (dewSpread < 3 ? 0.22 : 0))
      ).toFixed(2)
    );
    const fogDensityBoost = Number(
      Math.max(0.00018, Math.min(0.016, (2.0 / Math.max(45, visibilityMeters)) * 0.28)).toFixed(5)
    );
    const asphaltWetness = rainShower
      ? Math.max(0.5, rainIntensity)
      : rhVal >= 86
        ? 0.22
        : 0;
    const gripMultiplier = Number(
      Math.max(0.82, 1.0 - asphaltWetness * 0.16 - (mistBandStrength > 0.7 ? 0.04 : 0)).toFixed(2)
    );
    const physicsWeather: GeofencedMicroClimate['physicsWeather'] = rainShower
      ? 'monsoon'
      : mistBandStrength > 0.52 || resolved === 'winter'
        ? 'winter'
        : isDaylight
          ? 'summer'
          : 'golden';

    const seasonName =
      resolved === 'winter'
        ? 'Winter'
        : resolved === 'spring_premonsoon'
          ? 'Pre-Monsoon'
          : resolved === 'monsoon'
            ? 'Monsoon'
            : 'Post-Monsoon';
    const zoneLabel =
      biomeZone === 'kasauli_hills'
        ? 'Kasauli Hills'
        : biomeZone === 'chandigarh_foothills'
          ? 'Chandigarh Foothills'
          : 'Haryana Plains';
    const skyDesc = rainShower
      ? 'Passing Showers'
      : visibilityMeters <= 320
        ? `Dense Mist (${visibilityMeters}m)`
        : resolved === 'winter' && isDaylight
          ? 'Crisp Sun & Cool Air'
          : 'Clear Visibility';

    return {
      biomeZone,
      physicsWeather,
      isRaining: rainShower,
      rainIntensity,
      fogDensityBoost,
      cloudOpacity: rainShower ? 0.82 : resolved === 'winter' ? 0.34 : 0.26,
      sunIntensityScale: rainShower ? 0.56 : isDaylight ? 1.04 : 0.88,
      asphaltWetness,
      mistBandStrength,
      outsideTempC,
      visibilityMeters,
      heatShimmerStrength:
        biomeZone === 'haryana_plains' && !rainShower && isDaylight && outsideTempC >= 28 ? 0.42 : 0,
      tireSprayStrength: rainShower ? Math.min(0.85, 0.35 + rainIntensity * 0.5) : 0,
      gripMultiplier,
      conditionLabel: `${zoneLabel} · ${seasonName} ${skyDesc}`,
      seasonResolved: resolved,
      dewPointC,
      relativeHumidityPct: rhVal,
    };
  }

  if (isKasauliHills) {
    const altT = Math.max(0, Math.min(1, (elev - 800) / 720));
    const visibilityMeters = Math.round(500 - altT * 460); // 500m -> 40m on blind hairpins
    // Map physical visibility [500m -> 40m] onto Three.js FogExp2 density boost
    const fogDensityBoost = Math.min(
      0.0185,
      Math.max(0.0024, (2.2 / Math.max(40, visibilityMeters)) * 0.34)
    );
    const mistBandStrength = Math.min(1, 0.58 + altT * 0.42);
    return {
      biomeZone: 'kasauli_hills',
      physicsWeather: 'winter',
      isRaining: false,
      rainIntensity: 0,
      fogDensityBoost,
      cloudOpacity: 0.72 + altT * 0.22,
      sunIntensityScale: Math.max(0.36, 0.78 - altT * 0.34),
      asphaltWetness: 0.32 + altT * 0.24,
      mistBandStrength,
      outsideTempC: Math.round(16 - altT * 6),
      visibilityMeters,
      heatShimmerStrength: 0,
      tireSprayStrength: 0.14 + altT * 0.18,
      gripMultiplier: Number((0.89 - altT * 0.04).toFixed(2)),
      conditionLabel:
        visibilityMeters <= 110
          ? `Kasauli Blind Hairpins · Dense Fog (${visibilityMeters}m)`
          : `Kasauli Hills · Volumetric Mist (${visibilityMeters}m)`,
    };
  }

  if (isChandigarhFoothills) {
    // Passing monsoon showers along Chandigarh avenues & Pinjore foothills
    const showerCycle =
      input.lat !== undefined
        ? 0.52 + 0.35 * Math.sin(input.lat * 28 + (input.lon ?? 76.8) * 14)
        : 0.58;
    const rainIntensity = Math.max(0.38, Math.min(0.76, showerCycle));
    const visibilityMeters = Math.round(1400 - rainIntensity * 620);
    return {
      biomeZone: 'chandigarh_foothills',
      physicsWeather: 'monsoon',
      isRaining: true,
      rainIntensity,
      fogDensityBoost: 0.0012 + rainIntensity * 0.0008,
      cloudOpacity: 0.78,
      sunIntensityScale: 0.62,
      asphaltWetness: 0.76,
      mistBandStrength: 0.42,
      outsideTempC: 25,
      visibilityMeters,
      heatShimmerStrength: 0,
      tireSprayStrength: 0.72,
      gripMultiplier: 0.84,
      conditionLabel: 'Chandigarh Foothills · Passing Shower & Wet Road',
    };
  }

  // Haryana Plains & Delhi NCR (clear sunlight, warm golden haze, heat shimmer on distant asphalt)
  return {
    biomeZone: 'haryana_plains',
    physicsWeather: 'summer',
    isRaining: false,
    rainIntensity: 0,
    fogDensityBoost: 0.00018,
    cloudOpacity: 0.18,
    sunIntensityScale: isDaylight ? 1.08 : 0.92,
    asphaltWetness: 0,
    mistBandStrength: 0.12,
    outsideTempC: isDaylight ? 34 : 23,
    visibilityMeters: 2800,
    heatShimmerStrength: isDaylight ? 0.42 : 0.05,
    tireSprayStrength: 0,
    gripMultiplier: 1.0,
    conditionLabel: isDaylight
      ? 'Haryana Plains · Clear Sun & Golden Haze'
      : 'Haryana Plains · Clear Highway Night',
  };
}

/**
 * Computes atmospheric-perspective colors for near/mid/far distant Shivalik ridges
 * synchronized to microclimate mist and time of day (dawn 06:30, noon 12:00, golden 17:30, night 21:00).
 */
export function computeDistantRidgeAtmosphere(
  micro: Pick<GeofencedMicroClimate, 'mistBandStrength' | 'isRaining'>,
  timeOfDayHours: number
): DistantRidgeAtmosphere {
  const h = ((timeOfDayHours % 24) + 24) % 24;
  if (h < 5.5 || h >= 19.6) {
    return {
      nearRidgeHex: '#1e2b3b',
      midRidgeHex: '#28384e',
      farRidgeHex: '#334660',
      hazeOpacity: Math.min(0.85, 0.34 + micro.mistBandStrength * 0.4),
      ridgeLightScale: 0.35,
    };
  }
  if (h < 7.8 || h >= 16.8) {
    return {
      nearRidgeHex: '#4f6353',
      midRidgeHex: '#87958f',
      farRidgeHex: '#c9c3b2',
      hazeOpacity: Math.min(0.88, 0.36 + micro.mistBandStrength * 0.42),
      ridgeLightScale: 0.78,
    };
  }
  if (micro.isRaining) {
    return {
      nearRidgeHex: '#334c44',
      midRidgeHex: '#5e7a78',
      farRidgeHex: '#a3b7b8',
      hazeOpacity: 0.8,
      ridgeLightScale: 0.68,
    };
  }
  return {
    nearRidgeHex: '#31513f',
    midRidgeHex: '#5b7d74',
    farRidgeHex: '#9fb6b2',
    hazeOpacity: Math.min(0.82, 0.32 + micro.mistBandStrength * 0.45),
    ridgeLightScale: 1.0,
  };
}

/**
 * Computes skybox dome equirectangular canvas palette & cloud coverage for each weather + time state.
 */
export function computeSkyDomeTheme(
  weather: WeatherStateId,
  timeOfDay: TimeOfDayId,
  altitudeFactor = 0,
  liveWeather?: LiveShivalikWeather | null
): SkyDomeTheme {
  const effectiveWeather =
    weather === 'live'
      ? mapLiveWeatherToVisualProfile(liveWeather, altitudeFactor).physicsWeather
      : weather === 'auto'
        ? altitudeFactor >= 0.45
          ? 'winter'
          : altitudeFactor >= 0.18
            ? 'monsoon'
            : 'summer'
        : weather;
  const liveCloudFrac =
    weather === 'live' && liveWeather
      ? Math.max(0.12, Math.min(0.95, liveWeather.cloudCoverPct / 100))
      : null;

  if (timeOfDay === 'night') {
    const misty = effectiveWeather === 'winter' || effectiveWeather === 'monsoon';
    return {
      zenithHex: misty ? '#0b1322' : '#030816',
      midSkyHex: misty ? '#172338' : '#0b162d',
      horizonHex: misty ? '#273549' : '#182947',
      cloudColorHex: misty ? '#334155' : '#1e293b',
      cloudShadowHex: '#0f172a',
      cloudCoverage: liveCloudFrac ?? (misty ? 0.78 : 0.24),
      mistDensity: misty ? 0.62 : 0.18,
      starVisibility: misty ? 0.12 : 0.92,
      sunGlowHex: '#93c5fd',
      sunGlowStrength: 0.12,
    };
  }

  if (timeOfDay === 'sunset' || effectiveWeather === 'golden') {
    return {
      zenithHex: '#2e4975',
      midSkyHex: '#8d5b74',
      horizonHex: '#f59e66',
      cloudColorHex: '#fed7aa',
      cloudShadowHex: '#7c4e66',
      cloudCoverage: liveCloudFrac ?? 0.44,
      mistDensity: 0.34 + altitudeFactor * 0.16,
      starVisibility: 0.08,
      sunGlowHex: '#fb923c',
      sunGlowStrength: 0.75,
    };
  }

  if (effectiveWeather === 'monsoon') {
    return {
      zenithHex: '#4b5a6e',
      midSkyHex: '#6c7c8e',
      horizonHex: '#9aa8b6',
      cloudColorHex: '#7b8b9c',
      cloudShadowHex: '#3e4c5c',
      cloudCoverage: liveCloudFrac ?? 0.88,
      mistDensity: 0.68 + altitudeFactor * 0.22,
      starVisibility: 0,
      sunGlowHex: '#cbd5e1',
      sunGlowStrength: 0.15,
    };
  }

  if (effectiveWeather === 'winter') {
    return {
      zenithHex: '#8aa4be',
      midSkyHex: '#b4c6d6',
      horizonHex: '#dbe4ed',
      cloudColorHex: '#d5dfe8',
      cloudShadowHex: '#94a3b8',
      cloudCoverage: liveCloudFrac ?? 0.62,
      mistDensity: 0.86,
      starVisibility: 0,
      sunGlowHex: '#fef3c7',
      sunGlowStrength: 0.25,
    };
  }

  // Clear Himalayan / North India afternoon sky with crisp white-silver cumulus wisps
  return {
    zenithHex: altitudeFactor > 0.4 ? '#2563a8' : '#3978bd',
    midSkyHex: altitudeFactor > 0.4 ? '#6fa8dc' : '#7eb0dc',
    horizonHex: altitudeFactor > 0.4 ? '#c2ddf0' : '#d2e2ed',
    cloudColorHex: '#f8fafc',
    cloudShadowHex: '#b8cadb',
    cloudCoverage: liveCloudFrac ?? (altitudeFactor > 0.4 ? 0.34 : 0.28),
    mistDensity: 0.18 + altitudeFactor * 0.22,
    starVisibility: 0,
    sunGlowHex: '#fef9c3',
    sunGlowStrength: 0.38,
  };
}

/**
 * Calibrates Shivalik terrain relief scale & max slope grade from Google Elevation API samples.
 * Baseline SRTM elevation span Chandigarh->Kasauli is ~1234m -> reliefScale = 1.0.
 */
export function computeShivalikElevationCalibration(
  samples: ElevationSample[],
  source: ShivalikTopoData['source'],
  quotaExceeded = false
): ShivalikTopoData {
  const valid = samples.length >= 2 ? samples : CALIBRATED_NH5_WAYPOINTS.map((w) => ({ ...w }));
  let minElevM = Infinity;
  let maxElevM = -Infinity;
  for (const s of valid) {
    if (s.elevationM < minElevM) minElevM = s.elevationM;
    if (s.elevationM > maxElevM) maxElevM = s.elevationM;
  }

  let maxGradePct = 0;
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const distM = Math.max(500, Math.abs(curr.roadKm - prev.roadKm) * 1000);
    const grade = (Math.abs(curr.elevationM - prev.elevationM) / distM) * 100;
    if (grade > maxGradePct) maxGradePct = grade;
  }

  const spanM = Math.max(200, maxElevM - minElevM);
  // Calibrate relief scale softly around [0.85, 1.35] so 3D hills stay well-grounded to road height
  const reliefScale = Math.max(0.85, Math.min(1.35, Number((spanM / 1234).toFixed(3))));

  return {
    samples: valid,
    minElevM: Math.round(minElevM),
    maxElevM: Math.round(maxElevM),
    reliefScale,
    maxGradePct: Number(maxGradePct.toFixed(1)),
    source,
    staticTerrainUrl: '/api/maps/static-nh5?maptype=terrain',
    staticHybridUrl: '/api/maps/static-nh5?maptype=hybrid',
    quotaExceeded,
  };
}

/**
 * Pure decoder for Google Encoded Polyline Algorithm Format into { lat, lng } pairs.
 */
export function decodeGooglePolyline(
  encoded: string
): Array<{ lat: number; lng: number }> {
  const coords: Array<{ lat: number; lng: number }> = [];
  if (!encoded) return coords;

  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) break;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push({
      lat: Number((lat / 1e5).toFixed(6)),
      lng: Number((lng / 1e5).toFixed(6)),
    });
  }

  return coords;
}
