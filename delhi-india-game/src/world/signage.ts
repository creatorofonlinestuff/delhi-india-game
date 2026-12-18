import * as THREE from 'three';
import {
  createMilestoneTexture,
  createSignTexture,
  MaterialLibrary,
} from './materials';
import {
  createCantileverSign,
  createHighwaySign,
  createSpeedLimitSign,
  createTrussGantryFrame,
  makeSingleSidedSignMaterials,
} from './models';
import {
  computeRouteCumulativeKm,
  RoadSegmentRuntime,
  RouteNetwork,
} from './routeGraph';

export type ProceduralSignKind =
  | 'exit_gantry'
  | 'distance_board'
  | 'cantilever'
  | 'sector_board'
  | 'speed_limit'
  | 'milestone';

export interface ProceduralSignSpec {
  id: string;
  segmentId: string;
  t: number;
  kind: ProceduralSignKind;
  shield: string;
  title: string;
  subtitle: string;
  exitTab?: string;
  bgHex?: string;
  topBandHex?: string;
  nextTown?: string;
  nextKm?: number;
  kmFromStart: number;
  speedLimitKmh?: number;
  facing?: 1 | -1;
  destinations?: Array<{ arrow: string; place: string; km: string }>;
}

const SEGMENT_ROUTE_CODE: Record<string, string> = {
  spr_gurugram: 'SPR-GGN',
  dwarka_expy: 'NH-248BB',
  uer_ii: 'NH-344M',
  kgp_uttarakhand: 'NE-2 KGP',
  uer_nh9_connector: 'NH-9 LINK',
  nh9_to_kmp: 'KMP WPE',
  delhi_katra_spur: 'NE-5',
  gt_road_north: 'NH-44',
  delhi_katra_trans_haryana: 'NE-5 / 152D',
  trans_haryana_north: 'NH-152D',
  nh152_saha_road: 'NH-152',
  chandigarh_dakshin_marg: 'CHD-DAKSHIN',
  chandigarh_himalaya_marg: 'CHD-HIMALAYA',
  chandigarh_jan_marg: 'CHD-JAN MARG',
  chandigarh_madhya_marg: 'CHD-MADHYA',
  zirakpur_chd_border: 'PR-7 / NH-5',
  pinjore_nh5: 'NH-5 PINJORE',
  pinjore_parwanoo_bypass_ramp: 'EXIT 4 · NH-5',
  himalayan_expy_dharampur: 'NH-5 HP',
  kasauli_old_mall: 'KSL-MALL',
  kumarhatti_nahan_joharji: 'NH-907A',
  joharji_tata_myst: 'KSL-MYST',
  nh5_narkanda: 'NH-5 SHIMLA',
  uttarakhand_dehradun: 'NE-3 DEH',
};

const EXIT_SPECS: Record<
  string,
  {
    exitTab: string;
    t: number;
    shield: string;
    title: string;
    subtitle: string;
    destinations: Array<{ arrow: string; place: string; km: string }>;
  }
