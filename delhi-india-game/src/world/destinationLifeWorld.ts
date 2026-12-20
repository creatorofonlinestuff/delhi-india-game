/**
 * Procedural 3D hill-station hub: heritage resort, reception, terrace cafe,
 * bonfire courtyard, Mall Road promenade and a marked trek trail. Built from
 * shared primitives so the whole destination set piece stays cheap to render.
 */
import * as THREE from 'three';
import type { DestinationLodge, TrekWaypoint } from '../sim/destinationLife';

export interface TrekMarkerHandle {
  id: string;
  kind: TrekWaypoint['kind'];
  mesh: THREE.Mesh;
  localX: number;
  localZ: number;
  elevationGainM: number;
}

export interface DestinationHubHandle {
  group: THREE.Group;
  reception: THREE.Object3D;
  cafe: THREE.Object3D;
  bonfire: THREE.Object3D;
  balcony: THREE.Object3D;
  trailhead: THREE.Object3D;
  promenadeAnchor: THREE.Object3D;
  waypointMarkers: TrekMarkerHandle[];
  glowParts: THREE.Mesh[];
  lanterns: THREE.Mesh[];
  walkers: THREE.Group[];
}

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 7),
  cone4: new THREE.ConeGeometry(0.7, 1, 4),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  dome: new THREE.SphereGeometry(0.5, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 14),
  capsule: new THREE.CapsuleGeometry(0.32, 0.9, 4, 8),
};

const M = {
  stone: new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.95 }),
  stoneDark: new THREE.MeshStandardMaterial({ color: 0x5c5852, roughness: 0.95 }),
  plaster: new THREE.MeshStandardMaterial({ color: 0xe8dfcf, roughness: 0.9 }),
  plasterWarm: new THREE.MeshStandardMaterial({ color: 0xd8c3a3, roughness: 0.92 }),
  slate: new THREE.MeshStandardMaterial({ color: 0x37424c, roughness: 0.86 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6b4529, roughness: 0.92 }),
  woodLight: new THREE.MeshStandardMaterial({ color: 0xa97f52, roughness: 0.9 }),
  pine: new THREE.MeshStandardMaterial({ color: 0x1f3d2b, roughness: 0.94 }),
  pineLight: new THREE.MeshStandardMaterial({ color: 0x2f5b3a, roughness: 0.94 }),
  trunk: new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.95 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x7c8794, metalness: 0.5, roughness: 0.45 }),
  grass: new THREE.MeshStandardMaterial({ color: 0x4d6b3a, roughness: 0.98 }),
  fabric: new THREE.MeshStandardMaterial({ color: 0xb4472e, roughness: 0.85 }),
  dog: new THREE.MeshStandardMaterial({ color: 0xb08d63, roughness: 0.9 }),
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

function glowMat(color: number, intensity = 0.5): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.4,
  });
}

function deodar(x: number, y: number, z: number, h = 8, mat = M.pine): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(G.cyl6, M.trunk, 0, h * 0.18, 0, 0.24, h * 0.36, 0.24));
  for (let i = 0; i < 3; i++) {
    g.add(
      mesh(
        G.cone,
        i === 1 ? M.pineLight : mat,
        0,
        h * (0.38 + i * 0.2),
        0,
        h * (0.4 - i * 0.08),
        h * 0.46,
        h * (0.4 - i * 0.08)
      )
    );
  }
  g.position.set(x, y, z);
  return g;
}

function walker(phase: number, color: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  g.add(mesh(G.capsule, body, 0, 0.9, 0, 1, 1, 1));
  g.add(mesh(G.sphere, M.woodLight, 0, 1.62, 0, 0.42, 0.46, 0.42));
  g.userData.phase = phase;
  return g;
}

