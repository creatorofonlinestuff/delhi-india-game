export type LandmarkImageKey =
  | 'gurugram'
  | 'kmp'
  | 'chandigarh'
  | 'pinjore'
  | 'kumarhatti'
  | 'kasauli';

export interface LandmarkWaypointMeta {
  id: string;
  title: string;
  km: number;
  elevationM: number;
  lat: number;
  lon: number;
  segmentId: string;
  t: number;
  terrain: 'urban' | 'expressway' | 'plains' | 'foothills' | 'hairpin' | 'ridge';
  narrative: string;
  imageKey?: LandmarkImageKey;
  imageSrc: string;
  isAiGenerated: boolean;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeTerrainCardDataUri(
  title: string,
  skyTop: string,
  skyBottom: string,
  hillFill: string,
  accent: string
): string {
  const safeTitle = escapeXml(title);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${skyTop}"/>
        <stop offset="100%" stop-color="${skyBottom}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#g)"/>
    <circle cx="510" cy="86" r="38" fill="${accent}" fill-opacity="0.72"/>
    <path d="M0 245 Q130 190 270 232 T520 205 L640 220 L640 360 L0 360 Z" fill="${hillFill}" fill-opacity="0.88"/>
    <path d="M0 285 L295 285 L340 360 L0 360 Z" fill="#1e293b"/>
    <path d="M292 285 L345 285 L430 360 L215 360 Z" fill="#334155"/>
    <line x1="319" y1="286" x2="322" y2="358" stroke="#fbbf24" stroke-width="3" stroke-dasharray="12 10"/>
    <text x="24" y="334" fill="#f8fafc" font-family="sans-serif" font-size="16" font-weight="700" opacity="0.82">${safeTitle}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const CORRIDOR_WAYPOINT_CATALOG: LandmarkWaypointMeta[] = [
  {
    id: 'gurugram_start',
    title: 'Gurugram · Tata Primanti',
    km: 0,
    elevationM: 225,
    lat: 28.4065,
    lon: 77.0319,
    segmentId: 'spr_gurugram',
    t: 0.04,
    terrain: 'urban',
    narrative: 'Dense urban towers on SPR fade behind as the corridor sweeps west toward Dwarka Expressway.',
    imageKey: 'gurugram',
    imageSrc: makeTerrainCardDataUri('Gurugram · Tata Primanti', '#0f172a', '#334155', '#1e293b', '#f59e0b'),
    isAiGenerated: true,
  },
  {
    id: 'delhi_border',
    title: 'Dwarka Expy · UER II',
    km: 29,
    elevationM: 222,
    lat: 28.545,
    lon: 77.0385,
    segmentId: 'uer_ii',
    t: 0.45,
    terrain: 'urban',
    narrative: 'Elevated single-pier flyovers and Delhi outer ring ramps bridge NCR traffic into expressway speed.',
    imageSrc: makeTerrainCardDataUri('UER II Delhi Ring', '#1e293b', '#475569', '#334155', '#fbbf24'),
    isAiGenerated: false,
  },
  {
    id: 'kmp_expressway',
    title: 'KMP Expressway (WPE)',
    km: 101,
    elevationM: 224,
    lat: 28.765,
    lon: 76.785,
    segmentId: 'nh9_to_kmp',
    t: 0.76,
    terrain: 'expressway',
    narrative: 'The city loosens its grip. Clean concrete viaducts and wide cloverleaf curves open across Haryana.',
    imageKey: 'kmp',
    imageSrc: makeTerrainCardDataUri('KMP Expressway Viaduct', '#1e293b', '#b45309', '#451a03', '#fbbf24'),
    isAiGenerated: true,
  },
  {
    id: 'sonipat_panipat',
    title: 'NE-5 / NH-152D Plains',
    km: 185,
    elevationM: 238,
    lat: 29.38,
    lon: 76.64,
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.55,
    terrain: 'plains',
    narrative: 'Mustard & wheat fields stretch to the flat horizon beneath crisp morning sunlight and golden haze.',
    imageSrc: makeTerrainCardDataUri('Trans-Haryana Plains', '#78350f', '#d97706', '#92400e', '#fde68a'),
    isAiGenerated: false,
  },
  {
    id: 'ambala_saha',
    title: 'Ambala · Saha NH-152',
    km: 281,
    elevationM: 266,
    lat: 30.285,
    lon: 76.835,
    segmentId: 'nh152_saha_road',
    t: 0.42,
    terrain: 'plains',
    narrative: 'Past Saha Growth Center and Ghaggar flyovers, the far Shivalik silhouette emerges on the northern skyline.',
    imageSrc: makeTerrainCardDataUri('Ambala & Saha Horizon', '#1e3a5f', '#92400e', '#78350f', '#fbbf24'),
    isAiGenerated: false,
  },
  {
    id: 'zirakpur_approach',
    title: 'Zirakpur Elevated Gate',
    km: 331,
    elevationM: 295,
    lat: 30.642,
    lon: 76.824,
    segmentId: 'zirakpur_chd_border',
    t: 0.28,
    terrain: 'expressway',
    narrative: 'Brown-ochre Shivalik foothills stand unmistakably ahead above Zirakpur and Panchkula flyovers.',
    imageSrc: makeTerrainCardDataUri('Zirakpur to Shivaliks', '#0f172a', '#7c2d12', '#78350f', '#f59e0b'),
    isAiGenerated: false,
  },
  {
    id: 'chandigarh_grid',
    title: 'Chandigarh Sector Grid',
    km: 339,
    elevationM: 334,
    lat: 30.7398,
    lon: 76.7827,
    segmentId: 'chandigarh_jan_marg',
    t: 0.35,
    terrain: 'urban',
    narrative: 'Le Corbusier’s 800m×1200m Sector avenues—Madhya Marg, Sector 17 Piazza, Rose Garden & Chowks—with zero pines.',
    imageKey: 'chandigarh',
    imageSrc: makeTerrainCardDataUri('Chandigarh Sector Grid', '#0f172a', '#166534', '#14532d', '#fde68a'),
    isAiGenerated: true,
  },
  {
    id: 'pinjore_parwanoo',
    title: 'Pinjore & Parwanoo NH-5',
    km: 355,
    elevationM: 540,
    lat: 30.838,
    lon: 76.955,
    segmentId: 'pinjore_nh5',
    t: 0.45,
    terrain: 'foothills',
    narrative: 'Terracotta sandstone cuttings and Timber Trail cableways mark the first serious climb into Himachal.',
    imageKey: 'pinjore',
    imageSrc: makeTerrainCardDataUri('Pinjore Foothills NH-5', '#1e3a8a', '#7c2d12', '#78350f', '#fbbf24'),
    isAiGenerated: true,
  },
  {
    id: 'dharampur_approach',
    title: 'Dharampur Incline (+6.4%)',
    km: 373,
    elevationM: 1150,
    lat: 30.8984,
    lon: 77.0185,
    segmentId: 'himalayan_expy_dharampur',
    t: 0.65,
    terrain: 'foothills',
    narrative: 'Sustained +6.4% grade winds past Giani Da Dhaba into cool 14°C mountain air and Chir Pine slopes.',
    imageSrc: makeTerrainCardDataUri('Dharampur +6.4% Climb', '#0f172a', '#475569', '#365314', '#fbbf24'),
    isAiGenerated: false,
  },
  {
    id: 'kumarhatti_switchbacks',
    title: 'Kumarhatti NH-5 Split',
    km: 381.5,
    elevationM: 1320,
    lat: 30.892,
    lon: 76.994,
    segmentId: 'himalayan_expy_dharampur',
    t: 0.92,
    terrain: 'hairpin',
    narrative: 'Silver mist drifts through tall Chir Pines as NH-5 continues to Solan–Shimla while steep hairpins branch left to Kasauli Ridge.',
    imageKey: 'kumarhatti',
    imageSrc: makeTerrainCardDataUri('Kumarhatti Pine Switchbacks', '#0f172a', '#475569', '#14532d', '#fbbf24'),
    isAiGenerated: true,
  },
  {
    id: 'kasauli_ridge',
    title: 'Kasauli Heritage Ridge',
    km: 397.5,
    elevationM: 1820,
    lat: 30.8984,
    lon: 76.9652,
    segmentId: 'kasauli_old_mall',
    t: 0.92,
    terrain: 'ridge',
    narrative: 'Cool pine mist, apple terraces, and stone overlooks crown Kasauli Sunset Point at 1,820 m ASL.',
    imageKey: 'kasauli',
    imageSrc: makeTerrainCardDataUri('Kasauli Heritage Ridge', '#1e293b', '#334155', '#1e3a2f', '#fde68a'),
    isAiGenerated: true,
  },
];

export function findNearestCatalogWaypoint(km: number): LandmarkWaypointMeta {
  let best = CORRIDOR_WAYPOINT_CATALOG[0];
  let bestDist = Infinity;
  for (const wp of CORRIDOR_WAYPOINT_CATALOG) {
    const d = Math.abs(wp.km - km);
    if (d < bestDist) {
      bestDist = d;
      best = wp;
    }
  }
  return best;
}
