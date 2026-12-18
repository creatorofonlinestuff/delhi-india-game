import { WeatherMode } from '../sim/vehiclePhysics';
import type { PanBiomeWeights } from './panNorthIndiaRoute';

export type BiomeId =
  | 'haryana_arid_plains'
  | 'delhi_ncr_urban'
  | 'chandigarh_garden_city'
  | 'shivalik_foothills'
  | 'himachal_pine_forest'
  | 'uttarakhand_sal_valley'
  | 'narkanda_alpine_orchard'
  | 'aravalli_desert'
  | 'high_himalaya';

export interface SeasonalBiomePalette {
  groundBaseHex: number;
  groundSecondaryHex: number;
  foliagePrimaryHex: number;
  foliageSecondaryHex: number;
  shrubHex: number;
  rockHex: number;
  treeDensity: number;
  pineRatio: number;
  aridScrubRatio: number;
}

export interface TerrainLayerWeights {
  aridSoil: number;
  farmlandCrop: number;
  lushGrass: number;
  pineForestFloor: number;
  sandstoneRock: number;
}

export interface PanTerrainLayerWeights {
  urban: number;
  plains: number;
  aravalli_desert: number;
  shivalik_foothills: number;
  high_himalaya: number;
  sandstoneRock: number;
  snowline: number;
}

export type FloraSpeciesId =
  | 'kikar'
  | 'neem'
  | 'eucalyptus'
  | 'banyan'
  | 'peepal'
  | 'ashoka'
  | 'amaltas'
  | 'pink_blossom'
  | 'sal'
  | 'chir_pine'
  | 'deodar';

export interface BiomeFloraProfile {
  pineAllowed: boolean;
  speciesWeights: Array<{ species: FloraSpeciesId; weight: number }>;
}

const SEASONAL_MODIFIERS: Record<
  WeatherMode,
  {
    aridWarmth: number;
    greenVibrancy: number;
    mistTint: number;
  }
> = {
  auto: { aridWarmth: 0.88, greenVibrancy: 1.0, mistTint: 0.05 },
  summer: { aridWarmth: 1.0, greenVibrancy: 0.88, mistTint: 0.0 },
  monsoon: { aridWarmth: 0.45, greenVibrancy: 1.18, mistTint: 0.08 },
  golden: { aridWarmth: 0.92, greenVibrancy: 0.96, mistTint: 0.04 },
  winter: { aridWarmth: 0.78, greenVibrancy: 0.82, mistTint: 0.16 },
  live: { aridWarmth: 0.85, greenVibrancy: 1.0, mistTint: 0.06 },
};

/**
 * Classifies any world coordinate (x, z) and elevation y into a distinct North-Indian ecological biome.
 */
export function classifyBiomeAt(x: number, z: number, elevationY: number): BiomeId {
  // Uttarakhand Dehradun / Rajaji Sal forest & Mussoorie foothills (East of Yamuna/NH-44 corridor)
  if (x > 260 && z < -4200 && z > -14200) {
    return 'uttarakhand_sal_valley';
  }

  // Narkanda / Kufri high alpine apple orchards & cedar ridges (far north beyond Tata Myst)
  if (z <= -21150 || elevationY >= 305) {
    return 'narkanda_alpine_orchard';
  }

  // Himachal dense Chir & Deodar pine forest massif (>= 800m ASL: Dharampur -> Kumarhatti -> Kasauli)
  if (z <= -18450 || elevationY >= 78) {
    return 'himachal_pine_forest';
  }

  // Shivalik foothills transition (< 800m ASL: Pinjore -> Parwanoo lower scrub/broadleaf)
  if (z <= -16960 || elevationY >= 24) {
    return 'shivalik_foothills';
  }

  // Chandigarh Le Corbusier Planned Garden City Sector Grid (x < -250, z in [-16960, -15750])
  if (z <= -15750 && z > -16960 && x < -250) {
    return 'chandigarh_garden_city';
  }

  // Delhi / Gurugram Urban NCR Ring
  if (z >= -4100) {
    return 'delhi_ncr_urban';
  }

  // Vast Haryana & Punjab Alluvial Agricultural & Arid Scrub Plains (KMP, NE-5, NH-152D, GT Rd)
  return 'haryana_arid_plains';
}

