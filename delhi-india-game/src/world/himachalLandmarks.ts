/**
 * Iconic Himachal Pradesh route landmarks along NH-5 and the Kasauli Ridge
 * spur. Every builder is procedural Three.js primitives with shared geometry
 * and per-landmark emissive "glow parts" so cable-car cabins, dhaba string
 * lights and chevron markers can brighten after dusk.
 */
import * as THREE from 'three';
import type { HimalayanNightGlow } from '../sim/himalayanConditions';

export type HimachalLandmarkKind =
  | 'pinjore_gardens_turnoff'
  | 'parwanoo_timber_trail'
  | 'barog_tunnel_portal'
  | 'solan_brewery_ridge'
  | 'shimla_ridge_jakhoo'
  | 'narkanda_apple_orchards'
  | 'rampur_sutlej_gorge';

export interface HimachalLandmarkSpec {
  kind: HimachalLandmarkKind;
  name: string;
  featureId: string;
  description: string;
  kmMarker: number;
}

export const HIMACHAL_LANDMARK_CATALOG: readonly HimachalLandmarkSpec[] = [
  {
    kind: 'pinjore_gardens_turnoff',
    name: 'Pinjore Gardens Turnoff',
    featureId: 'pinjore_gardens',
    description: 'Mughal Yadavindra Gardens gateway and Shivalik foothill roundabout',
    kmMarker: 316,
  },
  {
    kind: 'parwanoo_timber_trail',
    name: 'Parwanoo Timber Trail Ropeway',
    featureId: 'parwanoo_timber_trail',
    description: 'Cable cars spanning the Kaushalya gorge above NH-5',
    kmMarker: 342,
  },
  {
    kind: 'barog_tunnel_portal',
    name: 'Barog Heritage Tunnel Portal',
    featureId: 'barog_tunnel_climb',
    description: 'Stone portal where the Kalka-Shimla railway pierces the ridge',
    kmMarker: 372,
  },
  {
    kind: 'solan_brewery_ridge',
    name: 'Solan Brewery Ridge Townscape',
    featureId: 'solan_brewery_ridge',
    description: 'Himachal’s mushroom capital with brewery chimneys stacked on the ridge',
    kmMarker: 379,
  },
  {
    kind: 'shimla_ridge_jakhoo',
    name: 'Shimla Ridge & Jakhoo Silhouette',
    featureId: 'shimla_ridge_jakhoo',
    description: 'Christ Church spire below the Jakhoo hill Hanuman temple',
    kmMarker: 404,
  },
  {
    kind: 'narkanda_apple_orchards',
    name: 'Narkanda Apple Orchards',
    featureId: 'narkanda_view',
    description: 'Terraced apple belts below the snowline of Hatu peak',
    kmMarker: 431,
  },
  {
    kind: 'rampur_sutlej_gorge',
    name: 'Rampur Bushahr Sutlej Gorge',
    featureId: 'sutlej_gorge_view',
    description: 'Sutlej river cutting the gorge below Padola Bazaar and Bushahr Palace',
    kmMarker: 458,
  },
];

export type HimachalGlowKind = 'cabin' | 'dhaba' | 'chevron' | 'window' | 'lamp';

export interface HimachalLandmarkHandle {
  group: THREE.Group;
  glowParts: THREE.Mesh[];
  animatedCabins: THREE.Object3D[];
}

function glowMaterial(color: number, intensity = 0.6): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.4,
  });
}

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 8),
  cone4: new THREE.ConeGeometry(0.7, 1, 4),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  dome: new THREE.SphereGeometry(0.5, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 14),
  torus: new THREE.TorusGeometry(0.5, 0.08, 6, 14, Math.PI),
};

