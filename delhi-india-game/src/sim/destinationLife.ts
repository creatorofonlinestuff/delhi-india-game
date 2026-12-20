/**
 * Playable hill-station life: vehicle-to-foot mode, resort check-in, terrace
 * cafe orders, promenade visits and trek waypoint discovery.
 *
 * Pure state machine shared by the 3D destination hub and the explorer drawer.
 * Every mutation returns a fresh state so the simulation can snapshot or
 * replay an exploration session deterministically.
 */

export type DestinationLifeMode = 'driving' | 'on_foot';

export type RoomTypeId = 'standard_pine' | 'valley_suite' | 'fireplace_attic';

export type CafeItemId = 'pahadi_chai' | 'maggi' | 'bun_maska' | 'siddu';

export type DestinationTimePreset = 'sunrise_tea' | 'golden_sunset' | 'starry_night';

export interface HotelRoom {
  id: RoomTypeId;
  label: string;
  priceInr: number;
  energyRestore: number;
  hydrationRestore: number;
  balcony: string;
}

export interface CafeItem {
  id: CafeItemId;
  label: string;
  priceInr: number;
  energyRestore: number;
  hydrationRestore: number;
}

export type TrekWaypointKind = 'trailhead' | 'forest' | 'viewpoint' | 'summit';

export interface TrekWaypoint {
  id: string;
  label: string;
  description: string;
  offsetX: number;
  offsetZ: number;
  elevationGainM: number;
  kind: TrekWaypointKind;
}

export interface DestinationTrail {
  id: string;
  name: string;
  difficulty: 'easy' | 'moderate' | 'hard';
  waypoints: TrekWaypoint[];
}

export interface DestinationLodge {
  id: string;
  cityId: string;
  name: string;
  destinationLabel: string;
  tagline: string;
  theme: 'heritage' | 'orchard' | 'river' | 'ridge';
  rooms: HotelRoom[];
  cafe: CafeItem[];
  trail: DestinationTrail;
  promenade: { name: string; shops: string[] };
}

const STANDARD_ROOMS: HotelRoom[] = [
  {
    id: 'standard_pine',
    label: 'Standard Pine Room',
    priceInr: 3200,
    energyRestore: 0.55,
    hydrationRestore: 0.4,
    balcony: 'Cedar balcony facing the pine valley',
  },
  {
    id: 'valley_suite',
    label: 'Valley-View Suite',
    priceInr: 5400,
    energyRestore: 0.8,
    hydrationRestore: 0.6,
    balcony: 'Corner suite with a full Shivalik panorama',
  },
  {
    id: 'fireplace_attic',
    label: 'Fireplace Attic',
    priceInr: 4200,
    energyRestore: 0.95,
    hydrationRestore: 0.5,
    balcony: 'Slate-roof attic with a glowing wood stove',
  },
];

const CAFE_MENU: CafeItem[] = [
  { id: 'pahadi_chai', label: 'Pahadi Chai', priceInr: 80, energyRestore: 0.12, hydrationRestore: 0.34 },
  { id: 'maggi', label: 'Hilltop Maggi', priceInr: 120, energyRestore: 0.3, hydrationRestore: 0.14 },
  { id: 'bun_maska', label: 'Bun Maska', priceInr: 90, energyRestore: 0.22, hydrationRestore: 0.08 },
  { id: 'siddu', label: 'Siddu', priceInr: 140, energyRestore: 0.36, hydrationRestore: 0.1 },
];

function trail(
  id: string,
  name: string,
  difficulty: DestinationTrail['difficulty'],
  labels: ReadonlyArray<[string, string, number, number, number, TrekWaypointKind]>
): DestinationTrail {
  return {
    id,
    name,
    difficulty,
    waypoints: labels.map(([wpId, label, offsetX, offsetZ, elevationGainM, kind]) => ({
      id: wpId,
      label,
      description: `${label} · ${elevationGainM} m gain`,
      offsetX,
      offsetZ,
      elevationGainM,
      kind,
    })),
  };
}

