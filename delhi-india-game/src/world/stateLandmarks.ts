import * as THREE from 'three';

export type StateLandmarkKind =
  | 'mustard_field'
  | 'lit_dhaba'
  | 'red_sandstone_arch'
  | 'wooden_hill_house'
  | 'bro_milestone'
  | 'snow_peak'
  | 'stupa'
  | 'golden_temple_arch'
  | 'fort_ridge'
  | 'tata_myst_enclave'
  | 'beas_bridge'
  | 'tunnel_portal'
  | 'india_gate'
  | 'golden_temple'
  | 'hawa_mahal'
  | 'shimla_church'
  | 'taj_mahal'
  | 'qutub_minar'
  | 'lotus_temple'
  | 'hadimba_temple'
  | 'naina_lake'
  | 'lakshman_jhula';

export interface StateLandmark {
  id: string;
  kind: StateLandmarkKind;
  state: string;
  x: number;
  z: number;
  y: number;
  scale: number;
}

const STATE_KIND_MAP: Record<string, StateLandmarkKind[]> = {
  Haryana: ['mustard_field', 'lit_dhaba'],
  Punjab: ['mustard_field', 'lit_dhaba'],
  Rajasthan: ['red_sandstone_arch'],
  Himachal: ['wooden_hill_house', 'bro_milestone'],
  Uttarakhand: ['wooden_hill_house', 'bro_milestone'],
  Ladakh: ['snow_peak', 'stupa'],
};

export function getStateLandmarkKinds(state: string): StateLandmarkKind[] {
  return STATE_KIND_MAP[state] ?? [];
}

const CITY_KIND_MAP: Record<string, StateLandmarkKind[]> = {
  gurugram: ['lit_dhaba'],
  delhi: ['india_gate', 'qutub_minar', 'lotus_temple', 'lit_dhaba'],
  noida: ['lit_dhaba'],
  karnal: ['mustard_field', 'lit_dhaba'],
  chandigarh: ['red_sandstone_arch'],
  amritsar: ['golden_temple', 'golden_temple_arch', 'mustard_field'],
  jaipur: ['hawa_mahal', 'fort_ridge'],
  udaipur: ['fort_ridge'],
  bikaner: ['fort_ridge'],
  haridwar: ['wooden_hill_house'],
  dehradun: ['wooden_hill_house'],
  rishikesh: ['lakshman_jhula', 'wooden_hill_house'],
  mussoorie: ['wooden_hill_house', 'snow_peak'],
  nainital: ['naina_lake', 'wooden_hill_house'],
  shimla: ['shimla_church', 'wooden_hill_house'],
  manali: ['hadimba_temple', 'beas_bridge', 'tunnel_portal', 'snow_peak'],
  kasauli: ['tata_myst_enclave', 'wooden_hill_house', 'bro_milestone'],
  leh: ['stupa', 'snow_peak'],
  jammu: ['red_sandstone_arch'],
  patiala: ['mustard_field'],
  ludhiana: ['mustard_field', 'lit_dhaba'],
  agra: ['taj_mahal', 'red_sandstone_arch'],
  gwalior: ['fort_ridge'],
};

export function getCityLandmarkKinds(city: { id: string; state: string }): StateLandmarkKind[] {
  return CITY_KIND_MAP[city.id] ?? getStateLandmarkKinds(city.state);
}

export interface CityLikeForLandmarks {
  id: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  elevation_m: number;
}

export function createStateLandmarks(cities: CityLikeForLandmarks[]): StateLandmark[] {
  const out: StateLandmark[] = [];
  for (const city of cities) {
    const kinds = getStateLandmarkKinds(city.state);
    for (const kind of kinds) {
      out.push({
        id: `${city.id}_${kind}`,
        kind,
        state: city.state,
        x: (city.lon - 77.0) * 3000,
        z: (30.0 - city.lat) * 800,
        y: Math.max(0, city.elevation_m * 0.14),
        scale: kind === 'red_sandstone_arch' ? 1.15 : kind === 'snow_peak' || kind === 'stupa' ? 1.5 : 1.0,
      });
    }
  }
  return out;
}

export interface OpenMountainSightlineLayer {
  distanceM: number;
  peakHeightM: number;
  hazeStrength: number;
}