const M = {
  sandstone: new THREE.MeshStandardMaterial({ color: 0xb4673a, roughness: 0.92 }),
  sandstoneDark: new THREE.MeshStandardMaterial({ color: 0x7f4426, roughness: 0.95 }),
  stone: new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.95 }),
  stoneDark: new THREE.MeshStandardMaterial({ color: 0x5c5852, roughness: 0.95 }),
  slate: new THREE.MeshStandardMaterial({ color: 0x3b4650, roughness: 0.86 }),
  whitewash: new THREE.MeshStandardMaterial({ color: 0xeee7d8, roughness: 0.9 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6f4b2e, roughness: 0.92 }),
  woodLight: new THREE.MeshStandardMaterial({ color: 0xb08b5e, roughness: 0.9 }),
  pine: new THREE.MeshStandardMaterial({ color: 0x1f3d2b, roughness: 0.94 }),
  pineLight: new THREE.MeshStandardMaterial({ color: 0x2f5b3a, roughness: 0.94 }),
  trunk: new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.95 }),
  rock: new THREE.MeshStandardMaterial({ color: 0x6b6357, roughness: 0.97 }),
  snow: new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.7 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x7c8794, metalness: 0.55, roughness: 0.4 }),
  darkMetal: new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.4, roughness: 0.55 }),
  river: new THREE.MeshStandardMaterial({ color: 0x2f7f96, roughness: 0.22, metalness: 0.2 }),
  soil: new THREE.MeshStandardMaterial({ color: 0x5d4a34, roughness: 0.98 }),
  terrace: new THREE.MeshStandardMaterial({ color: 0x6f7c3f, roughness: 0.96 }),
  apple: new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.55 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0xa8a49a, roughness: 0.92 }),
  tunnelDark: new THREE.MeshBasicMaterial({ color: 0x05080d }),
};

function mesh(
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

function deodar(x: number, y: number, z: number, height = 8, mat = M.pine): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(G.cyl6, M.trunk, 0, height * 0.18, 0, 0.26, height * 0.36, 0.26));
  for (let i = 0; i < 3; i++) {
    g.add(
      mesh(
        G.cone,
        i === 1 ? M.pineLight : mat,
        0,
        height * (0.38 + i * 0.2),
        0,
        height * (0.42 - i * 0.09),
        height * 0.46,
        height * (0.42 - i * 0.09)
      )
    );
  }
  g.position.set(x, y, z);
  return g;
}

function registerGlow(
  handle: HimachalLandmarkHandle,
  m: THREE.Mesh,
  kind: HimachalGlowKind
): THREE.Mesh {
  m.userData.glowKind = kind;
  handle.glowParts.push(m);
  return m;
}

function newHandle(kind: HimachalLandmarkKind): HimachalLandmarkHandle {
  const group = new THREE.Group();
  group.name = `himachal_landmark_${kind}`;
  return { group, glowParts: [], animatedCabins: [] };
}

function buildPinjoreGardensTurnoff(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  const plaza = mesh(G.disc, M.sandstone, 0, 0.04, 0, 10, 1, 7);
  plaza.rotation.x = -Math.PI / 2;
  g.add(plaza);
  for (const side of [-1, 1]) {
    g.add(mesh(G.box, M.sandstoneDark, side * 4.4, 0.5, 0, 2.6, 1.0, 2.6));
    g.add(mesh(G.box, M.sandstone, side * 4.4, 3.4, 0, 1.5, 5.0, 1.5));
    g.add(mesh(G.cone4, M.sandstone, side * 4.4, 6.4, 0, 1.7, 1.3, 1.7, Math.PI / 4));
  }
  g.add(mesh(G.box, M.sandstone, 0, 6.0, 0, 11.2, 1.1, 1.9));
  for (let i = 0; i < 7; i++) {
    g.add(mesh(G.box, M.sandstoneDark, -4.5 + i * 1.5, 6.75, 0, 0.75, 0.55, 2.0));
  }
  const sign = registerGlow(
    handle,
    mesh(G.box, glowMaterial(0xffc766, 0.7), 0, 4.6, 0.85, 4.6, 0.72, 0.1),
    'lamp'
  );
  g.add(sign);
  for (const side of [-1, 1]) {
    registerGlow(handle, mesh(G.sphere, glowMaterial(0xffd27a, 0.8), side * 5.6, 2.5, 1.4, 0.3, 0.3, 0.3), 'lamp');
    g.add(deodar(side * 8.5, 0, -3.5, 7.5, M.pineLight));
  }
  g.add(mesh(G.box, M.wood, 0, 0.35, 5.4, 8.4, 0.5, 0.16));
}

