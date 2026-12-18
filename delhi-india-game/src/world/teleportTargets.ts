export type TeleportRegionGroup =
  | 'start_finish'
  | 'ncr_expressway'
  | 'chandigarh_grid'
  | 'shivalik_hills'
  | 'side_corridor';

export interface TeleportDestinationSpec {
  id: string;
  label: string;
  shortLabel: string;
  segmentId: string;
  t: number;
  odometerKmHint: number;
  elevationM: number;
  regionGroup: TeleportRegionGroup;
  description: string;
  aliases: string[];
}

export const TELEPORT_DESTINATIONS: TeleportDestinationSpec[] = [
  {
    id: 'white_building',
    label: 'Tata Primanti, Sector 72 (Gurugram)',
    shortLabel: 'Gurugram Start',
    segmentId: 'spr_gurugram',
    t: 0.02,
    odometerKmHint: 0.0,
    elevationM: 225,
    regionGroup: 'start_finish',
    description: 'Origin gate at White Building, Southern Peripheral Road, Gurugram.',
    aliases: [
      'white building',
      'tata primanti',
      'primanti',
      'gurugram',
      'gurgaon',
      'spr',
      'sector 72',
      'sec 72',
      'start',
      'origin',
    ],
  },
  {
    id: 'dwarka_expy',
    label: 'Dwarka Expressway (NH-248BB)',
    shortLabel: 'Dwarka Expy',
    segmentId: 'dwarka_expy',
    t: 0.05,
    odometerKmHint: 14.0,
    elevationM: 224,
    regionGroup: 'ncr_expressway',
    description: '8-lane elevated NCR urban expressway corridor.',
    aliases: ['dwarka', 'dwarka expressway', 'dwarka expy', 'nh248bb', 'nh 248bb'],
  },
  {
    id: 'uer_ii',
    label: 'UER II → NH-9 Connector',
    shortLabel: 'UER II',
    segmentId: 'uer_ii',
    t: 0.68,
    odometerKmHint: 54.0,
    elevationM: 220,
    regionGroup: 'ncr_expressway',
    description: 'Delhi Urban Extension Road II sweeping into NH-9 Bahadurgarh link.',
    aliases: ['uer', 'uer ii', 'uer 2', 'uer2', 'nh9', 'nh 9', 'bahadurgarh'],
  },
  {
    id: 'kmp_junction',
    label: 'KMP / Katra / GT Cloverleaf',
    shortLabel: 'KMP Cloverleaf',
    segmentId: 'nh9_to_kmp',
    t: 0.76,
    odometerKmHint: 88.0,
    elevationM: 223,
    regionGroup: 'ncr_expressway',
    description: 'Asaudha multi-level cloverleaf interchange onto Western Peripheral Expy.',
    aliases: ['kmp', 'wpe', 'asaudha', 'cloverleaf', 'kundli manesar palwal', 'kmp junction'],
  },
  {
    id: 'kmp_loop',
    label: 'KMP 270° Banked Cloverleaf Loop',
    shortLabel: 'KMP Loop',
    segmentId: 'kmp_ne5_cloverleaf_loop',
    t: 0.06,
    odometerKmHint: 96.0,
    elevationM: 226,
    regionGroup: 'ncr_expressway',
    description: 'Sweeping 270-degree banked interchange ramp onto Delhi–Katra NE-5.',
    aliases: ['kmp loop', 'cloverleaf loop', 'banked loop', 'loop ramp'],
  },
  {
    id: 'trans_haryana_mid',
    label: 'NE-5 / Trans-Haryana (NH-152D)',
    shortLabel: 'NH-152D',
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.88,
    odometerKmHint: 210.0,
    elevationM: 242,
    regionGroup: 'ncr_expressway',
    description: '125 km/h greenfield Trans-Haryana corridor across the plains.',
    aliases: [
      'ne5',
      'ne 5',
      '152d',
      'nh152d',
      'nh 152d',
      'trans haryana',
      'katra',
      'rohtak',
      'karnal',
    ],
  },
  {
    id: 'saha_road',
    label: 'Saha Road (NH-152)',
    shortLabel: 'Saha NH-152',
    segmentId: 'nh152_saha_road',
    t: 0.25,
    odometerKmHint: 286.0,
    elevationM: 274,
    regionGroup: 'ncr_expressway',
    description: 'Ambala–Saha rural-industrial highway with first Shivalik glimpses.',
    aliases: ['saha', 'saha road', 'nh152', 'nh 152', 'ambala', 'ismailabad'],
  },
  {
    id: 'zirakpur',
    label: 'Zirakpur / Chandigarh Gateway',
    shortLabel: 'Zirakpur',
    segmentId: 'zirakpur_chd_border',
    t: 0.25,
    odometerKmHint: 332.0,
    elevationM: 312,
    regionGroup: 'chandigarh_grid',
    description: 'Elevated Zirakpur flyover approaching Chandigarh & Himalayan foothills.',
    aliases: ['zirakpur', 'chd border', 'punjab gateway'],
  },
  {
    id: 'chandigarh_entry',
    label: 'Chandigarh Dakshin Marg (Sec 20A/21D)',
    shortLabel: 'Dakshin Marg',
    segmentId: 'chandigarh_dakshin_marg',
    t: 0.25,
    odometerKmHint: 336.0,
    elevationM: 318,
    regionGroup: 'chandigarh_grid',
    description: 'Le Corbusier orthogonal sector boulevard entering Chandigarh.',
    aliases: ['dakshin marg', 'dakshin', 'sector 20', 'sector 21', 'sec 20', 'sec 21'],
  },
  {
    id: 'chandigarh_sarovar',
    label: 'Chandigarh Sarovar Path (Sec 35/21)',
    shortLabel: 'Sarovar Path',
    segmentId: 'chandigarh_sarovar_path',
    t: 0.15,
    odometerKmHint: 339.0,
    elevationM: 320,
    regionGroup: 'chandigarh_grid',
    description: 'Tree-canopied V3 sector road lined with brick modernist institutions.',
    aliases: ['sarovar path', 'sector 35', 'sec 35'],
  },
  {
    id: 'chandigarh_himalaya',
    label: 'Chandigarh Himalaya Marg (Sec 22)',
    shortLabel: 'Himalaya Marg',
    segmentId: 'chandigarh_himalaya_marg',
    t: 0.42,
    odometerKmHint: 342.0,
    elevationM: 322,
    regionGroup: 'chandigarh_grid',
    description: 'North-south Sector 22 avenue linking toward Sector 17 Plaza.',
    aliases: ['himalaya marg', 'sector 22', 'sec 22'],
  },
  {
    id: 'chandigarh_s17',
    label: 'Chandigarh Jan Marg (Sector 17)',
    shortLabel: 'Sector 17',
    segmentId: 'chandigarh_jan_marg',
    t: 0.30,
    odometerKmHint: 345.0,
    elevationM: 325,
    regionGroup: 'chandigarh_grid',
    description: 'Iconic Sector 17 Piazza, Open Hand axis & modernist sector roundabouts.',
    aliases: [
      'chandigarh',
      'chd',
      'sector 17',
      'sec 17',
      'jan marg',
      'open hand',
      'piazza',
    ],
  },
  {
    id: 'chandigarh_madhya',
    label: 'Chandigarh Madhya Marg (Panchkula)',
    shortLabel: 'Madhya Marg',
    segmentId: 'chandigarh_madhya_marg',
    t: 0.42,
    odometerKmHint: 350.0,
    elevationM: 335,
    regionGroup: 'chandigarh_grid',
    description: 'Broad eastbound boulevard connecting Chandigarh to Panchkula & NH-5.',
    aliases: ['madhya marg', 'panchkula', 'housing board'],
  },
  {
    id: 'pinjore_nh5',
    label: 'Pinjore Gardens & Parwanoo (NH-5)',
    shortLabel: 'Pinjore · NH-5',
    segmentId: 'pinjore_nh5',
    t: 0.38,
    odometerKmHint: 358.0,
    elevationM: 420,
    regionGroup: 'shivalik_hills',
    description: 'Foothill gateway past Mughal Pinjore Gardens toward Timber Trail.',
    aliases: [
      'pinjore',
      'pinjore gardens',
      'parwanoo',
      'timber trail',
      'nh5',
      'nh 5',
      'himalayan expressway',
    ],
  },
  {
    id: 'dharampur_dhaba',
    label: 'NH-5 Dharampur (Giani Da Dhaba)',
    shortLabel: 'Dharampur',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.62,
    odometerKmHint: 373.0,
    elevationM: 1020,
    regionGroup: 'shivalik_hills',
    description: 'Steep +6.4% Chir Pine mountain climb & classic Giani Da Dhaba stop.',
    aliases: ['dharampur', 'giani', 'giani da dhaba', 'dhaba', 'jabli', 'sanawar'],
  },
  {
    id: 'kumarhatti_nahan',
    label: 'Kumarhatti Switchbacks (Nahan Rd)',
    shortLabel: 'Kumarhatti',
    segmentId: 'kumarhatti_nahan_joharji',
    t: 0.08,
    odometerKmHint: 382.0,
    elevationM: 1290,
    regionGroup: 'shivalik_hills',
    description: 'Tight +7.4% mountain switchbacks turning off toward Nahan & Joharji.',
    aliases: ['kumarhatti', 'nahan', 'nahan road', 'switchbacks', 'hill climb'],
  },
  {
    id: 'kasauli_ridge',
    label: 'Kasauli Heritage Ridge (1,820 m)',
    shortLabel: 'Kasauli Ridge',
    segmentId: 'kasauli_old_mall',
    t: 0.35,
    odometerKmHint: 389.0,
    elevationM: 1820,
    regionGroup: 'shivalik_hills',
    description: 'Colonial stone crest along Kasauli Mall Road & Sunset Point.',
    aliases: ['kasauli ridge', 'mall road', 'sunset point', 'heritage ridge', 'monkey point'],
  },
  {
    id: 'joharji_myst',
    label: 'Joharji Forest Ridge',
    shortLabel: 'Joharji',
    segmentId: 'joharji_tata_myst',
    t: 0.12,
    odometerKmHint: 392.0,
    elevationM: 1420,
    regionGroup: 'shivalik_hills',
    description: 'Misty cedar ridge leading down to the Tata Myst pine valley.',
    aliases: ['joharji', 'joharji road'],
  },
  {
    id: 'tata_myst_gate',
    label: 'Tata Myst, Kasauli (Destination)',
    shortLabel: 'Tata Myst',
    segmentId: 'joharji_tata_myst',
    t: 0.90,
    odometerKmHint: 399.0,
    elevationM: 1560,
    regionGroup: 'start_finish',
    description: 'Hillside cantilevered villas, Valley Clubhouse & apple orchards.',
    aliases: [
      'tata myst',
      'myst',
      'kasauli',
      'destination',
      'finish',
      'end',
      'villas',
    ],
  },
  {
    id: 'delhi_ncr',
    label: 'New Delhi · UER-II & IGI Corridor',
    shortLabel: 'Delhi',
    segmentId: 'uer_ii',
    t: 0.45,
    odometerKmHint: 42.0,
    elevationM: 229,
    regionGroup: 'ncr_expressway',
    description: 'Outer Delhi elevated corridor linking Dwarka, Najafgarh, Mundka and Central Delhi.',
    aliases: ['delhi', 'new delhi', 'igi', 'dwarka delhi', 'najafgarh', 'mundka'],
  },
  {
    id: 'shimla_ridge',
    label: 'Shimla Heritage Ridge (2,206 m)',
    shortLabel: 'Shimla',
    segmentId: 'nh5_narkanda',
    t: 0.54,
    odometerKmHint: 435.0,
    elevationM: 2206,
    regionGroup: 'shivalik_hills',
    description: 'Queen of the Hills — Solan-Tara Devi ascent into Shimla & Kufri deodar ridge.',
    aliases: ['shimla', 'simla', 'shimla ridge', 'tara devi', 'christ church', 'kufri'],
  },
  {
    id: 'amritsar_golden',
    label: 'Amritsar · NH-44 Grand Trunk Plains (234 m)',
    shortLabel: 'Amritsar',
    segmentId: 'amritsar_nh44',
    t: 0.92,
    odometerKmHint: 542.0,
    elevationM: 234,
    regionGroup: 'side_corridor',
    description: 'Smooth monotonic Punjab Doaba highway past Ludhiana & Jalandhar to Golden Temple city.',
    aliases: ['amritsar', 'golden temple', 'harmandir sahib', 'ludhiana', 'jalandhar', 'punjab', 'wagah'],
  },
  {
    id: 'nh5_narkanda',
    label: 'NH-5 Solan–Shimla → Narkanda (2,700 m)',
    shortLabel: 'Narkanda',
    segmentId: 'nh5_narkanda',
    t: 0.88,
    odometerKmHint: 458.0,
    elevationM: 2700,
    regionGroup: 'shivalik_hills',
    description: 'High-altitude Himalayan apple & deodar stretch beyond Shimla.',
    aliases: ['narkanda', 'solan', 'apple highlands', 'highlands', 'hatu peak'],
  },
  {
    id: 'uttarakhand_dehradun',
    label: 'Uttarakhand · Delhi–Dehradun Expy',
    shortLabel: 'Dehradun Expy',
    segmentId: 'uttarakhand_dehradun',
    t: 0.22,
    odometerKmHint: 268.0,
    elevationM: 640,
    regionGroup: 'side_corridor',
    description: 'Alternative Sal-forest mountain spur toward Dehradun & Mussoorie.',
    aliases: ['uttarakhand', 'dehradun', 'doon', 'mussoorie'],
  },
];