export interface OpenMountainSightlinePolicy {
  elevationThresholdM: number;
  treeUphillOnly: boolean;
  valleyOpen: boolean;
  layers: OpenMountainSightlineLayer[];
}

export function isMountainSection(elevationM: number): boolean {
  return elevationM > 600;
}

export function shouldPlaceDenseTrees(elevationM: number, slopeDirection: 1 | -1): boolean {
  if (!isMountainSection(elevationM)) return true;
  return slopeDirection > 0;
}

export function getOpenMountainSightlinePolicy(): OpenMountainSightlinePolicy {
  return {
    elevationThresholdM: 600,
    treeUphillOnly: true,
    valleyOpen: true,
    layers: [
      { distanceM: 9000, peakHeightM: 520, hazeStrength: 0.35 },
      { distanceM: 16000, peakHeightM: 980, hazeStrength: 0.6 },
      { distanceM: 26000, peakHeightM: 1500, hazeStrength: 0.85 },
    ],
  };
}

// ---------------------------------------------------------------------------
// Procedural 3D landmark builders (shared geometries/materials for 60 FPS)
// ---------------------------------------------------------------------------

function makeSmoothMountainGeometry(
  radialSegments = 40,
  rings = 16
): THREE.BufferGeometry {
  const positions: number[] = [0, 1, 0];
  const uvs: number[] = [0.5, 1];
  const indices: number[] = [];
  for (let r = 1; r <= rings; r++) {
    const h = 1 - r / rings;
    for (let a = 0; a < radialSegments; a++) {
      const ang = (a / radialSegments) * Math.PI * 2;
      const noise =
        0.84 +
        0.12 * Math.sin(a * 2.7 + r * 1.9) +
        0.06 * Math.cos(a * 5.1 - r * 2.3) +
        0.04 * Math.sin(a * 9.3 + r * 3.7);
      const radius = Math.pow(1 - h, 1.18) * 0.5 * noise;
      positions.push(Math.cos(ang) * radius, h, Math.sin(ang) * radius);
      uvs.push(a / radialSegments, h);
    }
  }
  for (let a = 0; a < radialSegments; a++) {
    const b = (a + 1) % radialSegments;
    indices.push(0, 1 + b, 1 + a);
  }
  for (let r = 0; r < rings - 1; r++) {
    const lower = 1 + r * radialSegments;
    const upper = lower + radialSegments;
    for (let a = 0; a < radialSegments; a++) {
      const b = (a + 1) % radialSegments;
      const a0 = lower + a;
      const b0 = lower + b;
      const a1 = upper + a;
      const b1 = upper + b;
      indices.push(a0, a1, b0, b0, a1, b1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const LM_GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  cone4: new THREE.ConeGeometry(0.72, 1, 4),
  dome: new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  disc: new THREE.CircleGeometry(1, 12),
  flower: new THREE.OctahedronGeometry(0.5, 0),
  mountain: makeSmoothMountainGeometry(40, 16),
};

const LM_MAT = {
  soil: new THREE.MeshStandardMaterial({ color: 0x5f7a35, roughness: 0.95 }),
  mustard: new THREE.MeshStandardMaterial({
    color: 0xf2c230,
    emissive: 0x4a3500,
    emissiveIntensity: 0.35,
    roughness: 0.8,
  }),
  dhabaWall: new THREE.MeshStandardMaterial({ color: 0xd9c7a1, roughness: 0.9 }),
  dhabaRoof: new THREE.MeshStandardMaterial({ color: 0x5b4a3a, roughness: 0.9 }),
  dhabaSign: new THREE.MeshStandardMaterial({
    color: 0xffd27a,
    emissive: 0xffa726,
    emissiveIntensity: 1.35,
    roughness: 0.6,
  }),
  dhabaGlow: new THREE.MeshBasicMaterial({ color: 0xffd27a }),
  sandstone: new THREE.MeshStandardMaterial({ color: 0xb55a2e, roughness: 0.92 }),
  sandstoneDark: new THREE.MeshStandardMaterial({ color: 0x8c3f1f, roughness: 0.94 }),
  woodWall: new THREE.MeshStandardMaterial({ color: 0xcbb89a, roughness: 0.9 }),
  woodDark: new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 }),
  slateRoof: new THREE.MeshStandardMaterial({ color: 0x3f4a52, roughness: 0.85 }),
  windowGlow: new THREE.MeshStandardMaterial({
    color: 0xffe0a3,
    emissive: 0xffb74d,
    emissiveIntensity: 0.75,
    roughness: 0.6,
  }),
  milestoneWhite: new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.9 }),
  milestoneRed: new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.85 }),
  milestoneBlack: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 }),
  rockPeak: new THREE.MeshStandardMaterial({ color: 0x6c7a84, roughness: 0.95 }),
  snow: new THREE.MeshStandardMaterial({
    color: 0xf4f8fc,
    emissive: 0x9fb6c9,
    emissiveIntensity: 0.22,
    roughness: 0.7,
  }),
  stupaWhite: new THREE.MeshStandardMaterial({ color: 0xf5f2ea, roughness: 0.88 }),
  stupaGold: new THREE.MeshStandardMaterial({
    color: 0xd9a441,
    emissive: 0x3a2a00,
    emissiveIntensity: 0.4,
    metalness: 0.55,
    roughness: 0.45,
  }),
  stupaMaroon: new THREE.MeshStandardMaterial({ color: 0x8e2f23, roughness: 0.9 }),
  flagBlue: new THREE.MeshBasicMaterial({ color: 0x2563eb, side: THREE.DoubleSide }),
  flagRed: new THREE.MeshBasicMaterial({ color: 0xdc2626, side: THREE.DoubleSide }),
  flagYellow: new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide }),
  river: new THREE.MeshStandardMaterial({
    color: 0x2f8fa8,
    roughness: 0.22,
    metalness: 0.18,
  }),
  concrete: new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.9 }),
  tunnelDark: new THREE.MeshBasicMaterial({ color: 0x070b12 }),
  gold: new THREE.MeshStandardMaterial({
    color: 0xf3c34b,
    emissive: 0x3a2600,
    emissiveIntensity: 0.35,
    metalness: 0.6,
    roughness: 0.35,
  }),
};

function lmMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
  rotY = 0
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.y = rotY;
  return m;
}

function buildMustardField(): THREE.Group {
  const g = new THREE.Group();
  const patch = lmMesh(LM_GEO.disc, LM_MAT.soil, 0, 0.05, 0, 7.5, 1, 5.2);
  patch.rotation.x = -Math.PI / 2;
  g.add(patch);
  for (let i = 0; i < 26; i++) {
    const ring = Math.sqrt((i + 0.5) / 26);
    const ang = i * 2.39996;
    const fx = Math.cos(ang) * ring * 6.2;
    const fz = Math.sin(ang) * ring * 4.2;
    const h = 0.55 + ((i * 37) % 10) * 0.035;
    g.add(lmMesh(LM_GEO.cylinder, LM_MAT.soil, fx, h * 0.5, fz, 0.09, h, 0.09));
    g.add(lmMesh(LM_GEO.flower, LM_MAT.mustard, fx, h + 0.12, fz, 0.5, 0.42, 0.5));
  }
  return g;
}

function buildLitDhaba(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.dhabaWall, 0, 1.45, 0, 4.8, 2.9, 3.6));
  g.add(lmMesh(LM_GEO.box, LM_MAT.dhabaRoof, 0, 3.0, 0, 5.5, 0.32, 4.3));
  g.add(lmMesh(LM_GEO.box, LM_MAT.dhabaRoof, 0, 2.45, 2.05, 3.6, 0.12, 1.5));
  g.add(lmMesh(LM_GEO.box, LM_MAT.dhabaSign, 0, 2.7, 1.86, 2.7, 0.62, 0.12));
  g.add(lmMesh(LM_GEO.sphere, LM_MAT.dhabaGlow, -1.75, 2.25, 2.15, 0.34, 0.34, 0.34));
  g.add(lmMesh(LM_GEO.sphere, LM_MAT.dhabaGlow, 1.75, 2.25, 2.15, 0.34, 0.34, 0.34));
  g.add(lmMesh(LM_GEO.cylinder, LM_MAT.dhabaRoof, 1.4, 3.7, -0.8, 0.45, 1.3, 0.45));
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, -1.1, 1.5, 1.82, 0.9, 0.85, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, 1.1, 1.5, 1.82, 0.9, 0.85, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.dhabaRoof, 0, 0.12, 0.6, 6.2, 0.24, 5.0));
  return g;
}