function buildParwanooTimberTrail(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  g.add(mesh(G.cone4, M.rock, -18, -3, 0, 34, 14, 24, 0.4));
  g.add(mesh(G.cone4, M.rock, 19, -4, 3, 30, 12, 22, 0.9));
  for (const sx of [-22, 22]) {
    g.add(mesh(G.cyl6, M.metal, sx, 10, 0, 1.1, 20, 1.1));
    g.add(mesh(G.box, M.metal, sx, 20, 0, 2.2, 0.8, 6.0));
  }
  for (const cz of [-2.3, 2.3]) {
    const cable = mesh(G.cyl, M.darkMetal, 0, 20, cz, 0.1, 44, 0.1);
    cable.rotation.z = Math.PI / 2;
    g.add(cable);
  }
  const cabinGlass = glowMaterial(0xffcf7a, 0.55);
  const cabinColors = [0xb91c1c, 0xca8a04, 0x0f766e];
  for (let i = 0; i < 3; i++) {
    const cabin = new THREE.Group();
    cabin.userData.baseX = -14 + i * 14;
    cabin.position.set(-14 + i * 14, 18.2 + Math.sin(i * 1.7) * 0.6, i % 2 === 0 ? -2.3 : 2.3);
    cabin.add(mesh(G.cyl, M.metal, 0, 1.4, 0, 0.1, 2.8, 0.1));
    const body = new THREE.MeshStandardMaterial({ color: cabinColors[i], roughness: 0.4 });
    cabin.add(mesh(G.box, body, 0, 0, 0, 3.0, 2.1, 2.0));
    const glass = registerGlow(
      handle,
      mesh(G.box, cabinGlass, 0, 0.25, 0.02, 3.05, 0.95, 2.05),
      'cabin'
    );
    cabin.add(glass);
    g.add(cabin);
    handle.animatedCabins.push(cabin);
  }
  for (const sx of [-28, 28]) g.add(deodar(sx, -6, -8, 9));
  g.add(mesh(G.box, M.wood, 0, 0.4, 8, 9, 0.6, 0.2));
}

function buildBarogTunnelPortal(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  g.add(mesh(G.box, M.stone, 0, 4.2, -1.2, 18, 8.4, 2.4));
  g.add(mesh(G.dome, M.tunnelDark, 0, 3.1, 0.25, 7.4, 6.2, 2.4));
  g.add(mesh(G.box, M.tunnelDark, 0, 1.2, 0.28, 7.4, 2.4, 0.2));
  g.add(mesh(G.torus, M.stoneDark, 0, 3.1, 0.3, 8.6, 8.6, 1.0));
  g.add(mesh(G.box, M.stoneDark, 0, 7.8, 0.3, 19, 0.7, 2.8));
  for (let i = 0; i < 5; i++) {
    g.add(mesh(G.box, M.stoneDark, -8 + i * 4, 8.5, 0.3, 0.9, 0.9, 2.9));
  }
  const plaque = registerGlow(
    handle,
    mesh(G.box, glowMaterial(0xf5e6c8, 0.5), 0, 6.5, 0.5, 4.4, 0.8, 0.1),
    'lamp'
  );
  g.add(plaque);
  for (const x of [-3.1, 3.1]) {
    registerGlow(handle, mesh(G.sphere, glowMaterial(0xffd27a, 0.8), x, 5.3, 0.6, 0.26, 0.26, 0.26), 'lamp');
  }
  g.add(mesh(G.box, M.wood, 0, 0.16, 2.4, 1.0, 0.16, 26));
  for (let i = 0; i < 18; i++) {
    g.add(mesh(G.box, M.wood, 0, 0.1, 2.4 - 13 + i * 1.5, 2.0, 0.12, 0.35));
  }
  g.add(deodar(-10, 0, -6, 10));
  g.add(deodar(11, 0, -7, 8.5, M.pineLight));
  g.add(mesh(G.cyl, M.stoneDark, -8.5, 3.0, 5, 0.3, 6.0, 0.3));
}