/**
 * Returns realistic seasonal colors and vegetation density rules for a given biome and weather season.
 * Pines are strictly zeroed out outside >= 800m Himalayan elevation zones.
 */
export function getBiomeSeasonalPalette(
  biome: BiomeId,
  weather: WeatherMode = 'summer'
): SeasonalBiomePalette {
  const mod = SEASONAL_MODIFIERS[weather] ?? SEASONAL_MODIFIERS.summer;

  switch (biome) {
    case 'haryana_arid_plains':
      return {
        groundBaseHex: mod.aridWarmth > 0.7 ? 0x9b8c60 : 0x747d4d,
        groundSecondaryHex: mod.aridWarmth > 0.7 ? 0xb49f6d : 0x8a8c57,
        foliagePrimaryHex: mod.aridWarmth > 0.7 ? 0x6b7741 : 0x4f6d3a,
        foliageSecondaryHex: 0x8a8752,
        shrubHex: mod.aridWarmth > 0.7 ? 0x9c8e58 : 0x5c743c,
        rockHex: 0x9a8b6c,
        treeDensity: 0.28,
        pineRatio: 0.0,
        aridScrubRatio: 0.85,
      };
    case 'delhi_ncr_urban':
      return {
        groundBaseHex: 0x7a7e5c,
        groundSecondaryHex: 0x5b6b47,
        foliagePrimaryHex: 0x456b38,
        foliageSecondaryHex: 0x5d7d47,
        shrubHex: 0x3b6634,
        rockHex: 0x827c72,
        treeDensity: 0.54,
        pineRatio: 0.0,
        aridScrubRatio: 0.35,
      };
    case 'chandigarh_garden_city':
      return {
        groundBaseHex: mod.greenVibrancy > 1.0 ? 0x2f6b31 : 0x3b7236,
        groundSecondaryHex: 0x4d8242,
        foliagePrimaryHex: 0x2a6630,
        foliageSecondaryHex: 0xf472b6, // Pink Bougainvillea / Kachnar / Amaltas blooms
        shrubHex: 0x275e2c,
        rockHex: 0x9c6644, // Chandigarh sandstone & béton brut
        treeDensity: 1.05,
        pineRatio: 0.0,
        aridScrubRatio: 0.0,
      };
    case 'shivalik_foothills':
      return {
        groundBaseHex: mod.greenVibrancy > 1.0 ? 0x2e5e32 : 0x3f6739,
        groundSecondaryHex: 0x6d6953,
        foliagePrimaryHex: 0x356936,
        foliageSecondaryHex: 0x567d41,
        shrubHex: 0x3e6a35,
        rockHex: 0x7f7562,
        treeDensity: 0.88,
        pineRatio: 0.0, // Zero pines below 800m ASL: Sal, Khair, Neem & Bamboo scrub
        aridScrubRatio: 0.18,
      };
    case 'himachal_pine_forest':
      return {
        groundBaseHex: mod.greenVibrancy > 1.0 ? 0x1d4727 : 0x27502d,
        groundSecondaryHex: 0x5c5342, // Pine needle duff & sandstone
        foliagePrimaryHex: mod.mistTint > 0.12 ? 0x1b4228 : 0x214f2c,
        foliageSecondaryHex: 0x366537,
        shrubHex: 0x2e592f,
        rockHex: 0x787062,
        treeDensity: 1.35,
        pineRatio: 0.92,
        aridScrubRatio: 0.02,
      };
    case 'uttarakhand_sal_valley':
      return {
        groundBaseHex: mod.greenVibrancy > 1.0 ? 0x21572c : 0x2d6435,
        groundSecondaryHex: 0x467342,
        foliagePrimaryHex: 0x23592d,
        foliageSecondaryHex: 0x3f753d,
        shrubHex: 0x2c6334,
        rockHex: 0x766d5e,
        treeDensity: 1.25,
        pineRatio: 0.0, // Pure Sal & Teak broadleaf canopy below 800m
        aridScrubRatio: 0.05,
      };
    case 'narkanda_alpine_orchard':
      return {
        groundBaseHex: mod.mistTint > 0.12 ? 0x284b31 : 0x2f5a34,
        groundSecondaryHex: 0x6c685a,
        foliagePrimaryHex: 0x183d24,
        foliageSecondaryHex: 0x496d3f, // Apple orchards & alpine cedar
        shrubHex: 0x345c34,
        rockHex: 0x857f74,
        treeDensity: 1.4,
        pineRatio: 0.86,
        aridScrubRatio: 0.0,
      };
    case 'aravalli_desert':
      return {
        groundBaseHex: mod.aridWarmth > 0.7 ? 0xb86b3d : 0x9c613b,
        groundSecondaryHex: 0xc99c5e,
        foliagePrimaryHex: 0x6c6d36,
        foliageSecondaryHex: 0x8a7d43,
        shrubHex: 0x8f7a44,
        rockHex: 0xa15a39,
        treeDensity: 0.24,
        pineRatio: 0.0,
        aridScrubRatio: 0.92,
      };
    case 'high_himalaya':
      return {
        groundBaseHex: 0x4b555a,
        groundSecondaryHex: 0x707880,
        foliagePrimaryHex: 0x183a24,
        foliageSecondaryHex: 0x2c4e33,
        shrubHex: 0x325135,
        rockHex: 0x5e646e,
        treeDensity: 0.95,
        pineRatio: 0.94,
        aridScrubRatio: 0.0,
      };
  }
}