export const DESTINATION_LODGES: readonly DestinationLodge[] = [
  {
    id: 'kasauli_pinecrest',
    cityId: 'kasauli',
    name: 'Kasauli Pinecrest Heritage Resort',
    destinationLabel: 'Kasauli Ridge',
    tagline: 'Colonial deodar lawns above the Dharampur spur',
    theme: 'heritage',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('gilbert_trail', 'Gilbert Nature Trail & Sunset Point', 'easy', [
      ['gilbert_trailhead', 'Gilbert Trailhead', 6, -8, 0, 'trailhead'],
      ['deodar_grove', 'Deodar Grove', 18, -26, 42, 'forest'],
      ['monkey_point', 'Monkey Point Bend', 34, -44, 88, 'viewpoint'],
      ['sunset_point', 'Sunset Point', 52, -63, 148, 'summit'],
    ]),
    promenade: {
      name: 'Mall Road · Kasauli',
      shops: ['Heritage Bakery', 'Pine Gift House', 'Ridge Chai Corner'],
    },
  },
  {
    id: 'shimla_ridge_grand',
    cityId: 'shimla',
    name: 'Shimla Ridge Grand Hotel',
    destinationLabel: 'Shimla Ridge',
    tagline: 'Victorian ballroom below Christ Church and Jakhoo',
    theme: 'ridge',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('jakhoo_forest_walk', 'Jakhoo Temple Forest Walk', 'moderate', [
      ['jakhoo_trailhead', 'Jakhoo Trailhead', -7, -6, 0, 'trailhead'],
      ['oak_canopy', 'Oak & Deodar Canopy', -20, -22, 58, 'forest'],
      ['temple_switchback', 'Temple Switchback', -36, -41, 132, 'viewpoint'],
      ['jakhoo_summit', 'Jakhoo Summit · Hanuman Temple', -50, -62, 212, 'summit'],
    ]),
    promenade: {
      name: 'Mall Road · Shimla',
      shops: ['Gaiety Bookstore', 'Ridge Sweets', 'Pahadi Wool House'],
    },
  },
  {
    id: 'narkanda_orchard_chalets',
    cityId: 'narkanda',
    name: 'Narkanda Apple-Orchard Chalets',
    destinationLabel: 'Narkanda',
    tagline: 'Cedar chalets between the apple rows and Hatu peak',
    theme: 'orchard',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('hatu_ridge_trek', 'Hatu Peak Ridge Trek', 'hard', [
      ['hatu_trailhead', 'Hatu Trailhead', 8, -10, 0, 'trailhead'],
      ['apple_terraces', 'Apple Terraces', 22, -30, 74, 'forest'],
      ['cedar_saddle', 'Cedar Saddle', 40, -52, 168, 'viewpoint'],
      ['hatu_summit', 'Hatu Summit · 3,400 m', 61, -78, 296, 'summit'],
    ]),
    promenade: {
      name: 'Narkanda Orchard Market',
      shops: ['Apple Crate Co-op', 'Hatu Woolens', 'Orchard Cider'],
    },
  },
  {
    id: 'rampur_sutlej_lodge',
    cityId: 'rampur',
    name: 'Rampur Sutlej View Lodge',
    destinationLabel: 'Rampur Bushahr',
    tagline: 'Timber lodge over the river below Bushahr Palace',
    theme: 'river',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('sutlej_gorge_walk', 'Sutlej Gorge & Palace Walk', 'moderate', [
      ['gorge_trailhead', 'Gorge Trailhead', -6, -9, 0, 'trailhead'],
      ['deodar_gorge', 'Deodar Gorge Edge', -20, -28, 36, 'forest'],
      ['bailey_viewpoint', 'Bailey Bridge Viewpoint', -37, -47, 84, 'viewpoint'],
      ['palace_summit', 'Bushahr Palace Terrace', -54, -68, 126, 'summit'],
    ]),
    promenade: {
      name: 'Padola Bazaar · Rampur',
      shops: ['Sutlej Dry Fruits', 'Kinnauri Shawls', 'Palace Tea Stall'],
    },
  },
  {
    id: 'rishikesh_river_resort',
    cityId: 'rishikesh',
    name: 'Rishikesh Ganga River Resort',
    destinationLabel: 'Rishikesh',
    tagline: 'Aarti terraces above the Ganga and Lakshman Jhula',
    theme: 'river',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('neer_garh_waterfall_walk', 'Neer Garh Waterfall Walk', 'moderate', [
      ['neer_trailhead', 'Neer Garh Trailhead', 5, -12, 0, 'trailhead'],
      ['sal_forest', 'Sal Forest Steps', 18, -30, 52, 'forest'],
      ['waterfall_viewpoint', 'Waterfall Viewpoint', 33, -50, 108, 'viewpoint'],
      ['neer_summit', 'Neer Garh Upper Pool', 48, -70, 164, 'summit'],
    ]),
    promenade: {
      name: 'Lakshman Jhula Bazaar',
      shops: ['Ganga Books', 'Rudraksha House', 'Chai by the Jhula'],
    },
  },
  {
    id: 'manali_deodar_retreat',
    cityId: 'manali',
    name: 'Manali Deodar Retreat',
    destinationLabel: 'Manali',
    tagline: 'Hadimba forest cottages under the Beas pines',
    theme: 'heritage',
    rooms: STANDARD_ROOMS,
    cafe: CAFE_MENU,
    trail: trail('hadimba_cedar_walk', 'Hadimba Cedar & Jogini Walk', 'hard', [
      ['hadimba_trailhead', 'Hadimba Gate', -5, -8, 0, 'trailhead'],
      ['cedar_cathedral', 'Cedar Cathedral', -22, -27, 66, 'forest'],
      ['jogini_falls', 'Jogini Falls Viewpoint', -41, -49, 152, 'viewpoint'],
      ['vashisht_summit', 'Vashisht Ridge Summit', -58, -74, 238, 'summit'],
    ]),
    promenade: {
      name: 'Mall Road · Manali',
      shops: ['Beas Woolens', 'Himalayan Cafe', 'Deodar Craft Co-op'],
    },
  },
];