function buildRedSandstoneArch(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, -2.7, 0.35, 0, 1.5, 0.7, 1.5));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, 2.7, 0.35, 0, 1.5, 0.7, 1.5));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, -2.7, 3.0, 0, 0.95, 5.0, 0.95));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, 2.7, 3.0, 0, 0.95, 5.0, 0.95));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, 0, 5.7, 0, 7.2, 1.05, 1.15));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, 0, 6.45, 0, 5.4, 0.5, 0.9));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.sandstone, -3.3, 6.9, 0, 1.1, 1.0, 1.1, Math.PI / 4));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.sandstone, 3.3, 6.9, 0, 1.1, 1.0, 1.1, Math.PI / 4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, 0, 5.05, 0.62, 4.6, 0.28, 0.18));
  return g;
}

function buildWoodenHillHouse(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.slateRoof, 0, 0.4, 0, 5.2, 0.8, 4.6));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, 0, 2.0, 0, 4.4, 2.6, 3.7));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 3.35, 0, 4.8, 0.22, 4.1));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, 0, 4.35, 0, 3.3, 1.8, 2.9));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 5.3, 0, 3.8, 0.2, 3.3));
  const roof = lmMesh(LM_GEO.cone4, LM_MAT.slateRoof, 0, 6.65, 0, 5.6, 2.5, 5.2, Math.PI / 4);
  g.add(roof);
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 3.05, 2.25, 4.9, 0.14, 1.1));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 3.55, 2.72, 4.9, 0.14, 0.12));
  for (const bx of [-2.3, -1.15, 0, 1.15, 2.3]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, bx, 3.3, 2.72, 0.1, 0.55, 0.1));
  }
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, -1.25, 2.0, 1.88, 0.95, 0.95, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, 1.25, 2.0, 1.88, 0.95, 0.95, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, 0, 4.4, 1.48, 1.15, 0.85, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 1.35, 1.88, 0.95, 1.9, 0.1));
  return g;
}

function buildBroMilestone(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneWhite, 0, 0.85, 0, 1.25, 1.7, 0.55));
  g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneRed, 0, 1.42, 0, 1.29, 0.42, 0.59));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.milestoneWhite, 0, 1.95, 0, 1.9, 0.55, 0.95, Math.PI / 4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneBlack, 0, 0.95, 0.3, 0.72, 0.3, 0.06));
  g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneBlack, 0, 0.58, 0.3, 0.5, 0.12, 0.06));
  return g;
}

function buildSnowPeak(): THREE.Group {
  const g = new THREE.Group();
  const rock = lmMesh(LM_GEO.mountain, LM_MAT.rockPeak, 0, 0, 0, 32, 27, 32);
  rock.rotation.y = 0.5;
  g.add(rock);
  const snow = lmMesh(LM_GEO.mountain, LM_MAT.snow, 0, 14.2, 0, 14.2, 12.4, 14.2);
  snow.rotation.y = 0.5;
  g.add(snow);
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.rockPeak, 11, 0, -5, 21, 17, 21, 0.9));
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.snow, 11, 9.1, -5, 9.4, 7.5, 9.4, 0.9));
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.rockPeak, -9, 0, 3, 17, 13, 17, 1.4));
  return g;
}

function buildStupa(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, 0, 0.5, 0, 4.2, 1.0, 4.2));
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaMaroon, 0, 1.08, 0, 3.9, 0.18, 3.9));
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, 0, 1.6, 0, 3.3, 0.9, 3.3));
  g.add(lmMesh(LM_GEO.dome, LM_MAT.stupaWhite, 0, 2.0, 0, 3.3, 2.8, 3.3));
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaGold, 0, 4.7, 0, 1.05, 0.8, 1.05));
  g.add(lmMesh(LM_GEO.cone, LM_MAT.stupaGold, 0, 6.3, 0, 0.6, 2.5, 0.6));
  for (let i = 0; i < 3; i++) {
    const flagMat = [LM_MAT.flagBlue, LM_MAT.flagRed, LM_MAT.flagYellow][i];
    g.add(lmMesh(LM_GEO.box, flagMat, -1.9 - i * 1.1, 4.6 - i * 0.55, 0, 0.85, 0.5, 0.04));
    g.add(lmMesh(LM_GEO.box, flagMat, 1.9 + i * 1.1, 4.6 - i * 0.55, 0, 0.85, 0.5, 0.04));
  }
  return g;
}