export function createDestinationHub(
  lodge: DestinationLodge,
  _terrainHeightAt?: (x: number, z: number) => number
): DestinationHubHandle {
  const group = new THREE.Group();
  group.name = `destination_hub_${lodge.id}`;
  const glowParts: THREE.Mesh[] = [];
  const lanterns: THREE.Mesh[] = [];

  const windowGlow = glowMat(0xffd27a, 0.5);

  // --- Heritage resort main block ---------------------------------------
  group.add(mesh(G.box, M.stone, 0, 0.4, -17, 26, 0.8, 14));
  group.add(mesh(G.box, M.plaster, 0, 3.3, -18, 22, 6.2, 11));
  group.add(mesh(G.box, M.plasterWarm, 0, 7.0, -18, 15, 2.2, 8.5));
  group.add(mesh(G.cone4, M.slate, 0, 9.2, -18, 18, 3.0, 11, Math.PI / 4));
  group.add(mesh(G.box, M.wood, 0, 3.2, -12.4, 22.6, 0.35, 0.6));
  group.add(mesh(G.box, M.wood, 0, 6.5, -12.4, 22.6, 0.3, 0.6));
  for (const x of [-8, -3, 3, 8]) {
    for (const y of [2.4, 5.4]) {
      const win = mesh(G.box, windowGlow, x, y, -12.28, 2.2, 1.5, 0.12);
      group.add(win);
      glowParts.push(win);
    }
  }
  const balcony = new THREE.Group();
  balcony.name = 'resort_balcony';
  balcony.position.set(0, 6.9, -11.2);
  balcony.add(mesh(G.box, M.wood, 0, 0, 0, 13, 0.22, 3.2));
  balcony.add(mesh(G.box, M.woodLight, 0, 0.55, 1.55, 13, 1.1, 0.14));
  for (const x of [-6, -3, 0, 3, 6]) {
    balcony.add(mesh(G.cyl6, M.wood, x, 0.55, 1.55, 0.12, 1.1, 0.12));
  }
  for (const x of [-4.5, 4.5]) {
    balcony.add(mesh(G.box, M.woodLight, x, 0.55, -0.8, 1.4, 0.6, 0.8));
  }
  group.add(balcony);

  // --- Reception kiosk ---------------------------------------------------
  const reception = new THREE.Group();
  reception.name = 'reception_desk';
  reception.position.set(12.5, 0, -8);
  reception.add(mesh(G.box, M.wood, 0, 0.6, 0, 4.2, 1.2, 1.2));
  reception.add(mesh(G.box, M.plasterWarm, 0, 2.0, 0, 5.2, 2.8, 3.4));
  reception.add(mesh(G.cone4, M.slate, 0, 4.0, 0, 6.2, 1.6, 4.2, Math.PI / 4));
  const recSign = mesh(G.box, glowMat(0xffb84d, 0.8), 0, 2.6, 1.75, 3.6, 0.5, 0.1);
  reception.add(recSign);
  glowParts.push(recSign);
  group.add(reception);

  // --- Terrace cafe ------------------------------------------------------
  const cafe = new THREE.Group();
  cafe.name = 'terrace_cafe';
  cafe.position.set(13, 0, 4);
  cafe.add(mesh(G.box, M.stone, 0, 0.2, 0, 9, 0.4, 7));
  cafe.add(mesh(G.box, M.plasterWarm, 0, 1.8, -2.6, 8, 3.2, 2.2));
  cafe.add(mesh(G.box, M.fabric, 0, 3.3, 1.0, 8.6, 0.22, 6.2));
  for (const [x, z] of [[-2.4, 1.2], [2.4, 1.2], [0, 2.4]] as const) {
    cafe.add(mesh(G.cyl6, M.wood, x, 0.7, z, 0.28, 0.9, 0.28));
    cafe.add(mesh(G.cyl, M.woodLight, x, 1.25, z, 1.3, 0.14, 1.3));
    cafe.add(mesh(G.cyl6, M.wood, x + 0.7, 0.55, z + 0.5, 0.18, 0.7, 0.18));
  }
  for (let i = 0; i < 8; i++) {
    const bulb = mesh(G.sphere, glowMat(0xffd27a, 0.7), -3.8 + i * 1.1, 3.0 - Math.sin((i / 7) * Math.PI) * 0.35, 3.5, 0.16, 0.16, 0.16);
    cafe.add(bulb);
    glowParts.push(bulb);
    lanterns.push(bulb);
  }
  group.add(cafe);

  // --- Bonfire courtyard -------------------------------------------------
  const bonfire = new THREE.Group();
  bonfire.name = 'bonfire_pit';
  bonfire.position.set(0, 0, -4);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    bonfire.add(mesh(G.sphere, M.stoneDark, Math.cos(a) * 1.5, 0.22, Math.sin(a) * 1.5, 0.55, 0.4, 0.55));
  }
  for (let i = 0; i < 4; i++) {
    const log = mesh(G.cyl6, M.wood, 0, 0.4, 0, 0.22, 2.0, 0.22);
    log.rotation.z = Math.PI / 2.6;
    log.rotation.y = (i / 4) * Math.PI;
    bonfire.add(log);
  }
  const flame = mesh(G.cone, glowMat(0xff7b1c, 0.9), 0, 1.1, 0, 0.8, 1.7, 0.8);
  bonfire.add(flame);
  glowParts.push(flame);
  for (const [x, z] of [[-3, 1], [3, 1], [-2, -2.6], [2.4, -2.4]] as const) {
    bonfire.add(mesh(G.cyl6, M.wood, x, 0.35, z, 0.22, 0.7, 0.22));
    bonfire.add(mesh(G.box, M.woodLight, x, 0.75, z, 1.3, 0.12, 0.5));
  }
  group.add(bonfire);

  // --- Mall Road promenade ----------------------------------------------
  const promenadeAnchor = new THREE.Group();
  promenadeAnchor.name = 'mall_road_promenade';
  promenadeAnchor.position.set(0, 0, 11);
  promenadeAnchor.add(mesh(G.box, M.stone, 0, 0.12, 0, 46, 0.24, 5.4));
  promenadeAnchor.add(mesh(G.box, M.stoneDark, 0, 0.2, 3.0, 46, 0.4, 0.5));
  for (let i = 0; i < 9; i++) {
    const x = -20 + i * 5;
    promenadeAnchor.add(mesh(G.cyl6, M.metal, x, 2.6, 2.2, 0.14, 5.2, 0.14));
    const lamp = mesh(G.sphere, glowMat(0xffe3a3, 0.7), x, 5.1, 2.2, 0.36, 0.36, 0.36);
    promenadeAnchor.add(lamp);
    glowParts.push(lamp);
    lanterns.push(lamp);
    if (i % 2 === 0) {
      promenadeAnchor.add(mesh(G.box, M.wood, x + 2.2, 0.55, -1.2, 2.2, 0.16, 0.6));
      promenadeAnchor.add(mesh(G.box, M.wood, x + 2.2, 0.3, -0.2, 0.16, 0.6, 1.6));
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = -16 + i * 11;
    promenadeAnchor.add(mesh(G.box, M.plasterWarm, x, 2.2, -4.4, 7.4, 4.4, 3.0));
    promenadeAnchor.add(mesh(G.cone4, M.slate, x, 4.8, -4.4, 8.4, 1.6, 3.6, Math.PI / 4));
    const shopGlow = mesh(G.box, windowGlow, x, 2.0, -2.85, 5.4, 1.6, 0.1);
    promenadeAnchor.add(shopGlow);
    glowParts.push(shopGlow);
  }
  group.add(promenadeAnchor);

  const walkers: THREE.Group[] = [];
  const walkerColors = [0x3b6ea5, 0xa53b5b, 0x3b8a5a, 0x8a6b3b];
  for (let i = 0; i < 4; i++) {
    const w = walker(i * 1.7, walkerColors[i]);
    w.position.set(-14 + i * 9, 0.1, 9.6);
    promenadeAnchor.add(w);
    walkers.push(w);
  }
  const dog = new THREE.Group();
  dog.add(mesh(G.capsule, M.dog, 0, 0.35, 0, 1.2, 0.6, 0.9));
  dog.add(mesh(G.sphere, M.dog, 0.5, 0.62, 0, 0.32, 0.32, 0.32));
  dog.position.set(6, 0.1, 10.4);
  promenadeAnchor.add(dog);
  walkers.push(dog);

  // --- Trek trailhead + waypoint markers --------------------------------
  const trailhead = new THREE.Group();
  trailhead.name = 'trek_trailhead';
  trailhead.position.set(-13, 0, -7);
  trailhead.add(mesh(G.cyl6, M.wood, 0, 1.5, 0, 0.22, 3.0, 0.22));
  trailhead.add(mesh(G.box, M.woodLight, 0, 2.6, 0, 4.6, 1.1, 0.18));
  const trailSign = mesh(G.box, glowMat(0x7ee2a8, 0.5), 0, 2.6, 0.1, 4.2, 0.75, 0.06);
  trailhead.add(trailSign);
  glowParts.push(trailSign);
  group.add(trailhead);

  const waypointMarkers: TrekMarkerHandle[] = lodge.trail.waypoints.map((wp, i) => {
    const color =
      wp.kind === 'trailhead'
        ? 0x7ee2a8
        : wp.kind === 'forest'
          ? 0xf4c430
          : wp.kind === 'viewpoint'
            ? 0xf08a3c
            : 0xef5b5b;
    const post = new THREE.Group();
    post.position.set(wp.offsetX, Math.max(0, wp.elevationGainM * 0.08), wp.offsetZ);
    post.add(mesh(G.cyl6, M.wood, 0, 1.2, 0, 0.16, 2.4, 0.16));
    const sign = mesh(G.box, glowMat(color, 0.55), 0, 2.15, 0.08, 1.8, 0.7, 0.1);
    post.add(sign);
    post.add(mesh(G.cone4, M.slate, 0, 2.65, 0.08, 2.0, 0.6, 0.4, Math.PI / 4));
    group.add(post);
    glowParts.push(sign);
    const stone = mesh(G.box, M.stone, 0, 0.1, 0, 1.4, 0.2, 1.0);
    group.add(stone);
    post.userData.markerIndex = i;
    return {
      id: wp.id,
      kind: wp.kind,
      mesh: sign,
      localX: wp.offsetX,
      localZ: wp.offsetZ,
      elevationGainM: wp.elevationGainM,
    };
  });
  // Stepping stones between waypoints (visual trail line).
  for (let i = 0; i < waypointMarkers.length; i++) {
    const a = waypointMarkers[i];
    const b = waypointMarkers[i + 1];
    if (!b) continue;
    const steps = 7;
    for (let k = 1; k < steps; k++) {
      const u = k / steps;
      const x = a.localX + (b.localX - a.localX) * u;
      const z = a.localZ + (b.localZ - a.localZ) * u;
      const y = a.elevationGainM + (b.elevationGainM - a.elevationGainM) * u;
      group.add(mesh(G.box, M.stone, x, Math.max(0.15, y * 0.08), z, 1.1, 0.18, 0.8));
    }
  }

  // Forest dressing around the resort and trail.
  for (const [x, z, h] of [[-22, -12, 9], [-25, 2, 7], [24, -14, 8], [25, 6, 6.5], [-20, -24, 10], [18, -26, 8.5]] as const) {
    group.add(deodar(x, 0, z, h, h > 8 ? M.pine : M.pineLight));
  }

  return {
    group,
    reception,
    cafe,
    bonfire,
    balcony,
    trailhead,
    promenadeAnchor,
    waypointMarkers,
    glowParts,
    lanterns,
    walkers,
  };
}

