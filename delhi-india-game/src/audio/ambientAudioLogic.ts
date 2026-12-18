import { WeatherMode } from '../sim/vehiclePhysics';

export type AmbientBiomeMode = 'hill' | 'urban' | 'highway';

export interface AmbientAudioParams {
  enabled: boolean;
  muted: boolean;
  active: boolean;
  roadClass: string;
  segmentId: string;
  speedKmh: number;
  weatherMode: WeatherMode;
  elevationM: number;
  timeSec: number;
  rainIntensityOverride?: number;
  inTunnel?: boolean;
  windowsDown?: boolean;
}

export interface AmbientAudioLevels {
  biomeMode: AmbientBiomeMode;
  windGain: number;
  windFilterHz: number;
  windPan: number;
  hillRainGain: number;
  hillRainPan: number;
  urbanTrafficGain: number;
  urbanTrafficPan: number;
  cicadaBirdsGain: number;
  mountainWindEchoGain: number;
  wiperCadenceSec: number;
}

const HILL_SEGMENT_IDS = new Set([
  'pinjore_nh5',
  'himalayan_expy_dharampur',
  'kumarhatti_nahan_joharji',
  'joharji_tata_myst',
  'nh5_narkanda',
  'uttarakhand_dehradun',
]);

const URBAN_SEGMENT_IDS = new Set([
  'spr_gurugram',
  'dwarka_expy',
  'zirakpur_chd_border',
  'nh152_saha_road',
  'chandigarh_madhya_marg',
  'chandigarh_jan_marg',
  'chandigarh_dakshin_marg',
  'chandigarh_himalaya_marg',
  'chandigarh_sector_grid',
]);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function classifyAmbientBiome(
  roadClass: string,
  segmentId: string,
  elevationM: number
): AmbientBiomeMode {
  if (
    roadClass === 'hill_nahan' ||
    roadClass === 'hill_myst' ||
    HILL_SEGMENT_IDS.has(segmentId) ||
    elevationM >= 500
  ) {
    return 'hill';
  }
  if (
    roadClass === 'urban' ||
    roadClass === 'chandigarh' ||
    segmentId.startsWith('chandigarh') ||
    URBAN_SEGMENT_IDS.has(segmentId)
  ) {
    return 'urban';
  }
  return 'highway';
}

export function computeAmbientAudioLevels(
  params: AmbientAudioParams
): AmbientAudioLevels {
  const biomeMode = classifyAmbientBiome(
    params.roadClass,
    params.segmentId,
    params.elevationM
  );

  if (!params.enabled || params.muted || !params.active) {
    return {
      biomeMode,
      windGain: 0,
      windFilterHz: 260,
      windPan: 0,
      hillRainGain: 0,
      hillRainPan: 0,
      urbanTrafficGain: 0,
      urbanTrafficPan: 0,
      cicadaBirdsGain: 0,
      mountainWindEchoGain: 0,
      wiperCadenceSec: 0,
    };
  }

  const speedFactor = clamp(params.speedKmh / 115, 0, 1.15);
  const t = params.timeSec;

  // Spatialized motorway wind sweeps subtly across left/right ears as velocity builds
  const baseWind = biomeMode === 'highway' ? 0.045 : biomeMode === 'hill' ? 0.032 : 0.018;
  let windGain = clamp(baseWind + speedFactor * 0.145, 0, 0.21);
  let windFilterHz = 260 + speedFactor * 1180 + (biomeMode === 'hill' ? 140 : 0);
  const windPan = clamp(Math.sin(t * 0.42) * 0.36, -1, 1);

  // Hill mist/drizzle sound activates automatically in hill biomes and swells in monsoon/fog/auto showers
  let hillRainGain = 0;
  const activeRain = params.rainIntensityOverride ?? (params.weatherMode === 'monsoon' ? 0.85 : 0);
  if (activeRain > 0.08) {
    hillRainGain = clamp(0.1 + activeRain * 0.14 + (biomeMode === 'hill' ? 0.03 : 0), 0, 0.26);
  } else if (params.weatherMode === 'winter' || (params.weatherMode === 'auto' && biomeMode === 'hill')) {
    hillRainGain = biomeMode === 'hill' ? 0.12 : 0.04;
  } else if (biomeMode === 'hill') {
    // Gentle Himalayan pine drizzle / breeze canopy rustle in hill sections
    hillRainGain = 0.085 + Math.max(0, Math.sin(t * 0.19)) * 0.025;
  }
  const hillRainPan = clamp(Math.sin(t * 0.67 + 1.1) * 0.48, -1, 1);

  // Spatialized urban street ambience in Gurugram, Saha, Chandigarh sectors, Zirakpur
  const urbanTrafficGain =
    biomeMode === 'urban'
      ? clamp(0.11 + (1 - Math.min(1, speedFactor)) * 0.045, 0.06, 0.18)
      : params.segmentId === 'gt_road_ambala'
        ? 0.035
        : 0;
  const urbanTrafficPan = clamp(Math.sin(t * 0.85 - 0.5) * 0.65, -1, 1);

  // Chandigarh green-avenue cicadas & songbirds (attenuated by heavy downpour)
  const isChandigarhOrFoothill =
    params.segmentId.startsWith('chandigarh_') || params.roadClass === 'chandigarh';
  const cicadaBirdsGain = isChandigarhOrFoothill
    ? clamp((0.095 - activeRain * 0.06) * (0.7 + 0.3 * Math.sin(t * 0.55)), 0.015, 0.11)
    : biomeMode === 'urban'
      ? 0.025
      : 0;

  // Echoing Kasauli mountain wind layer >= 750m elevation
  const mountainWindEchoGain =
    biomeMode === 'hill' || params.elevationM >= 750
      ? clamp(0.055 + clamp((params.elevationM - 700) / 900, 0, 1) * 0.085, 0, 0.15)
      : 0;

  // Wiper cadence when rain is hitting the windshield
  const wiperCadenceSec =
    !params.inTunnel && activeRain >= 0.65
      ? 0.95
      : !params.inTunnel && activeRain >= 0.2
        ? 1.65
        : 0;

  if (params.windowsDown === false) {
    windGain *= 0.45;
    windFilterHz = Math.min(windFilterHz, 420);
    hillRainGain *= 0.55;
  } else if (params.windowsDown === true) {
    windGain = clamp(windGain * 1.25 + (params.speedKmh > 40 ? 0.028 : 0), 0, 0.26);
    windFilterHz = Math.min(1980, windFilterHz * 1.22);
  }

  const finalWindGain = params.inTunnel
    ? clamp(windGain * 1.42 + 0.038, 0, 0.25)
    : windGain;
  const finalWindFilterHz = params.inTunnel
    ? clamp(150 + speedFactor * 125, 145, 290)
    : windFilterHz;
  const finalRainGain = params.inTunnel ? hillRainGain * 0.16 : hillRainGain;
  const finalCicadaGain = params.inTunnel ? cicadaBirdsGain * 0.1 : cicadaBirdsGain;
  const finalMountainEchoGain = params.inTunnel
    ? Math.max(mountainWindEchoGain, 0.08 + speedFactor * 0.05)
    : mountainWindEchoGain;

  return {
    biomeMode,
    windGain: finalWindGain,
    windFilterHz: finalWindFilterHz,
    windPan,
    hillRainGain: finalRainGain,
    hillRainPan,
    urbanTrafficGain,
    urbanTrafficPan,
    cicadaBirdsGain: finalCicadaGain,
    mountainWindEchoGain: finalMountainEchoGain,
    wiperCadenceSec,
  };
}