function buildGoldenTempleArch(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, 0, 0.55, 0, 7.2, 1.1, 4.4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.gold, 0, 1.15, 0, 7.6, 0.24, 4.8));
  for (const sx of [-2.6, 2.6]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.gold, sx, 1.9, 0, 0.55, 2.2, 0.55));
  }
  g.add(lmMesh(LM_GEO.box, LM_MAT.gold, 0, 3.0, 0, 6.0, 0.45, 0.7));
  g.add(lmMesh(LM_GEO.dome, LM_MAT.gold, 0, 3.2, 0, 6.2, 3.2, 6.2));
  g.add(lmMesh(LM_GEO.cone, LM_MAT.gold, 0, 5.9, 0, 0.7, 2.2, 0.7));
  g.add(lmMesh(LM_GEO.sphere, LM_MAT.gold, 0, 7.05, 0, 0.55, 0.55, 0.55));
  const pool = lmMesh(LM_GEO.disc, LM_MAT.river, 0, 0.03, 3.8, 5.0, 1, 2.0);
  pool.rotation.x = -Math.PI / 2;
  g.add(pool);
  return g;
}

function buildFortRidge(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.sandstone, -5, 0, 0, 26, 10, 20));
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.sandstoneDark, 9, 0, -5, 18, 7, 14));
  for (let i = 0; i < 6; i++) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, -12 + i * 4.6, 9.4, 0, 5.2, 1.4, 1.2));
  }
  g.add(lmMesh(LM_GEO.cylinder, LM_MAT.sandstone, -14, 10, 0, 2.2, 3, 2.2));
  g.add(lmMesh(LM_GEO.cylinder, LM_MAT.sandstone, 14, 10, 0, 2.2, 3, 2.2));
  g.add(lmMesh(LM_GEO.cylinder, LM_MAT.flagYellow, 0, 11.4, 0, 0.12, 3.0, 0.12));
  return g;
}

function buildTataMystEnclave(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, 0, 1.0, 0, 14, 2.0, 9));
  for (let i = 0; i < 4; i++) {
    const vx = -5 + i * 3.4;
    const vz = i % 2 === 0 ? -2 : 2;
    g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, vx, 2.7, vz, 2.2, 1.8, 1.6));
    g.add(lmMesh(LM_GEO.box, LM_MAT.slateRoof, vx, 3.75, vz, 2.6, 0.25, 2.0));
    g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, vx, 2.8, vz + 0.83, 0.8, 0.5, 0.05));
  }
  for (let i = 0; i < 5; i++) {
    g.add(lmMesh(LM_GEO.sphere, LM_MAT.windowGlow, -6 + i * 3, 2.1, 4.2, 0.16, 0.16, 0.16));
  }
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 2.6, 4.4, 12, 0.12, 0.12));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 1.8, 4.4, 12, 0.12, 0.12));
  return g;
}

function buildBeasBridge(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.concrete, 0, 7.0, 0, 20, 0.8, 2.4));
  for (const x of [-8, -4, 0, 4, 8]) {
    g.add(lmMesh(LM_GEO.cylinder, LM_MAT.concrete, x, 3.5, 0, 1.0, 7.0, 1.0));
  }
  const river = lmMesh(LM_GEO.disc, LM_MAT.river, 0, 0.06, 0, 16, 1, 6);
  river.rotation.x = -Math.PI / 2;
  g.add(river);
  for (const z of [-1.2, 1.2]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneWhite, 0, 7.9, z, 20, 0.12, 0.12));
  }
  return g;
}