> = {
  uer_ii: {
    exitTab: 'EXIT 4',
    t: 0.78,
    shield: 'NH-344M',
    title: 'Exit 4 · UER II / KGP Split',
    subtitle: 'Keep Left for NH-9 / KMP · Take Exit 4 for UER II / KGP',
    destinations: [
      { arrow: '↑', place: 'NH-9 → KMP → DELHI–KATRA', km: '12 km' },
      { arrow: '→', place: 'UER II / KGP / DEHRADUN CORRIDOR', km: 'EXIT 4' },
    ],
  },
  nh9_to_kmp: {
    exitTab: 'EXIT E-09',
    t: 0.78,
    shield: 'KMP / NE-5',
    title: 'Bharatmala Interchange',
    subtitle: 'Left: NE-5 · Straight: 152D · Right: GT Rd',
    destinations: [
      { arrow: '←', place: 'DELHI–AMRITSAR–KATRA (NE-5)', km: 'EXIT 09A' },
      { arrow: '↑', place: 'TRANS-HARYANA 152D → ZIRAKPUR', km: '230 km' },
      { arrow: '→', place: 'GT ROAD (NH-44) PANIPAT', km: 'EXIT 09B' },
    ],
  },
  gt_road_north: {
    exitTab: 'EXIT E-18',
    t: 0.84,
    shield: 'NH-44',
    title: 'Ambala Cantt Flyover · CHD Exit',
    subtitle: 'Ambala Cantt Flyover · Left: Chandigarh Sec 17 · Straight: Zirakpur',
    destinations: [
      { arrow: '←', place: 'CHANDIGARH DAKSHIN MARG → SEC 17', km: '14 km' },
      { arrow: '↑', place: 'ZIRAKPUR → NH-5 KASAULI', km: '16 km' },
    ],
  },
  nh152_saha_road: {
    exitTab: 'EXIT E-21',
    t: 0.80,
    shield: 'NH-152',
    title: 'Chandigarh Entry Ramp',
    subtitle: 'Left onto Dakshin Marg → Tribune Chowk & Sec 17',
    destinations: [
      { arrow: '←', place: 'CHANDIGARH (DAKSHIN MARG / SEC 17)', km: 'EXIT 21A' },
      { arrow: '↑', place: 'ZIRAKPUR BYPASS → NH-5', km: '16 km' },
    ],
  },
  zirakpur_chd_border: {
    exitTab: 'EXIT ZRK-01',
    t: 0.40,
    shield: 'PR-7 / NH-7',
    title: 'Zirakpur Elevated Corridor',
    subtitle: 'Grade-Separated Interchange · Straight: Pinjore–Parwanoo NH-5',
    destinations: [
      { arrow: '↑', place: 'PINJORE · PARWANOO · KASAULI (NH-5)', km: '14 km' },
      { arrow: '←', place: 'CHANDIGARH · PANCHKULA SECTOR GRID', km: 'EXIT' },
    ],
  },
  chandigarh_dakshin_marg: {
    exitTab: 'EXIT CHD-02',
    t: 0.78,
    shield: 'KISAN BHAWAN',
    title: 'Sector 35B / 22C Interchange',
    subtitle: 'Straight: Himalaya Marg Sec 17 · Right: Madhya Marg',
    destinations: [
      { arrow: '↑', place: 'HIMALAYA MARG → SECTOR 17 PIAZZA', km: '7 km' },
      { arrow: '→', place: 'MADHYA MARG → TRANSPORT CHOWK / NH-5', km: '8.5 km' },
    ],
  },
  pinjore_nh5: {
    exitTab: 'EXIT 4',
    t: 0.80,
    shield: 'NH-5',
    title: 'Pinjore–Parwanoo Bypass',
    subtitle: 'Keep Left for NH-5 · Right: Exit 4 Trumpet Flyover',
    destinations: [
      { arrow: '↑', place: 'PARWANOO · DHARAMPUR · KASAULI (NH-5)', km: 'EXIT 4' },
      { arrow: '→', place: 'BYPASS TRUMPET FLYOVER → HIMACHAL', km: '2.2 km' },
    ],
  },
  himalayan_expy_dharampur: {
    exitTab: 'EXIT H-07',
    t: 0.84,
    shield: 'NH-5 / 907A',
    title: 'Kumarhatti Split',
    subtitle: 'Right Turn onto Nahan Rd → Tata Myst, Kasauli',
    destinations: [
      { arrow: '→', place: 'NAHAN RD → JOHARJI → TATA MYST', km: '18.5 km' },
      { arrow: '←', place: 'OLD KASAULI RIDGE RD', km: '9 km' },
    ],
  },
};