/**
 * Places trail markers and stepping stones on the real terrain after the hub
 * has been positioned in the world. Returns the summit world position.
 */
export function positionTrekMarkersOnTerrain(
  hub: DestinationHubHandle,
  terrainHeightAt: (x: number, z: number) => number
): THREE.Vector3 {
  hub.group.updateMatrixWorld(true);
  const summit = new THREE.Vector3();
  for (const marker of hub.waypointMarkers) {
    const world = new THREE.Vector3(marker.localX, 0, marker.localZ).applyMatrix4(
      hub.group.matrixWorld
    );
    const terrainY = terrainHeightAt(world.x, world.z);
    const post = hub.group.children.find(
      (c) => c instanceof THREE.Group && c.userData.markerIndex !== undefined && c.children.some((ch) => ch === marker.mesh)
    );
    if (post) post.position.set(marker.localX, terrainY + 0.1, marker.localZ);
    if (marker.kind === 'summit') summit.set(world.x, terrainY, world.z);
  }
  return summit;
}

/** Lantern flicker, promenade strollers and dusk glow. */
export function updateDestinationHub(
  hub: DestinationHubHandle,
  dt: number,
  nightGlow = 0,
  elapsedS = 0
): void {
  const glow = Math.max(0, Math.min(1, nightGlow));
  for (const part of hub.glowParts) {
    if (part.material instanceof THREE.MeshStandardMaterial) {
      part.material.emissiveIntensity = 0.12 + glow * 1.25;
    }
  }
  for (const lantern of hub.lanterns) {
    lantern.scale.setScalar(0.9 + Math.sin(elapsedS * 2.4 + lantern.position.x) * 0.08);
  }
  hub.walkers.forEach((w, i) => {
    const phase = (w.userData.phase as number | undefined) ?? i * 1.7;
    w.position.x = -20 + ((elapsedS * (1.1 + (i % 3) * 0.35) + phase * 4) % 40);
    w.rotation.y = Math.PI / 2;
    w.position.y = 0.1 + Math.abs(Math.sin(elapsedS * 4 + phase)) * 0.06;
  });
}