function buildTunnelPortal(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.concrete, 0, 3.2, 0, 9, 6.4, 1.2));
  g.add(lmMesh(LM_GEO.dome, LM_MAT.tunnelDark, 0, 2.2, 0.7, 7.0, 5.4, 2.0));
  g.add(lmMesh(LM_GEO.box, LM_MAT.tunnelDark, 0, 1.1, 0.72, 7.0, 2.2, 0.15));
  for (const x of [-3, -1.5, 0, 1.5, 3]) {
    g.add(lmMesh(LM_GEO.sphere, LM_MAT.dhabaSign, x, 5.4, 0.8, 0.22, 0.22, 0.22));
  }
  for (const sx of [-5.4, 5.4]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.concrete, sx, 2.0, 0, 1.6, 4.0, 1.0));
  }
  return g;
}

function buildIndiaGate(): THREE.Group {
  const g = new THREE.Group();
  const box = (x: number, y: number, w: number, h: number, d: number) => g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, x, y, 0, w, h, d));
  box(0, 0.35, 13, 0.7, 6);
  for (const x of [-4.2, 4.2]) { box(x, 5.1, 3.2, 9, 4.6); box(x, 1.1, 3.8, 0.8, 5.1); }
  box(0, 10.1, 11.8, 2.4, 4.6); box(0, 11.6, 12.8, 0.7, 5.2);
  for (const x of [-3, -2, -1, 0, 1, 2, 3]) g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, x, 10.4, 2.32, 0.35, 0.55, 0.06));
  return g;
}

function buildGoldenTemple(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.river, 0, 0.08, 0, 15, 0.16, 12));
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, 0, 0.4, 0, 9, 0.6, 8));
  g.add(lmMesh(LM_GEO.box, LM_MAT.gold, 0, 2.5, 0, 6.8, 3.8, 5.8));
  for (const x of [-2.6, -1.3, 0, 1.3, 2.6]) g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, x, 2.4, 2.92, 0.65, 1.7, 0.08));
  g.add(lmMesh(LM_GEO.box, LM_MAT.gold, 0, 4.5, 0, 7.5, 0.4, 6.5));
  g.add(lmMesh(LM_GEO.dome, LM_MAT.gold, 0, 4.7, 0, 4.2, 3.3, 4.2));
  g.add(lmMesh(LM_GEO.cone, LM_MAT.gold, 0, 8.2, 0, 0.6, 0.9, 0.6));
  for (const x of [-2.8, 2.8]) g.add(lmMesh(LM_GEO.dome, LM_MAT.gold, x, 4.7, 1.8, 1.3, 1.2, 1.3));
  return g;
}

function buildHawaMahal(): THREE.Group {
  const g = new THREE.Group();
  const rose = new THREE.MeshStandardMaterial({ color: 0xc98270, roughness: 0.9 });
  for (let level = 0; level < 5; level++) {
    const w = 12 - level * 1.7, y = 1 + level * 1.7;
    g.add(lmMesh(LM_GEO.box, rose, 0, y, 0, w, 1.7, 2.6));
    const count = Math.floor(w / 0.85);
    for (let i = 0; i < count; i++) g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, (i - (count - 1) / 2) * 0.82, y, 1.32, 0.42, 0.9, 0.06));
    g.add(lmMesh(LM_GEO.box, LM_MAT.sandstone, 0, y + 0.8, 0, w + 0.25, 0.15, 2.9));
  }
  return g;
}

function buildShimlaChurch(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, 0, 2.4, 0, 8, 4.8, 4.4));
  const roof = lmMesh(LM_GEO.cone4, LM_MAT.slateRoof, 0, 5.5, 0, 7.5, 2.5, 10);
  roof.rotation.y = Math.PI / 4; g.add(roof);
  g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, -2.6, 4.1, 1.2, 2.3, 8.2, 2.3));
  g.add(lmMesh(LM_GEO.box, LM_MAT.slateRoof, -2.6, 7.5, 2.38, 0.8, 1.2, 0.08));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.slateRoof, -2.6, 9.6, 1.2, 2.8, 3, 2.8));
  return g;
}