/**
 * Strictly enforces elevation-based regional flora zoning:
 * - Haryana plains: Kikar (Acacia), Neem, Eucalyptus
 * - Chandigarh urban grid: Banyan, Peepal, Ashoka, Amaltas, Pink Blossom (zero pines)
 * - Shivalik foothills (< 800m ASL): Sal, Neem, Banyan (zero pines)
 * - Kasauli / Himachal (>= 800m ASL): Chir Pine (Pinus roxburghii) & Deodar
 */
export function getBiomeFloraProfile(
  biome: BiomeId,
  elevationM: number
): BiomeFloraProfile {
  const isMountainZone =
    elevationM >= 800 &&
    (biome === 'himachal_pine_forest' ||
      biome === 'narkanda_alpine_orchard' ||
      biome === 'high_himalaya');

  if (isMountainZone || elevationM >= 800) {
    return {
      pineAllowed: true,
      speciesWeights: [
        { species: 'chir_pine', weight: 0.62 },
        { species: 'deodar', weight: 0.34 },
        { species: 'sal', weight: 0.04 },
      ],
    };
  }

  if (biome === 'chandigarh_garden_city') {
    return {
      pineAllowed: false,
      speciesWeights: [
        { species: 'banyan', weight: 0.25 },
        { species: 'peepal', weight: 0.24 },
        { species: 'ashoka', weight: 0.24 },
        { species: 'amaltas', weight: 0.15 },
        { species: 'pink_blossom', weight: 0.12 },
      ],
    };
  }

  if (biome === 'shivalik_foothills' || biome === 'uttarakhand_sal_valley') {
    return {
      pineAllowed: false,
      speciesWeights: [
        { species: 'sal', weight: 0.48 },
        { species: 'neem', weight: 0.22 },
        { species: 'kikar', weight: 0.18 },
        { species: 'banyan', weight: 0.12 },
      ],
    };
  }

  // Haryana Plains & Delhi NCR urban ring
  return {
    pineAllowed: false,
    speciesWeights: [
      { species: 'kikar', weight: 0.42 },
      { species: 'neem', weight: 0.32 },
      { species: 'eucalyptus', weight: 0.26 },
    ],
  };
}

