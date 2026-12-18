import { fbmNoise2D, PreferenceDimension } from './mathModels';

export type WorldDiscoveryKind =
  | 'apple_orchard'
  | 'apple_stall'
  | 'mist_bank'
  | 'monkey_troop'
  | 'viewpoint_sunset'
  | 'dhaba_tea';

export interface WorldDiscoveryEvent {
  id: string;
  kind: WorldDiscoveryKind;
  icon: string;
  title: string;
  subtitle: string;
  segmentId: string;
  t: number;
  minElevationM: number;
  traitDimension: PreferenceDimension;
  dewBoost: number;
  recommendedSpeedKmh: number;
}

export const STATIC_DISCOVERY_EVENTS: WorldDiscoveryEvent[] = [
  {
    id: 'evt_murthal_dhaba',
    kind: 'dhaba_tea',
    icon: '☕',
    title: 'Haryana Highway Dhaba',
    subtitle: 'Fresh tandoori paratha & kulhad chai pull-off along plains',
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.48,
    minElevationM: 210,
    traitDimension: 'discovery',
    dewBoost: 0,
    recommendedSpeedKmh: 75,
  },
  {
    id: 'evt_pinjore_gardens',
    kind: 'viewpoint_sunset',
    icon: '🌿',
    title: 'Pinjore Foothills & Shivalik Wall',
    subtitle: 'Sandstone terraces rise sharply ahead toward Parwanoo NH-5',
    segmentId: 'pinjore_nh5',
    t: 0.48,
    minElevationM: 340,
    traitDimension: 'scenic',
    dewBoost: 0.08,
    recommendedSpeedKmh: 70,
  },
  {
    id: 'evt_dharampur_dhaba',
    kind: 'dhaba_tea',
    icon: '🫖',
    title: 'Giani Da Dhaba · Dharampur',
    subtitle: 'Crisp 14°C mountain air & steaming ginger tea beside NH-5',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.65,
    minElevationM: 950,
    traitDimension: 'discovery',
    dewBoost: 0.16,
    recommendedSpeedKmh: 55,
  },
  {
    id: 'evt_kumarhatti_apples',
    kind: 'apple_orchard',
    icon: '🍎',
    title: 'Dharampur–Kumarhatti Apple Terrace',
    subtitle: 'Red Himachali apples glistening with morning dew on pine slopes',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.80,
    minElevationM: 1050,
    traitDimension: 'atmosphere',
    dewBoost: 0.25,
    recommendedSpeedKmh: 52,
  },
  {
    id: 'evt_sanawar_orchard_stall',
    kind: 'apple_stall',
    icon: '🧺',
    title: 'Sanawar Orchard Fruit Stall',
    subtitle: 'Hand-picked Royal Gala crates & fresh pine breeze along bends',
    segmentId: 'kasauli_old_mall',
    t: 0.34,
    minElevationM: 1300,
    traitDimension: 'discovery',
    dewBoost: 0.30,
    recommendedSpeedKmh: 40,
  },
  {
    id: 'evt_kasauli_mist_bank',
    kind: 'mist_bank',
    icon: '🌫️',
    title: 'Kasauli Deodar Mist Bank',
    subtitle: 'Cool valley clouds & fine dew droplets condensing on windshield',
    segmentId: 'kasauli_old_mall',
    t: 0.64,
    minElevationM: 1500,
    traitDimension: 'atmosphere',
    dewBoost: 0.45,
    recommendedSpeedKmh: 36,
  },
  {
    id: 'evt_kasauli_monkeys',
    kind: 'monkey_troop',
    icon: '🐒',
    title: 'Hill Parapet Macaque Troop',
    subtitle: 'Slow gently around blind bend — locals sharing ridge ledge',
    segmentId: 'kasauli_old_mall',
    t: 0.78,
    minElevationM: 1620,
    traitDimension: 'challenge',
    dewBoost: 0.32,
    recommendedSpeedKmh: 32,
  },
  {
    id: 'evt_kasauli_sunset_ridge',
    kind: 'viewpoint_sunset',
    icon: '🏔️',
    title: 'Kasauli Sunset Ridge (1,820 m)',
    subtitle: 'Panoramic Sutlej & Chandigarh plains horizon below cedar pines',
    segmentId: 'kasauli_old_mall',
    t: 0.92,
    minElevationM: 1750,
    traitDimension: 'scenic',
    dewBoost: 0.38,
    recommendedSpeedKmh: 35,
  },
  {
    id: 'evt_barog_orchards',
    kind: 'apple_orchard',
    icon: '🍎',
    title: 'Barog–Solan NH-5 Apple Groves',
    subtitle: 'Terraced orchards & cool mist clinging to pine gullies',
    segmentId: 'nh5_narkanda',
    t: 0.28,
    minElevationM: 1350,
    traitDimension: 'atmosphere',
    dewBoost: 0.32,
    recommendedSpeedKmh: 50,
  },
  {
    id: 'evt_narkanda_orchards',
    kind: 'apple_stall',
    icon: '🍏',
    title: 'Shimla–Narkanda Alpine Harvest',
    subtitle: 'High-altitude apple crates at 2,600+ m beneath deodar spires',
    segmentId: 'nh5_narkanda',
    t: 0.84,
    minElevationM: 2100,
    traitDimension: 'discovery',
    dewBoost: 0.40,
    recommendedSpeedKmh: 45,
  },
];

export function evaluateActiveWorldEvent(
  segmentId: string,
  t: number,
  elevationM: number,
  lat: number,
  lon: number,
  dismissedIds: ReadonlySet<string> = new Set()
): WorldDiscoveryEvent | null {
  let best: WorldDiscoveryEvent | null = null;
  let bestDist = Infinity;

  for (const evt of STATIC_DISCOVERY_EVENTS) {
    if (evt.segmentId !== segmentId || dismissedIds.has(evt.id)) continue;
    if (elevationM < evt.minElevationM) continue;
    const d = Math.abs(t - evt.t);
    if (d <= 0.085 && d < bestDist) {
      bestDist = d;
      best = evt;
    }
  }
  if (best) return best;

  // Procedural Perlin FBM Apple Orchard / Mist discovery anywhere above 1,080m in Himachal hills
  if (elevationM >= 1080) {
    const noise = fbmNoise2D(lat * 42.0, lon * 42.0, 3);
    if (noise > 0.34) {
      const bucket = Math.floor(t * 10);
      const id = `proc_orchard_${segmentId}_${bucket}`;
      if (!dismissedIds.has(id)) {
        return {
          id,
          kind: 'apple_orchard',
          icon: '🍎',
          title: 'Wild Terraced Apple Grove',
          subtitle: `Auto-generated Himachali apple trees & crisp dew at ${Math.round(elevationM)} m`,
          segmentId,
          t,
          minElevationM: 1080,
          traitDimension: 'discovery',
          dewBoost: 0.24,
          recommendedSpeedKmh: 45,
        };
      }
    }
  }

  return null;
}

export function computeWindshieldDewIntensity(
  elevationM: number,
  visibilityMeters: number,
  isRaining: boolean,
  eventDewBoost = 0
): number {
  if (isRaining) return 0; // active raindrops handle monsoon glass
  const altDew = elevationM > 950 ? Math.min(0.45, (elevationM - 950) / 1400) : 0;
  const mistDew =
    visibilityMeters < 900 ? Math.min(0.45, ((900 - visibilityMeters) / 900) * 0.45) : 0;
  return Math.max(0, Math.min(0.95, altDew + mistDew + eventDewBoost * 0.45));
}