function getNextMajorCity(
  seg: RoadSegmentRuntime,
  t: number,
  kmHere: number
): { place: string; remainingKm: number; secondaryPlace: string; secondaryKm: number } {
  const kasauliRem = Math.max(1, Math.round(400.0 - kmHere));
  const zirakpurRem = Math.max(1, Math.round(331 - kmHere));
  const chdRem = Math.max(1, Math.round(343 - kmHere));

  if (seg.id === 'uttarakhand_dehradun') {
    const dehRem = Math.max(6, Math.round((1 - t) * seg.realKm));
    return {
      place: 'DEHRADUN · RISHIKESH',
      remainingKm: dehRem,
      secondaryPlace: 'MUSSOORIE FOOTHILLS',
      secondaryKm: dehRem + 28,
    };
  }
  if (seg.id === 'kgp_uttarakhand') {
    return {
      place: 'DEHRADUN · RISHIKESH',
      remainingKm: Math.max(22, Math.round(168 - seg.realKm * t)),
      secondaryPlace: 'ZIRAKPUR · CHANDIGARH',
      secondaryKm: Math.max(8, Math.round(seg.realKm * (1 - t) + 16)),
    };
  }
  if (seg.id === 'delhi_katra_spur') {
    return {
      place: 'KATRA · AMRITSAR (NE-5)',
      remainingKm: Math.max(380, Math.round(520 - seg.realKm * t)),
      secondaryPlace: 'ZIRAKPUR · CHANDIGARH',
      secondaryKm: chdRem,
    };
  }
  if (seg.id === 'gt_road_north') {
    const ambalaKm = Math.max(4, Math.round((1 - t) * seg.realKm));
    return {
      place: 'AMBALA · ZIRAKPUR',
      remainingKm: ambalaKm,
      secondaryPlace: 'CHANDIGARH · TATA MYST',
      secondaryKm: kasauliRem,
    };
  }
  if (seg.id.startsWith('chandigarh_')) {
    return {
      place: 'SECTOR 17 · SUKHNA · NH-5',
      remainingKm: Math.max(2, Math.round((1 - t) * seg.realKm + 4)),
      secondaryPlace: 'KASAULI · TATA MYST',
      secondaryKm: kasauliRem,
    };
  }
  if (seg.id === 'nh5_narkanda') {
    const narkandaRem = Math.max(4, Math.round((1 - t) * seg.realKm));
    return {
      place: 'KUFRI · NARKANDA (NH-5)',
      remainingKm: narkandaRem,
      secondaryPlace: 'SHIMLA · HATU PEAK',
      secondaryKm: Math.max(2, narkandaRem + 6),
    };
  }
  if (
    seg.id === 'pinjore_nh5' ||
    seg.id === 'himalayan_expy_dharampur' ||
    seg.id === 'kumarhatti_nahan_joharji' ||
    seg.id === 'kasauli_old_mall' ||
    seg.id === 'joharji_tata_myst'
  ) {
    return {
      place: 'KASAULI · TATA MYST',
      remainingKm: kasauliRem,
      secondaryPlace: 'SHIMLA · NARKANDA (NH-5)',
      secondaryKm: Math.max(12, Math.round(86 - seg.realKm * t * 0.5)),
    };
  }
  if (kmHere < 330) {
    return {
      place: 'ZIRAKPUR · CHANDIGARH',
      remainingKm: zirakpurRem < 40 ? zirakpurRem : chdRem,
      secondaryPlace: 'TATA MYST · KASAULI (NH-5)',
      secondaryKm: kasauliRem,
    };
  }
  return {
    place: 'PARWANOO · KASAULI',
    remainingKm: kasauliRem,
    secondaryPlace: 'DHARAMPUR · SHIMLA (NH-5)',
    secondaryKm: Math.max(4, Math.round(375 - kmHere)),
  };
}

/**
 * Generates deterministic, realistic NHAI / IRC:67 procedural highway signage across all corridors.
 */