/**
 * Computes normalized multi-layered surface texture weights [0..1] for procedural terrain blending.
 */
export function computeTerrainLayerWeights(
  x: number,
  z: number,
  elevationY: number,
  slope: number
): TerrainLayerWeights {
  const biome = classifyBiomeAt(x, z, elevationY);

  // Steep terrain angles expose Shivalik sedimentary sandstone & slate cliffs
  const rockRaw = Math.max(0, Math.min(1, (slope - 0.34) / 0.42));

  let aridSoil = 0;
  let farmlandCrop = 0;
  let lushGrass = 0;
  let pineForestFloor = 0;

  if (biome === 'haryana_arid_plains') {
    const patch = 0.5 + 0.5 * Math.sin(x * 0.0045 + z * 0.0031);
    aridSoil = 0.42 + 0.35 * patch;
    farmlandCrop = 1 - aridSoil * 0.6;
  } else if (biome === 'delhi_ncr_urban') {
    aridSoil = 0.48;
    farmlandCrop = 0.32;
    lushGrass = 0.2;
  } else if (biome === 'chandigarh_garden_city') {
    lushGrass = 0.88;
    farmlandCrop = 0.12;
  } else if (biome === 'shivalik_foothills') {
    lushGrass = 0.72;
    aridSoil = 0.28;
  } else if (biome === 'uttarakhand_sal_valley') {
    lushGrass = 0.85;
    farmlandCrop = 0.15;
  } else if (biome === 'himachal_pine_forest' || biome === 'narkanda_alpine_orchard' || biome === 'high_himalaya') {
    pineForestFloor = 0.72;
    lushGrass = 0.28;
  } else if (biome === 'aravalli_desert') {
    aridSoil = 0.84;
    farmlandCrop = 0.16;
  }

  const nonRockScale = Math.max(0, 1 - rockRaw);
  const sum = aridSoil + farmlandCrop + lushGrass + pineForestFloor || 1;

  return {
    aridSoil: (aridSoil / sum) * nonRockScale,
    farmlandCrop: (farmlandCrop / sum) * nonRockScale,
    lushGrass: (lushGrass / sum) * nonRockScale,
    pineForestFloor: (pineForestFloor / sum) * nonRockScale,
    sandstoneRock: rockRaw,
  };
}

/**
 * Evaluates continuous normalized 5-biome + rock + snowline splatting weights from interpolated route mix.
 */
export function computeBiomeLayerWeightsFromMix(
  weights: PanBiomeWeights,
  x: number,
  z: number,
  elevationM: number,
  slope: number
): PanTerrainLayerWeights {
  const rockRaw = Math.max(0, Math.min(1, (slope - 0.34) / 0.44));
  const snowRaw =
    elevationM > 2200
      ? Math.max(0, Math.min(0.92, ((elevationM - 2200) / 1150) * (1 - Math.min(0.6, slope * 0.45))))
      : 0;
  const fieldBand = 0.82 + 0.18 * Math.sin(x * 0.0035 + z * 0.0028);

  const rawSum =
    weights.urban +
      weights.plains * fieldBand +
      weights.aravalli_desert +
      weights.shivalik_foothills +
      weights.high_himalaya || 1;

  const surfaceScale = Math.max(0, 1 - Math.min(0.95, rockRaw * 0.82 + snowRaw * 0.65));

  return {
    urban: (weights.urban / rawSum) * surfaceScale,
    plains: ((weights.plains * fieldBand) / rawSum) * surfaceScale,
    aravalli_desert: (weights.aravalli_desert / rawSum) * surfaceScale,
    shivalik_foothills: (weights.shivalik_foothills / rawSum) * surfaceScale,
    high_himalaya: (weights.high_himalaya / rawSum) * surfaceScale,
    sandstoneRock: rockRaw * (1 - snowRaw * 0.5),
    snowline: snowRaw,
  };
}