const SEGMENT_LODGE_HINTS: ReadonlyArray<[RegExp, string]> = [
  [/kasauli|garkhal|sanawar|joharji|kumarhatti|dharampur/, 'kasauli_pinecrest'],
  [/narkanda|theog|kufri|shimla|solan|barog/, 'shimla_ridge_grand'],
  [/rampur|bushahr|sutlej|kinnaur/, 'rampur_sutlej_lodge'],
  [/rishikesh|haridwar|dehradun/, 'rishikesh_river_resort'],
  [/manali|beas|kullu/, 'manali_deodar_retreat'],
];

export function resolveDestinationLodge(query: string): DestinationLodge {
  const q = query.toLowerCase();
  const direct = DESTINATION_LODGES.find((l) => l.cityId === q || l.id === q);
  if (direct) return direct;
  for (const [pattern, lodgeId] of SEGMENT_LODGE_HINTS) {
    if (pattern.test(q)) {
      return DESTINATION_LODGES.find((l) => l.id === lodgeId) ?? DESTINATION_LODGES[0];
    }
  }
  return DESTINATION_LODGES[0];
}

export function getRoom(lodge: DestinationLodge, roomId: RoomTypeId): HotelRoom | undefined {
  return lodge.rooms.find((r) => r.id === roomId);
}

export function getCafeItem(lodge: DestinationLodge, itemId: CafeItemId): CafeItem | undefined {
  return lodge.cafe.find((c) => c.id === itemId);
}

export interface FootExplorationState {
  mode: DestinationLifeMode;
  stamina01: number;
  energy01: number;
  hydration01: number;
  sprinting: boolean;
  grounded: boolean;
  jumpCount: number;
  distanceWalkedM: number;
  checkedInRoomId: RoomTypeId | null;
  visitedCafe: boolean;
  orderedItemIds: CafeItemId[];
  discoveredWaypointIds: string[];
  timePreset: DestinationTimePreset;
}