function buildTajMahal(): THREE.Group {
  const g = new THREE.Group();
  const marble = LM_MAT.stupaWhite;
  g.add(lmMesh(LM_GEO.box, marble, 0, 0.35, 0, 16, 0.7, 16));
  g.add(lmMesh(LM_GEO.box, marble, 0, 2.4, 0, 8.4, 3.8, 8.4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.sandstoneDark, 0, 1.15, 4.3, 2.4, 2.3, 0.3));
  g.add(lmMesh(LM_GEO.dome, marble, 0, 4.3, 0, 8.6, 7.2, 8.6));
  g.add(lmMesh(LM_GEO.cone, LM_MAT.gold, 0, 8.3, 0, 0.55, 1.6, 0.55));
  for (const sx of [-3.4, 3.4]) {
    for (const sz of [-3.4, 3.4]) {
      g.add(lmMesh(LM_GEO.dome, marble, sx, 4.2, sz, 2.6, 2.2, 2.6));
      g.add(lmMesh(LM_GEO.cone, LM_MAT.gold, sx, 5.5, sz, 0.25, 0.8, 0.25));
    }
  }
  for (const [mx, mz] of [[-7.4, -7.4], [7.4, -7.4], [-7.4, 7.4], [7.4, 7.4]]) {
    g.add(lmMesh(LM_GEO.cylinder, marble, mx, 4.6, mz, 0.85, 9.2, 0.85));
    g.add(lmMesh(LM_GEO.dome, marble, mx, 9.2, mz, 1.1, 1.0, 1.1));
  }
  g.add(lmMesh(LM_GEO.box, LM_MAT.river, 0, 0.06, 12.5, 3.2, 0.12, 8.5));
  return g;
}

function buildQutubMinar(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.cylinder, LM_MAT.sandstoneDark, 0, 0.5, 0, 4.4, 1.0, 4.4));
  let y = 1.0;
  for (let i = 0; i < 5; i++) {
    const radius = 1.55 - i * 0.22;
    const h = 3.0 - i * 0.32;
    const mat = i % 2 === 0 ? LM_MAT.sandstone : LM_MAT.stupaWhite;
    g.add(lmMesh(LM_GEO.cylinder, mat, 0, y + h * 0.5, 0, radius * 2, h, radius * 2));
    y += h;
    g.add(lmMesh(LM_GEO.cylinder, LM_MAT.stupaWhite, 0, y, 0, radius * 2 + 0.5, 0.22, radius * 2 + 0.5));
    y += 0.22;
  }
  g.add(lmMesh(LM_GEO.dome, LM_MAT.sandstone, 0, y, 0, 1.6, 1.4, 1.6));
  return g;
}

function buildLotusTemple(): THREE.Group {
  const g = new THREE.Group();
  const pool = lmMesh(LM_GEO.disc, LM_MAT.river, 0, 0.05, 0, 8.5, 1, 8.5);
  pool.rotation.x = -Math.PI / 2;
  g.add(pool);
  g.add(lmMesh(LM_GEO.dome, LM_MAT.stupaWhite, 0, 0.9, 0, 3.2, 1.8, 3.2));
  for (let ring = 0; ring < 3; ring++) {
    const petals = 9;
    const rad = 2.2 + ring * 1.45;
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2 + ring * 0.24;
      const petal = lmMesh(
        LM_GEO.cone,
        LM_MAT.stupaWhite,
        Math.cos(a) * rad,
        1.6 + ring * 1.1,
        Math.sin(a) * rad,
        1.6,
        3.4,
        1.0,
        -a
      );
      petal.rotation.z = 0.7 - ring * 0.18;
      g.add(petal);
    }
  }
  return g;
}

function buildHadimbaTemple(): THREE.Group {
  const g = new THREE.Group();
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, 0, 0.4, 0, 7, 0.8, 7));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, 0, 1.8, 0, 5.4, 2.2, 5.4));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.slateRoof, 0, 3.4, 0, 7.4, 1.6, 7.4, Math.PI / 4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, 0, 4.4, 0, 3.6, 1.6, 3.6));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.slateRoof, 0, 5.9, 0, 5.2, 1.6, 5.2, Math.PI / 4));
  g.add(lmMesh(LM_GEO.cone4, LM_MAT.woodDark, 0, 7.2, 0, 2.6, 1.2, 2.6, Math.PI / 4));
  g.add(lmMesh(LM_GEO.box, LM_MAT.windowGlow, 0, 1.9, 2.75, 1.6, 1.7, 0.1));
  for (const sx of [-3.2, 3.2]) {
    g.add(lmMesh(LM_GEO.cylinder, LM_MAT.woodDark, sx, 2.2, 2.6, 0.18, 4.4, 0.18));
  }
  return g;
}