function buildSolanBreweryRidge(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  g.add(mesh(G.cone4, M.terrace, 0, -6, -6, 44, 16, 30, 0.3));
  g.add(mesh(G.box, M.whitewash, -5, 3.0, 0, 12, 6.0, 8));
  g.add(mesh(G.cone4, M.slate, -5, 7.4, 0, 13.4, 3.2, 9.2, Math.PI / 4));
  g.add(mesh(G.box, M.wood, -5, 1.6, 4.2, 12.4, 0.3, 1.6));
  for (const x of [-9, -6.6, -3.8, -1.4]) {
    registerGlow(handle, mesh(G.box, glowMaterial(0xffd68a, 0.55), x, 2.6, 4.05, 1.3, 1.1, 0.08), 'window');
  }
  g.add(mesh(G.cyl, M.sandstoneDark, 3.5, 7.5, -1.5, 2.0, 15, 2.0));
  for (let i = 0; i < 3; i++) {
    g.add(mesh(G.sphere, new THREE.MeshStandardMaterial({ color: 0xd8d4cc, transparent: true, opacity: 0.45, roughness: 1 }), 3.5 + i * 1.2, 16 + i * 1.4, -1.5, 3.2 + i, 2.4 + i * 0.6, 3.0));
  }
  for (const [x, z, s] of [[9, 2, 1], [13, -3, 0.8], [7, -6, 0.7]] as const) {
    g.add(mesh(G.box, M.woodLight, x, 1.4 * s, z, 4.4 * s, 2.8 * s, 3.6 * s));
    g.add(mesh(G.cone4, M.slate, x, 3.2 * s, z, 5.0 * s, 1.8 * s, 4.2 * s, Math.PI / 4));
    registerGlow(handle, mesh(G.box, glowMaterial(0xffcf7a, 0.45), x, 1.5 * s, z + 1.9 * s, 1.0 * s, 0.8 * s, 0.08), 'window');
  }
  g.add(mesh(G.box, M.concrete, 0, 8.0, 6.0, 7.0, 1.1, 0.3));
  registerGlow(handle, mesh(G.box, glowMaterial(0xffb84d, 0.6), 0, 8.0, 6.2, 6.2, 0.7, 0.1), 'lamp');
  g.add(deodar(-14, 0, -4, 8));
  g.add(deodar(16, 0, -2, 7, M.pineLight));
}

function buildShimlaRidgeJakhoo(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  g.add(mesh(G.box, M.terrace, 0, -0.2, 0, 38, 0.8, 22));
  g.add(mesh(G.box, M.concrete, 0, 0.35, 0, 16, 0.3, 9));
  g.add(mesh(G.box, M.whitewash, -6, 4.0, -3, 8.0, 7.2, 5.0));
  g.add(mesh(G.cone4, M.slate, -6, 8.6, -3, 9.2, 3.0, 6.0, Math.PI / 4));
  g.add(mesh(G.box, M.whitewash, -10.2, 5.6, -3, 2.6, 10.4, 2.6));
  g.add(mesh(G.cone4, M.slate, -10.2, 12.4, -3, 3.2, 4.2, 3.2, Math.PI / 4));
  g.add(mesh(G.cyl, M.stoneDark, -10.2, 15.2, -3, 0.7, 2.4, 0.7));
  for (const x of [-8, -6, -4]) {
    registerGlow(handle, mesh(G.box, glowMaterial(0xffdfa0, 0.5), x, 3.2, -0.45, 1.1, 2.0, 0.08), 'window');
  }
  g.add(mesh(G.box, M.sandstone, 5, 2.2, -2, 7.0, 4.4, 4.0));
  g.add(mesh(G.box, M.slate, 5, 4.6, -2, 7.6, 0.4, 4.6));
  for (const x of [3.2, 5, 6.8]) {
    registerGlow(handle, mesh(G.box, glowMaterial(0xffd68a, 0.4), x, 2.0, 0.05, 1.0, 1.3, 0.08), 'window');
  }
  for (const x of [-13, -1, 8, 14]) {
    g.add(mesh(G.cyl, M.darkMetal, x, 2.4, 6.4, 0.16, 4.8, 0.16));
    registerGlow(handle, mesh(G.sphere, glowMaterial(0xffe3a3, 0.85), x, 4.9, 6.4, 0.34, 0.34, 0.34), 'lamp');
  }
  g.add(mesh(G.cone4, M.pine, 20, 4, -12, 30, 18, 22, 0.6));
  g.add(mesh(G.box, M.whitewash, 20, 13.2, -12, 2.6, 2.2, 2.6));
  g.add(mesh(G.dome, M.sandstone, 20, 14.3, -12, 3.0, 2.4, 3.0));
  g.add(mesh(G.cone, M.sandstone, 20, 16.6, -12, 0.5, 2.0, 0.5));
  g.add(mesh(G.box, glowMaterial(0xff7b1c, 0.8), 22.2, 15.0, -12, 1.0, 0.7, 0.06));
  g.add(deodar(-17, 0, -6, 10));
  g.add(deodar(15, 0, 4, 8.5, M.pineLight));
}