export function createFootExplorationState(): FootExplorationState {
  return {
    mode: 'driving',
    stamina01: 1,
    energy01: 0.72,
    hydration01: 0.64,
    sprinting: false,
    grounded: true,
    jumpCount: 0,
    distanceWalkedM: 0,
    checkedInRoomId: null,
    visitedCafe: false,
    orderedItemIds: [],
    discoveredWaypointIds: [],
    timePreset: 'sunrise_tea',
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

export function canExitVehicle(speedKmh: number, handbrake = false): boolean {
  return Math.abs(speedKmh) <= 6 || (handbrake && Math.abs(speedKmh) <= 14);
}

export function enterFootMode(state: FootExplorationState): FootExplorationState {
  return { ...state, mode: 'on_foot', sprinting: false, grounded: true };
}

export function returnToVehicle(state: FootExplorationState): FootExplorationState {
  return { ...state, mode: 'driving', sprinting: false };
}

/** Stamina drains while sprinting and regenerates while walking or resting. */
export function stepFootStamina(
  state: FootExplorationState,
  input: { sprinting: boolean; moving: boolean; dtS: number; grounded: boolean }
): FootExplorationState {
  const dt = Math.max(0, input.dtS);
  const drain = input.sprinting && input.moving && input.grounded ? 0.22 : 0;
  const regen = input.sprinting && input.moving ? 0 : 0.16;
  return {
    ...state,
    sprinting: input.sprinting && state.stamina01 > 0.02,
    stamina01: clamp01(state.stamina01 + (regen - drain) * dt),
  };
}

export function addWalkedDistance(
  state: FootExplorationState,
  distanceM: number
): FootExplorationState {
  return { ...state, distanceWalkedM: state.distanceWalkedM + Math.max(0, distanceM) };
}

export interface CheckInResult {
  state: FootExplorationState;
  message: string;
  room: HotelRoom | null;
}

export function checkInToRoom(
  state: FootExplorationState,
  lodge: DestinationLodge,
  roomId: RoomTypeId
): CheckInResult {
  const room = getRoom(lodge, roomId);
  if (!room) {
    return { state, message: 'Room unavailable at this resort.', room: null };
  }
  if (state.mode !== 'on_foot') {
    return { state, message: 'Walk to reception before checking in.', room: null };
  }
  return {
    state: {
      ...state,
      checkedInRoomId: roomId,
      energy01: clamp01(state.energy01 + room.energyRestore),
      hydration01: clamp01(state.hydration01 + room.hydrationRestore),
    },
    message: `Checked into ${room.label} · ${room.balcony}`,
    room,
  };
}

export interface CafeOrderResult {
  state: FootExplorationState;
  message: string;
  item: CafeItem | null;
}

export function orderCafeItem(
  state: FootExplorationState,
  lodge: DestinationLodge,
  itemId: CafeItemId
): CafeOrderResult {
  const item = getCafeItem(lodge, itemId);
  if (!item) return { state, message: 'That item is off the menu.', item: null };
  const ordered = state.orderedItemIds.includes(itemId)
    ? state.orderedItemIds
    : [...state.orderedItemIds, itemId];
  return {
    state: {
      ...state,
      visitedCafe: true,
      orderedItemIds: ordered,
      energy01: clamp01(state.energy01 + item.energyRestore),
      hydration01: clamp01(state.hydration01 + item.hydrationRestore),
    },
    message: `${item.label} served on the terrace · ₹${item.priceInr}`,
    item,
  };
}

export interface WaypointDiscoveryResult {
  state: FootExplorationState;
  discovered: boolean;
  progress01: number;
  summitReached: boolean;
  waypoint: TrekWaypoint | null;
}

export function discoverTrekWaypoint(
  state: FootExplorationState,
  lodge: DestinationLodge,
  waypointId: string
): WaypointDiscoveryResult {
  const waypoint = lodge.trail.waypoints.find((w) => w.id === waypointId) ?? null;
  if (!waypoint) {
    return { state, discovered: false, progress01: trekProgress01(state, lodge), summitReached: false, waypoint: null };
  }
  if (state.discoveredWaypointIds.includes(waypointId)) {
    return {
      state,
      discovered: false,
      progress01: trekProgress01(state, lodge),
      summitReached: isSummitReached(state, lodge),
      waypoint,
    };
  }
  const next: FootExplorationState = {
    ...state,
    discoveredWaypointIds: [...state.discoveredWaypointIds, waypointId],
  };
  return {
    state: next,
    discovered: true,
    progress01: trekProgress01(next, lodge),
    summitReached: isSummitReached(next, lodge),
    waypoint,
  };
}

export function trekProgress01(state: FootExplorationState, lodge: DestinationLodge): number {
  const total = lodge.trail.waypoints.length;
  if (total === 0) return 0;
  const found = lodge.trail.waypoints.filter((w) =>
    state.discoveredWaypointIds.includes(w.id)
  ).length;
  return Number((found / total).toFixed(3));
}

export function isSummitReached(state: FootExplorationState, lodge: DestinationLodge): boolean {
  return lodge.trail.waypoints
    .filter((w) => w.kind === 'summit')
    .every((w) => state.discoveredWaypointIds.includes(w.id));
}

export function advanceDestinationTime(preset: DestinationTimePreset): number {
  switch (preset) {
    case 'sunrise_tea':
      return 6.4;
    case 'golden_sunset':
      return 17.4;
    case 'starry_night':
      return 21.8;
  }
}

export function applyTimePreset(
  state: FootExplorationState,
  preset: DestinationTimePreset
): FootExplorationState {
  return { ...state, timePreset: preset };
}