function buildNainaLake(): THREE.Group {
  const g = new THREE.Group();
  const lake = lmMesh(LM_GEO.disc, LM_MAT.river, 0, 0.04, 0, 14, 1, 8.5);
  lake.rotation.x = -Math.PI / 2;
  g.add(lake);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    g.add(lmMesh(LM_GEO.cone4, LM_MAT.woodWall, Math.cos(a) * 13.4, 0.6, Math.sin(a) * 8.0, 1.4, 1.2, 1.4, a));
  }
  for (const [bx, bz] of [[-4, -1.5], [3, 2], [6.5, -2.5]]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.woodDark, bx, 0.18, bz, 2.2, 0.3, 0.9));
    g.add(lmMesh(LM_GEO.box, LM_MAT.stupaWhite, bx, 0.42, bz, 2.4, 0.14, 1.0));
  }
  g.add(lmMesh(LM_GEO.mountain, LM_MAT.soil, 0, 0, -13, 26, 9, 14));
  return g;
}

function buildLakshmanJhula(): THREE.Group {
  const g = new THREE.Group();
  const span = 24;
  g.add(lmMesh(LM_GEO.box, LM_MAT.woodWall, 0, 4.2, 0, span, 0.28, 2.2));
  for (const sx of [-span * 0.5, span * 0.5]) {
    g.add(lmMesh(LM_GEO.box, LM_MAT.concrete, sx, 5.0, -1.0, 0.6, 10, 0.6));
    g.add(lmMesh(LM_GEO.box, LM_MAT.concrete, sx, 5.0, 1.0, 0.6, 10, 0.6));
  }
  for (const side of [-1, 1]) {
    for (const dir of [-1, 1]) {
      const cable = lmMesh(
        LM_GEO.box,
        LM_MAT.milestoneRed,
        dir * span * 0.25,
        9.0,
        side * 1.0,
        span * 0.5,
        0.09,
        0.09
      );
      cable.rotation.z = dir * Math.atan2(1.4, span * 0.5);
      g.add(cable);
    }
    for (let i = 1; i < 9; i++) {
      const x = -span * 0.5 + (i / 9) * span;
      const sag = Math.sin((i / 9) * Math.PI) * 1.2;
      g.add(lmMesh(LM_GEO.box, LM_MAT.milestoneRed, x, 4.35, side * 1.0, 0.06, 4.4 - sag, 0.06));
    }
  }
  const river = lmMesh(LM_GEO.disc, LM_MAT.river, 0, 0.05, 0, 18, 1, 7);
  river.rotation.x = -Math.PI / 2;
  g.add(river);
  return g;
}

const LANDMARK_BUILDERS: Record<StateLandmarkKind, () => THREE.Group> = {
  india_gate: buildIndiaGate,
  golden_temple: buildGoldenTemple,
  hawa_mahal: buildHawaMahal,
  shimla_church: buildShimlaChurch,
  taj_mahal: buildTajMahal,
  qutub_minar: buildQutubMinar,
  lotus_temple: buildLotusTemple,
  hadimba_temple: buildHadimbaTemple,
  naina_lake: buildNainaLake,
  lakshman_jhula: buildLakshmanJhula,
  mustard_field: buildMustardField,
  lit_dhaba: buildLitDhaba,
  red_sandstone_arch: buildRedSandstoneArch,
  wooden_hill_house: buildWoodenHillHouse,
  bro_milestone: buildBroMilestone,
  snow_peak: buildSnowPeak,
  stupa: buildStupa,
  golden_temple_arch: buildGoldenTempleArch,
  fort_ridge: buildFortRidge,
  tata_myst_enclave: buildTataMystEnclave,
  beas_bridge: buildBeasBridge,
  tunnel_portal: buildTunnelPortal,
};

export function createStateLandmarkObject(
  kind: StateLandmarkKind,
  scale = 1
): THREE.Group {
  const g = LANDMARK_BUILDERS[kind]();
  g.name = `state_landmark_${kind}`;
  g.scale.setScalar(scale);
  return g;
}