function buildNarkandaAppleOrchards(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  for (let i = 0; i < 4; i++) {
    g.add(mesh(G.box, i % 2 === 0 ? M.terrace : M.soil, 0, i * 1.1, i * 3.2, 40 - i * 3, 1.1, 9));
    g.add(mesh(G.box, M.stoneDark, 0, i * 1.1 + 0.45, i * 3.2 + 4.4, 40 - i * 3, 0.25, 0.3));
  }
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 7; col++) {
      const x = -16 + col * 5.4 + (row % 2) * 2.2;
      const y = row * 1.1 + 1.1;
      const z = row * 3.2 + 1.2;
      g.add(mesh(G.cyl6, M.trunk, x, y + 1.1, z, 0.3, 2.2, 0.3));
      g.add(mesh(G.sphere, M.pineLight, x, y + 2.7, z, 3.4, 2.6, 3.4));
      for (let a = 0; a < 4; a++) {
        const ang = a * 1.7 + row;
        g.add(mesh(G.sphere, M.apple, x + Math.cos(ang) * 1.1, y + 2.3 + (a % 2) * 0.5, z + Math.sin(ang) * 1.1, 0.22, 0.22, 0.22));
      }
    }
  }
  g.add(mesh(G.cone4, M.snow, 22, 8, -16, 34, 26, 24, 0.8));
  g.add(mesh(G.cone4, M.rock, 18, 3, -13, 24, 14, 18, 0.4));
  g.add(mesh(G.box, M.wood, -14, 1.3, 10, 5.0, 2.6, 3.4));
  g.add(mesh(G.cone4, M.slate, -14, 3.3, 10, 5.8, 1.5, 4.0, Math.PI / 4));
  registerGlow(handle, mesh(G.sphere, glowMaterial(0xffcf7a, 0.7), -11.6, 2.2, 11.7, 0.3, 0.3, 0.3), 'dhaba');
  g.add(mesh(G.box, M.wood, 6, 0.55, 12, 8, 0.3, 0.3));
  g.add(deodar(-22, 0, -2, 9));
}