export interface FootAvatarHandle {
  group: THREE.Group;
  torso: THREE.Object3D;
  head: THREE.Object3D;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
}

export function createFootAvatar(): FootAvatarHandle {
  const group = new THREE.Group();
  group.name = 'foot_avatar';
  const jacket = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.8 });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x2d3748, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc98e6b, roughness: 0.8 });
  const torso = mesh(G.capsule, jacket, 0, 1.05, 0, 1.05, 1.0, 0.85);
  const head = mesh(G.sphere, skin, 0, 1.82, 0, 0.46, 0.5, 0.46);
  head.add(mesh(G.box, M.fabric, 0, 0.22, 0, 0.6, 0.16, 0.6));
  const leftLeg = mesh(G.box, trousers, -0.17, 0.42, 0, 0.22, 0.84, 0.26);
  const rightLeg = mesh(G.box, trousers, 0.17, 0.42, 0, 0.22, 0.84, 0.26);
  const leftArm = mesh(G.box, jacket, -0.42, 1.15, 0, 0.18, 0.78, 0.22);
  const rightArm = mesh(G.box, jacket, 0.42, 1.15, 0, 0.18, 0.78, 0.22);
  group.add(torso, head, leftLeg, rightLeg, leftArm, rightArm);
  group.add(mesh(G.box, M.wood, 0, 0.95, 0.28, 0.6, 0.7, 0.28));
  return { group, torso, head, leftLeg, rightLeg, leftArm, rightArm };
}

export function animateFootAvatar(
  avatar: FootAvatarHandle,
  phaseRad: number,
  speed01: number
): void {
  const swing = Math.sin(phaseRad) * (0.25 + speed01 * 0.65);
  avatar.leftLeg.rotation.x = swing;
  avatar.rightLeg.rotation.x = -swing;
  avatar.leftArm.rotation.x = -swing * 0.8;
  avatar.rightArm.rotation.x = swing * 0.8;
  avatar.torso.position.y = 1.05 + Math.abs(Math.sin(phaseRad)) * 0.045 * speed01;
  avatar.head.position.y = 1.82 + Math.abs(Math.sin(phaseRad)) * 0.045 * speed01;
}