export function computeProceduralSigns(network: RouteNetwork): ProceduralSignSpec[] {
  const specs: ProceduralSignSpec[] = [];

  for (const seg of network.segmentList) {
    const code = SEGMENT_ROUTE_CODE[seg.id] ?? 'NHAI';
    const isHill = seg.roadClass === 'hill_nahan' || seg.roadClass === 'hill_myst';
    const isExpy = seg.roadClass === 'expressway';
    const topBandHex = isExpy
      ? '#065f46' // Indian green expressway milestone top
      : isHill
        ? '#c2410c' // Himachal hill highway orange/ochre milestone top
        : '#facc15'; // Classic National Highway yellow top

    // 1. Entry & mid-segment progressive IRC:67 Speed Limit signs
    specs.push({
      id: `${seg.id}_spd_entry`,
      segmentId: seg.id,
      t: Math.min(0.14, 48 / Math.max(100, seg.worldLength)),
      kind: 'speed_limit',
      shield: code,
      title: `SPEED LIMIT ${seg.speedLimitKmh}`,
      subtitle: seg.name,
      kmFromStart: computeRouteCumulativeKm(seg.id, 0.08),
      speedLimitKmh: seg.speedLimitKmh,
    });

    if (seg.worldLength > 880) {
      specs.push({
        id: `${seg.id}_spd_mid`,
        segmentId: seg.id,
        t: 0.54,
        kind: 'speed_limit',
        shield: code,
        title: `SPEED LIMIT ${seg.speedLimitKmh}`,
        subtitle: seg.name,
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.54),
        speedLimitKmh: seg.speedLimitKmh,
      });
    }

    // 2. NHAI Distance Confirmation Gantries (computed remaining km per highway stretch)
    const distTs =
      seg.worldLength > 2600
        ? [0.22, 0.50, 0.72]
        : seg.worldLength > 1100
          ? [0.46]
          : [];

    for (const dt of distTs) {
      // Skip if very close to manual segment signs
      if (seg.signs.some((s) => Math.abs(s.t - dt) < 0.07)) continue;
      const kmHere = computeRouteCumulativeKm(seg.id, dt);
      const city = getNextMajorCity(seg, dt, kmHere);
      specs.push({
        id: `${seg.id}_dist_${Math.round(dt * 100)}`,
        segmentId: seg.id,
        t: dt,
        kind: 'distance_board',
        shield: code,
        title: `${code} · KM ${Math.round(kmHere)}`,
        subtitle: `${seg.speedLimitKmh} KM/H CORRIDOR · NHAI`,
        bgHex: '#0b4ea2',
        kmFromStart: kmHere,
        destinations: [
          { arrow: '↑', place: city.place, km: `${city.remainingKm} km` },
          { arrow: '↑', place: city.secondaryPlace, km: `${city.secondaryKm} km` },
        ],
      });
    }

    // 3. Exit Identifier 3D Truss Gantries ahead of junction splits (NHAI Royal Blue)
    const exitDef = EXIT_SPECS[seg.id];
    if (exitDef) {
      specs.push({
        id: `${seg.id}_exit`,
        segmentId: seg.id,
        t: exitDef.t,
        kind: 'exit_gantry',
        shield: exitDef.shield,
        title: exitDef.title,
        subtitle: exitDef.subtitle,
        exitTab: exitDef.exitTab,
        bgHex: '#0b4ea2',
        kmFromStart: computeRouteCumulativeKm(seg.id, exitDef.t),
        destinations: exitDef.destinations,
      });
    }

    // 4. NHAI Kilometer Milestone Pillars along shoulder
    const milestoneStepMeters = seg.worldLength > 2000 ? 440 : 280;
    const count = Math.floor((seg.worldLength - 160) / milestoneStepMeters);
    for (let i = 1; i <= count; i++) {
      const mt = (i * milestoneStepMeters) / seg.worldLength;
      if (mt > 0.94) break;
      const kmHere = computeRouteCumulativeKm(seg.id, mt);
      const city = getNextMajorCity(seg, mt, kmHere);
      specs.push({
        id: `${seg.id}_ms_${i}`,
        segmentId: seg.id,
        t: mt,
        kind: 'milestone',
        shield: code,
        title: city.place.split('·')[0].trim(),
        subtitle: `${city.remainingKm} km`,
        topBandHex,
        nextTown: city.place.split('·')[0].trim(),
        nextKm: city.remainingKm,
        kmFromStart: kmHere,
      });
    }

    // 5. NHAI Blue Bilingual Hindi+English Signs matching real KMP / WPE & Chandigarh imagery
    if (seg.id === 'nh9_to_kmp') {
      const kmKmp = computeRouteCumulativeKm(seg.id, 0.36);
      const chdRemKmp = Math.max(120, Math.round(343 - kmKmp));
      specs.push({
        id: 'nh9_to_kmp_wpe_blue',
        segmentId: seg.id,
        t: 0.36,
        kind: 'distance_board',
        shield: 'WPE',
        exitTab: 'EXIT 2 Km',
        bgHex: '#0b4ea2',
        title: 'KMP Western Peripheral Expy',
        subtitle: 'रोहतक ROHTAK · दिल्ली-कटरा NE-5 · चंडीगढ़ CHANDIGARH',
        kmFromStart: kmKmp,
        destinations: [
          { arrow: '↖', place: 'मेट सिटी  MET CITY', km: 'EXIT 2 Km' },
          { arrow: '↑', place: 'रोहतक · दिल्ली-कटरा  NE-5', km: '42 km' },
          { arrow: '↑', place: 'NH-152D · चंडीगढ़  CHD', km: `${chdRemKmp} km` },
        ],
      });
    } else if (seg.id === 'delhi_katra_trans_haryana') {
      const kmNe5 = computeRouteCumulativeKm(seg.id, 0.36);
      const zrkRemNe5 = Math.max(18, Math.round(331 - kmNe5));
      const chdRemNe5 = Math.max(24, Math.round(343 - kmNe5));
      const kslRemNe5 = Math.max(40, Math.round(400 - kmNe5));
      specs.push({
        id: 'ne5_152d_blue_bilingual',
        segmentId: seg.id,
        t: 0.36,
        kind: 'distance_board',
        shield: 'NE-5 / 152D',
        bgHex: '#0b4ea2',
        title: 'Trans-Haryana · Northbound',
        subtitle: `ज़ीरकपुर ZIRAKPUR ${zrkRemNe5} · चंडीगढ़ CHANDIGARH ${chdRemNe5} · कसौली KASAULI ${kslRemNe5}`,
        kmFromStart: kmNe5,
        destinations: [
          { arrow: '↑', place: 'चंडीगढ़  CHANDIGARH', km: `${chdRemNe5} km` },
          { arrow: '↑', place: 'टाटा मिस्ट · कसौली  KASAULI', km: `${kslRemNe5} km` },
        ],
      });
    } else if (seg.id === 'dwarka_expy') {
      specs.push({
        id: 'dwarka_nh248bb_blue_board',
        segmentId: seg.id,
        t: 0.42,
        kind: 'distance_board',
        shield: 'NH 248BB',
        bgHex: '#0b4ea2',
        title: 'Dwarka Expressway · 8-Lane',
        subtitle: 'द्वारका DWARKA · IGI · दिल्ली UER-II',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.42),
        destinations: [
          { arrow: '↑', place: 'IGI AIRPORT · UER-II', km: '12 km' },
          { arrow: '↖', place: 'GURUGRAM SECTOR 102–113', km: 'EXIT' },
        ],
      });
    } else if (seg.id === 'chandigarh_dakshin_marg') {
      specs.push({
        id: 'chd_dakshin_blue_board',
        segmentId: seg.id,
        t: 0.46,
        kind: 'distance_board',
        shield: 'CHANDIGARH',
        bgHex: '#0b4ea2',
        title: 'The City Beautiful · Sector Grid',
        subtitle: 'सेक्टर 17 · सुखना झील · मध्य मार्ग',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.46),
        destinations: [
          { arrow: '↑', place: 'HIMALAYA MARG · SECTOR 17', km: '6 km' },
          { arrow: '↗', place: 'MADHYA MARG · NH-5 KASAULI', km: '8 km' },
        ],
      });
    } else if (seg.id === 'pinjore_nh5') {
      specs.push({
        id: 'pinjore_nh5_blue_board',
        segmentId: seg.id,
        t: 0.56,
        kind: 'distance_board',
        shield: 'NH-5',
        bgHex: '#0b4ea2',
        title: 'PINJORE GARDENS — PARWANOO',
        subtitle: 'पिंजौर गार्डन · परवाणू · कसौली',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.56),
        destinations: [
          { arrow: '↑', place: 'PARWANOO · TIMBER TRAIL', km: '10 km' },
          { arrow: '↖', place: 'YADAVINDRA GARDENS · KALKA', km: 'EXIT' },
        ],
      });
    } else if (seg.id === 'kumarhatti_nahan_joharji') {
      specs.push({
        id: 'kasauli_pwd_16km_blue',
        segmentId: seg.id,
        t: 0.14,
        kind: 'distance_board',
        shield: 'HP PWD',
        bgHex: '#0b4ea2',
        title: 'KUMARHATTI — NAHAN RD',
        subtitle: 'शिमला-सोलन · कसौली · जौहरजी',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.14),
        destinations: [
          { arrow: '↖', place: 'कसौली · जौहरजी', km: '16 किमी' },
          { arrow: '↑', place: 'KASAULI · TATA MYST', km: '16 KM' },
        ],
      });
    } else if (seg.id === 'joharji_tata_myst') {
      specs.push({
        id: 'joharji_tata_myst_blue',
        segmentId: seg.id,
        t: 0.25,
        kind: 'distance_board',
        shield: 'KASAULI',
        bgHex: '#0b4ea2',
        title: 'JOHARJI — TATA MYST',
        subtitle: 'कसौली · टाटा मिस्ट विला',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.25),
        destinations: [
          { arrow: '↑', place: 'टाटा मिस्ट  TATA MYST', km: '4.5 km' },
          { arrow: '↗', place: 'VALLEY CLUBHOUSE DECK', km: '1,560 M' },
        ],
      });
    }

    // 5b. Dedicated TOLL BOOTH AHEAD / Toll Gate 1 Km blue cantilever boards ahead of toll plazas
    for (const tollFeat of seg.features) {
      if (tollFeat.kind !== 'toll') continue;
      const warnT = Math.max(0.06, tollFeat.t - 0.085);
      specs.push({
        id: `${seg.id}_toll_warn_${tollFeat.id}`,
        segmentId: seg.id,
        t: warnT,
        kind: 'cantilever',
        shield: 'FASTag',
        exitTab: 'TOLL 1 KM',
        bgHex: '#0b4ea2',
        title: 'TOLL BOOTH AHEAD · धीरे चलें',
        subtitle: `${tollFeat.name.toUpperCase()} · REDUCE SPEED`,
        kmFromStart: computeRouteCumulativeKm(seg.id, warnT),
        destinations: [
          { arrow: '↑', place: 'FASTag LANES · ALL VEHICLES', km: '1 KM' },
          { arrow: '⚠', place: 'DRIVE SLOW · TOLL GATE AHEAD', km: '40 KM/H' },
        ],
      });
    }

    // 5c. Delhi–Katra NE-5 <-> Trans-Haryana NH-152D blue split & Chandigarh Sector boards
    if (seg.id === 'nh9_to_kmp') {
      specs.push({
        id: 'kmp_ne5_152d_cantilever',
        segmentId: seg.id,
        t: 0.90,
        kind: 'cantilever',
        shield: 'NE-5 / 152D',
        exitTab: 'INTERCHANGE',
        bgHex: '#0b4ea2',
        title: 'DELHI–KATRA (NE-5) ↔ TRANS-HARYANA (NH-152D)',
        subtitle: 'KMP से ज़ीरकपुर 230 किमी · चंडीगढ़ 242 किमी',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.90),
        destinations: [
          { arrow: '↖', place: 'DELHI–KATRA NE-5 · AMRITSAR', km: 'EXIT' },
          { arrow: '↑', place: 'ZIRAKPUR (230 km) · CHANDIGARH', km: '242 km' },
        ],
      });
    } else if (seg.id === 'pinjore_nh5' || seg.id === 'himalayan_expy_dharampur') {
      const greenT = seg.id === 'pinjore_nh5' ? 0.68 : 0.12;
      const kmHereGreen = computeRouteCumulativeKm(seg.id, greenT);
      const kasauliAheadKm = Math.max(4, Math.round(400 - kmHereGreen));
      const shimlaAheadKm = Math.max(44, Math.round(448 - kmHereGreen));
      specs.push({
        id: `${seg.id}_nh5_green_cantilever`,
        segmentId: seg.id,
        t: greenT,
        kind: 'cantilever',
        shield: 'NH-5',
        exitTab: seg.id === 'pinjore_nh5' ? 'BYPASS' : undefined,
        bgHex: '#06603b',
        title:
          seg.id === 'pinjore_nh5'
            ? 'PINJORE–PARWANOO BYPASS · NH-5'
            : 'HIMALAYAN EXPY · NH-5',
        subtitle: 'शिमला SHIMLA · सोलन SOLAN · कसौली KASAULI',
        kmFromStart: kmHereGreen,
        destinations: [
          { arrow: '↑', place: 'शिमला  Shimla · Solan', km: `${shimlaAheadKm} km` },
          { arrow: '↖', place: 'परवाणू · कसौली  Kasauli', km: `${kasauliAheadKm} km` },
        ],
      });
    } else if (seg.id === 'chandigarh_dakshin_marg') {
      specs.push(
        {
          id: 'chd_sector_20a_21d_board',
          segmentId: seg.id,
          t: 0.42,
          kind: 'sector_board',
          shield: 'SAROVAR PATH',
          bgHex: '#0b4ea2',
          title: 'SECTOR 20A / SECTOR 21D · SAROVAR PATH',
          subtitle: 'सेक्टर 20A · सेक्टर 21D · दक्खिन मार्ग CHANDIGARH',
          kmFromStart: computeRouteCumulativeKm(seg.id, 0.42),
          destinations: [
            { arrow: '←', place: 'SECTOR 20A · SAROVAR PATH', km: '0.3 km' },
            { arrow: '→', place: 'SECTOR 21D · AROMA CHOWK', km: '0.6 km' },
          ],
        },
        {
          id: 'chd_sector_35b_board',
          segmentId: seg.id,
          t: 0.62,
          kind: 'sector_board',
          shield: 'CHD GRID',
          bgHex: '#0b4ea2',
          title: 'SECTOR 35B / SECTOR 34A',
          subtitle: 'सेक्टर 35B · किसान भवन · सरदार पटेल मार्ग',
          kmFromStart: computeRouteCumulativeKm(seg.id, 0.62),
          destinations: [
            { arrow: '←', place: 'SECTOR 35B · SAROVAR PATH', km: '0.2 km' },
            { arrow: '→', place: 'SECTOR 34A · POLO GROUND', km: '0.4 km' },
          ],
        },
        {
          id: 'chd_sector_22c_board',
          segmentId: seg.id,
          t: 0.91,
          kind: 'sector_board',
          shield: 'SECTOR 22C',
          bgHex: '#0b4ea2',
          title: 'SECTOR 22C · KISAN BHAWAN CHOWK',
          subtitle: 'हिमालय मार्ग HIMALAYA MARG · सेक्टर 17',
          kmFromStart: computeRouteCumulativeKm(seg.id, 0.91),
          destinations: [
            { arrow: '↑', place: 'SECTOR 22C · HIMALAYA MARG', km: '1.2 km' },
            { arrow: '→', place: 'SECTOR 26 · MADHYA MARG', km: '4.5 km' },
          ],
        }
      );
    } else if (seg.id === 'chandigarh_himalaya_marg') {
      specs.push({
        id: 'chd_sector_17_approach_board',
        segmentId: seg.id,
        t: 0.72,
        kind: 'sector_board',
        shield: 'SECTOR 17',
        bgHex: '#0b4ea2',
        title: 'SECTOR 17 PIAZZA · ROSE GARDEN',
        subtitle: 'जन मार्ग JAN MARG · सेक्टर 16 / 17',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.72),
        destinations: [
          { arrow: '↑', place: 'SECTOR 17 PIAZZA · OPEN HAND', km: '0.8 km' },
          { arrow: '↖', place: 'SECTOR 16 · ROSE GARDEN', km: '1.1 km' },
        ],
      });
    } else if (seg.id === 'chandigarh_madhya_marg') {
      specs.push({
        id: 'chd_sector_26_board',
        segmentId: seg.id,
        t: 0.68,
        kind: 'sector_board',
        shield: 'SECTOR 26',
        bgHex: '#0b4ea2',
        title: 'SECTOR 26 · TRANSPORT CHOWK',
        subtitle: 'मध्य मार्ग MADHYA MARG · पन्चकूला NH-5',
        kmFromStart: computeRouteCumulativeKm(seg.id, 0.68),
        destinations: [
          { arrow: '↑', place: 'PANCHKULA · HIMALAYAN EXPY', km: '5 km' },
          { arrow: '←', place: 'SECTOR 26 · SUKHNA LAKE', km: '1.6 km' },
        ],
      });
    }

    // 6. Southbound return-trip confirmation boards (facing -1 oncoming drivers returning to Gurugram)
    if (
      seg.id === 'dwarka_expy' ||
      seg.id === 'nh9_to_kmp' ||
      seg.id === 'delhi_katra_trans_haryana' ||
      seg.id === 'trans_haryana_north' ||
      seg.id === 'nh152_saha_road' ||
      seg.id === 'himalayan_expy_dharampur'
    ) {
      const kmSouth = Math.max(4, Math.round(computeRouteCumulativeKm(seg.id, 0.58)));
      specs.push({
        id: `${seg.id}_southbound_board`,
        segmentId: seg.id,
        t: 0.58,
        kind: 'distance_board',
        shield: `${code} SOUTH`,
        bgHex: '#0b4ea2',
        facing: -1,
        title: 'SOUTHBOUND · RETURN CORRIDOR',
        subtitle: 'दिल्ली DELHI · गुरुग्राम GURUGRAM · WHITE BUILDING',
        kmFromStart: kmSouth,
        destinations: [
          { arrow: '↑', place: 'WHITE BUILDING · GURUGRAM', km: `${kmSouth} km` },
          { arrow: '↑', place: 'KMP · DWARKA EXPY · SPR', km: 'SOUTH' },
        ],
      });
    }
  }

  return specs;
}