function buildRampurSutlejGorge(handle: HimachalLandmarkHandle): void {
  const g = handle.group;
  g.add(mesh(G.cone4, M.rock, -16, 0, 0, 34, 22, 28, 0.2));
  g.add(mesh(G.cone4, M.rock, 17, -1, 2, 32, 20, 26, 0.9));
  const river = mesh(G.box, M.river, 0, -1.5, 0, 12, 0.4, 40);
  river.name = 'sutlej_river';
  g.add(river);
  for (const z of [-10, 4]) {
    g.add(mesh(G.box, M.concrete, 0, 2.5, z, 1.2, 8, 1.2));
    g.add(mesh(G.box, M.concrete, 0, 2.5, z + 8, 1.2, 8, 1.2));
    g.add(mesh(G.box, M.concrete, 0, 6.7, z + 4, 1.6, 0.5, 9));
  }
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const sag = Math.sin(t * Math.PI) * 1.3;
    g.add(mesh(G.box, M.darkMetal, 0, 6.6 - sag, -10 + t * 8, 0.08, 0.08, 1.2));
    g.add(mesh(G.box, M.darkMetal, 0, 6.6 - sag, 4 + t * 8, 0.08, 0.08, 1.2));
  }
  for (let i = 0; i < 5; i++) {
    g.add(mesh(G.box, M.woodLight, 0, 6.55 - Math.sin((i / 4) * Math.PI) * 0.6, -9 + i * 4, 2.2, 0.18, 0.8));
  }
  for (const [x, z, s] of [[8, 8, 1], [11, 5, 0.8], [6, 12, 0.7], [13, 10, 0.65]] as const) {
    g.add(mesh(G.box, M.whitewash, x, 2.6 * s, z, 3.6 * s, 3.0 * s, 3.0 * s));
    g.add(mesh(G.cone4, M.slate, x, 4.5 * s, z, 4.2 * s, 1.4 * s, 3.6 * s, Math.PI / 4));
    registerGlow(handle, mesh(G.box, glowMaterial(0xffd68a, 0.5), x, 2.8 * s, z + 1.55 * s, 0.9 * s, 0.7 * s, 0.06), 'window');
  }
  g.add(mesh(G.box, M.sandstone, 14, 5.5, 14, 4.0, 6.0, 4.0));
  g.add(mesh(G.cone4, M.slate, 14, 9.2, 14, 4.8, 2.0, 4.8, Math.PI / 4));
  g.add(mesh(G.cone, M.sandstone, 14, 11.4, 14, 0.8, 2.8, 0.8));
  registerGlow(handle, mesh(G.box, glowMaterial(0xffb84d, 0.6), 0, 5.2, -6, 0.8, 0.8, 0.8), 'lamp');
  g.add(deodar(-20, 2, -6, 8));
  g.add(deodar(20, 1, -4, 7, M.pineLight));
}

const BUILDERS: Record<
  HimachalLandmarkKind,
  (handle: HimachalLandmarkHandle) => void
> = {
  pinjore_gardens_turnoff: buildPinjoreGardensTurnoff,
  parwanoo_timber_trail: buildParwanooTimberTrail,
  barog_tunnel_portal: buildBarogTunnelPortal,
  solan_brewery_ridge: buildSolanBreweryRidge,
  shimla_ridge_jakhoo: buildShimlaRidgeJakhoo,
  narkanda_apple_orchards: buildNarkandaAppleOrchards,
  rampur_sutlej_gorge: buildRampurSutlejGorge,
};

export function createHimachalLandmark(kind: HimachalLandmarkKind): HimachalLandmarkHandle {
  const handle = newHandle(kind);
  BUILDERS[kind](handle);
  return handle;
}

/**
 * Applies dusk-dependent emissive intensity to every registered glow part:
 * cable-car cabin glass, dhaba string bulbs and chevron reflectors.
 */
export function applyHimachalLandmarkGlow(
  handle: HimachalLandmarkHandle,
  glow: HimalayanNightGlow
): void {
  const levels: Record<HimachalGlowKind, number> = {
    cabin: glow.cableCarCabins,
    dhaba: glow.dhabaStringLights,
    chevron: glow.chevronMarkers,
    window: glow.dhabaStringLights,
    lamp: glow.chevronMarkers,
  };
  for (const part of handle.glowParts) {
    const kind = (part.userData.glowKind as HimachalGlowKind | undefined) ?? 'lamp';
    const mat = part.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.emissiveIntensity = 0.08 + Math.max(0, Math.min(1, levels[kind])) * 1.35;
    }
  }
}

export function getHimachalLandmarkSpec(kind: HimachalLandmarkKind): HimachalLandmarkSpec {
  const spec = HIMACHAL_LANDMARK_CATALOG.find((s) => s.kind === kind);
  if (!spec) throw new Error(`unknown Himachal landmark: ${kind}`);
  return spec;
}