export type TeleportResolution =
  | { kind: 'destination'; destination: TeleportDestinationSpec }
  | { kind: 'checkpoint' }
  | { kind: 'segment'; segmentId: string; name: string };

function normalizeQuery(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactStr(s: string): string {
  return normalizeQuery(s).replace(/\s+/g, '');
}

const TELEPORT_INTENT_PATTERN =
  /\b(teleport|tp|warp|jump to|fast travel|take me to|bring me to|go to|drive to|spawn at|move to|head to|send me to)\b/i;

export function hasExplicitTeleportIntent(text: string): boolean {
  return TELEPORT_INTENT_PATTERN.test(text);
}

export function extractTeleportPlaceQuery(text: string): string {
  const cleaned = normalizeQuery(text)
    .replace(
      /^(please|can you|could you|hey|copilot|ai|hi|hello)\s+/i,
      ''
    )
    .replace(
      /^(teleport me to|teleport to|teleport|tp to|tp|fast travel to|jump me to|jump to|take me to|bring me to|send me to|go to|head to|spawn at|move me to|move to)\s+/i,
      ''
    )
    .replace(/\b(please|now|right now|immediately)\b$/i, '')
    .trim();
  return cleaned;
}

export function resolveTeleportTarget(
  rawQuery: string,
  segments?: ReadonlyArray<{ id: string; name: string; region: string }>
): TeleportResolution | null {
  const norm = normalizeQuery(rawQuery);
  const compact = compactStr(rawQuery);
  if (!norm) return null;

  if (
    /\b(last checkpoint|saved checkpoint|last save|checkpoint|resume save|my save)\b/.test(
      norm
    )
  ) {
    return { kind: 'checkpoint' };
  }

  // Extract place substring if caller passed a full natural-language sentence
  const placeOnly = extractTeleportPlaceQuery(norm);
  const placeCompact = compactStr(placeOnly);
  const candidates = placeOnly && placeOnly !== norm ? [placeOnly, norm] : [norm];

  for (const cand of candidates) {
    const candCompact = compactStr(cand);
    // 1. Exact ID match
    const exactId = TELEPORT_DESTINATIONS.find(
      (d) => compactStr(d.id) === candCompact || compactStr(d.segmentId) === candCompact
    );
    if (exactId) return { kind: 'destination', destination: exactId };

    // 2. Exact alias match
    const exactAlias = TELEPORT_DESTINATIONS.find((d) =>
      d.aliases.some((a) => normalizeQuery(a) === cand || compactStr(a) === candCompact)
    );
    if (exactAlias) return { kind: 'destination', destination: exactAlias };
  }

  // 3. Scored partial matching across aliases, shortLabel, and full label
  let best: { dest: TeleportDestinationSpec; score: number } | null = null;
  for (const dest of TELEPORT_DESTINATIONS) {
    let score = 0;
    const normLabel = normalizeQuery(dest.label);
    const normShort = normalizeQuery(dest.shortLabel);
    const compLabel = compactStr(dest.label);
    const compShort = compactStr(dest.shortLabel);

    for (const alias of dest.aliases) {
      const na = normalizeQuery(alias);
      const ca = compactStr(alias);
      if (placeOnly.includes(na) || placeCompact.includes(ca)) {
        // Longer, more specific alias wins (e.g. "kasauli ridge" beats "kasauli", "sector 17" beats "sector")
        score = Math.max(score, 100 + na.length * 4);
      } else if (na.includes(placeOnly) && placeOnly.length >= 3) {
        score = Math.max(score, 60 + placeOnly.length * 2);
      }
    }

    if (normShort === placeOnly || compShort === placeCompact) {
      score = Math.max(score, 220);
    } else if (normLabel.includes(placeOnly) && placeOnly.length >= 3) {
      score = Math.max(score, 75 + placeOnly.length * 2);
    } else if (compLabel.includes(placeCompact) && placeCompact.length >= 3) {
      score = Math.max(score, 70 + placeCompact.length * 2);
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { dest, score };
    }
  }

  if (best) {
    return { kind: 'destination', destination: best.dest };
  }

  // 4. Fallback to raw route segments if supplied
  if (segments && segments.length > 0) {
    const segMatch = segments.find(
      (s) =>
        compactStr(s.id).includes(placeCompact) ||
        compactStr(s.name).includes(placeCompact) ||
        compactStr(s.region).includes(placeCompact)
    );
    if (segMatch) {
      return { kind: 'segment', segmentId: segMatch.id, name: segMatch.name };
    }
  }

  return null;
}

export const CANONICAL_TELEPORT_IDS = TELEPORT_DESTINATIONS.map((d) => d.id);