/**
 * Instantiates 3D NHAI / IRC:67 procedural signs into the scene group and registers disposable assets.
 */
export function placeProceduralSignage(
  group: THREE.Group,
  network: RouteNetwork,
  mats: MaterialLibrary,
  geometriesToDispose: THREE.BufferGeometry[],
  materialsToDispose: THREE.Material[]
): ProceduralSignSpec[] {
  const specs = computeProceduralSigns(network);

  // Shared geometry for roadside NHAI kilometer milestone pillars
  const pillarGeo = new THREE.BoxGeometry(0.62, 1.38, 0.28);
  const crownGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.28, 12);
  crownGeo.rotateX(Math.PI / 2);
  crownGeo.translate(0, 0.69, 0);
  geometriesToDispose.push(pillarGeo, crownGeo);

  for (const spec of specs) {
    const seg = network.getSegment(spec.segmentId);
    const sample = network.sampleAtS(seg.id, spec.t * seg.worldLength);

    if (spec.kind === 'speed_limit') {
      const pole = createSpeedLimitSign(spec.speedLimitKmh ?? seg.speedLimitKmh, mats);
      const sideOffset = seg.width * 0.5 + 1.65;
      pole.position.set(
        sample.position.x + sample.right.x * sideOffset,
        sample.position.y,
        sample.position.z + sample.right.z * sideOffset
      );
      pole.lookAt(
        pole.position.x + sample.tangent.x,
        pole.position.y,
        pole.position.z + sample.tangent.z
      );
      group.add(pole);
    } else if (spec.kind === 'distance_board') {
      if (spec.facing === -1) {
        // Southbound return boards mount on the opposite (East) shoulder over the southbound lanes,
        // facing North toward southbound traffic so northbound drivers see only the structural steel back.
        const cant = createCantileverSign(
          seg.width,
          spec.shield,
          spec.title,
          spec.subtitle,
          mats,
          spec.destinations,
          spec.bgHex ?? '#0b4ea2',
          spec.exitTab
        );
        cant.position.copy(sample.position);
        cant.lookAt(sample.position.clone().add(sample.tangent));
        cant.rotateY(Math.PI);
        group.add(cant);
      } else {
        const sign = createHighwaySign(
          seg.width,
          spec.shield,
          spec.title,
          spec.subtitle,
          mats,
          spec.destinations,
          spec.bgHex,
          spec.exitTab
        );
        sign.position.copy(sample.position);
        sign.lookAt(sample.position.clone().add(sample.tangent));
        group.add(sign);
      }
    } else if (spec.kind === 'exit_gantry') {
      // Full 3D Steel Lattice Box-Truss Gantry Portal spanning the highway
      const span = seg.width + 4.8;
      const exitGroup = createTrussGantryFrame(span, 10.6, mats);

      const tex = createSignTexture(
        spec.shield,
        spec.title,
        spec.subtitle,
        spec.bgHex ?? '#0b4ea2',
        4,
        spec.destinations,
        spec.exitTab
      );
      const boardMat = mats.registerNightSign(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.44,
          metalness: 0.04,
        }),
        tex
      );
      materialsToDispose.push(boardMat);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(16.6, span * 0.82), 4.7, 0.28),
        makeSingleSidedSignMaterials(boardMat, mats.brushedSteel)
      );
      board.position.set(0, 7.65, 0);
      exitGroup.add(board);

      exitGroup.position.copy(sample.position);
      exitGroup.lookAt(sample.position.clone().add(sample.tangent));
      group.add(exitGroup);
    } else if (spec.kind === 'cantilever' || spec.kind === 'sector_board') {
      const cant = createCantileverSign(
        seg.width,
        spec.shield,
        spec.title,
        spec.subtitle,
        mats,
        spec.destinations,
        spec.bgHex ?? '#0b4ea2',
        spec.exitTab
      );
      cant.position.copy(sample.position);
      cant.lookAt(sample.position.clone().add(sample.tangent));
      group.add(cant);
    } else if (spec.kind === 'milestone') {
      const msTex = createMilestoneTexture(
        spec.shield,
        spec.kmFromStart,
        spec.nextTown ?? 'KASAULI',
        spec.nextKm ?? 20,
        spec.topBandHex ?? '#facc15'
      );
      const msMat = mats.registerNightSign(
        new THREE.MeshStandardMaterial({
          map: msTex,
          roughness: 0.48,
        }),
        msTex
      );
      materialsToDispose.push(msMat);

      const msGroup = new THREE.Group();
      const post = new THREE.Mesh(pillarGeo, msMat);
      post.position.y = 0.69;
      msGroup.add(post);

      const offset = seg.width * 0.5 + 1.5;
      msGroup.position.set(
        sample.position.x + sample.right.x * offset,
        sample.position.y,
        sample.position.z + sample.right.z * offset
      );
      msGroup.lookAt(
        msGroup.position.x + sample.tangent.x,
        msGroup.position.y,
        msGroup.position.z + sample.tangent.z
      );
      group.add(msGroup);
    }
  }

  return specs;
}
