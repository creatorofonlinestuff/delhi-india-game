import * as THREE from 'three';
import { COCKPIT_VISUAL_CONFIG } from '../config';
import {
  createSignTexture,
  createSpeedLimitTexture,
  MaterialLibrary,
} from './materials';
import type { InterchangeStyle } from './routeGraph';
import { VEHICLE_CATALOG, type PlayerVehicleId } from '../sim/vehicleCatalog';

export type TrafficVehicleKind =
  | 'sedan'
  | 'suv'
  | 'hatch'
  | 'tata_ace'
  | 'motorcycle'
  | 'truck'
  | 'auto';

export interface PlayerCarMesh {
  group: THREE.Group;
  setVehicle: (id: PlayerVehicleId) => void;
  wheels: THREE.Group[];
  frontPivots: THREE.Group[];
  exteriorCabinMeshes: THREE.Object3D[];
  /** Helmeted rider body on the motorcycle exterior (hidden in the first-person bike view). */
  bikeRider: THREE.Object3D | null;
  brakeLights: THREE.MeshStandardMaterial;
  leftIndicatorMat: THREE.MeshStandardMaterial;
  rightIndicatorMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  headlightRigPivot: THREE.Group;
  headlightSpots: THREE.SpotLight[];
  highBeamSpots: THREE.SpotLight[];
  headlightCones: THREE.Mesh[];
  headlightPool: THREE.Mesh;
}

function makeHeadlightPoolTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Twin overlapping soft LED headlight fans fading cleanly to 0 before canvas edge
  for (const cx of [w * 0.36, w * 0.64]) {
    const grad = ctx.createRadialGradient(cx, h * 0.90, 4, cx, h * 0.50, h * 0.46);
    grad.addColorStop(0, 'rgba(248, 250, 252, 0.72)');
    grad.addColorStop(0.32, 'rgba(224, 242, 254, 0.38)');
    grad.addColorStop(0.68, 'rgba(186, 230, 253, 0.11)');
    grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLicensePlateTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, 26, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('IND', 13, 36);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(text, 140, 42);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 14-part sculpted Grand Tourer SUV (pivoted at bottom-center y=0, facing -Z)
 */
export function createPlayerCar(mats: MaterialLibrary): PlayerCarMesh {
  const group = new THREE.Group();
  group.name = 'PlayerGrandTourer';

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6edf5,
    roughness: 0.2,
    metalness: 0.78,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x161a20,
    roughness: 0.62,
    metalness: 0.25,
  });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.35,
    metalness: 0.5,
  });
  const chromeMat = mats.brushedSteel;
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe0f2fe,
    emissiveIntensity: 1.5,
    roughness: 0.12,
  });
  const drlBarMat = new THREE.MeshStandardMaterial({
    color: 0xf0f9ff,
    emissive: 0xbae6fd,
    emissiveIntensity: 1.25,
    roughness: 0.15,
  });
  const brakeLights = new THREE.MeshStandardMaterial({
    color: 0x991b1b,
    emissive: 0xef4444,
    emissiveIntensity: 0.7,
    roughness: 0.25,
  });
  const leftIndicatorMat = new THREE.MeshStandardMaterial({
    color: 0x92400e,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.08,
    roughness: 0.2,
  });
  const rightIndicatorMat = new THREE.MeshStandardMaterial({
    color: 0x92400e,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.08,
    roughness: 0.2,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x17191d,
    roughness: 0.88,
    metalness: 0.05,
  });

  // 1. Contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(2.7, 24),
    mats.contactShadowMat
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  group.add(shadow);

  // 2. Sculpted lower chassis using ExtrudeGeometry side profile
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.18, 0.28);
  bodyShape.lineTo(2.18, 0.28);
  bodyShape.lineTo(2.24, 0.68);
  bodyShape.lineTo(1.76, 0.96);
  bodyShape.lineTo(0.86, 1.03);
  bodyShape.lineTo(0.25, 1.07);
  bodyShape.lineTo(-1.35, 1.07);
  bodyShape.lineTo(-1.98, 0.96);
  bodyShape.lineTo(-2.22, 0.72);
  bodyShape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.78,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.07,
    bevelSegments: 3,
  });
  bodyGeo.translate(0, 0, -0.89);
  bodyGeo.rotateY(Math.PI / 2);
  const bodyMesh = new THREE.Mesh(bodyGeo, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Tapered Panoramic Cabin Greenhouse + Sunroof + Shark-fin + main body shell (hidden in first-person cockpit mode)
  const exteriorCabinMeshes: THREE.Object3D[] = [bodyMesh];

  // Full-width sculpted front hood + inner fender apron so front wheel tops never peek into cockpit view
  const hoodCfg = COCKPIT_VISUAL_CONFIG.hood;
  const cockpitHoodMesh = new THREE.Mesh(
    new THREE.BoxGeometry(hoodCfg.meshW, hoodCfg.meshH, hoodCfg.meshL),
    paintMat
  );
  cockpitHoodMesh.position.set(0, hoodCfg.meshY, hoodCfg.meshZ);
  cockpitHoodMesh.rotation.x = hoodCfg.meshRotX;
  group.add(cockpitHoodMesh);
  exteriorCabinMeshes.push(cockpitHoodMesh);

  const engineBayShield = new THREE.Mesh(
    new THREE.BoxGeometry(hoodCfg.shieldW, hoodCfg.shieldH, hoodCfg.shieldL),
    trimMat
  );
  engineBayShield.position.set(0, hoodCfg.shieldY, hoodCfg.shieldZ);
  group.add(engineBayShield);
  exteriorCabinMeshes.push(engineBayShield);

  // Contoured hood power dome & exterior parked wipers (hidden in cockpit mode in favor of animated cowl wipers)
  const hoodBulge = new THREE.Mesh(
    new THREE.BoxGeometry(hoodCfg.bulgeW, hoodCfg.bulgeH, hoodCfg.bulgeL),
    paintMat
  );
  hoodBulge.position.set(0, hoodCfg.bulgeY, hoodCfg.bulgeZ);
  hoodBulge.rotation.x = hoodCfg.bulgeRotX;
  group.add(hoodBulge);
  exteriorCabinMeshes.push(hoodBulge);

  for (const wx of [-0.26, 0.24]) {
    const wiper = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.02, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 })
    );
    wiper.position.set(wx, 0.90, -1.04);
    wiper.rotation.y = 0.12;
    group.add(wiper);
    exteriorCabinMeshes.push(wiper);
  }
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.44, 2.04),
    mats.darkGlass
  );
  cabin.position.set(0, 1.24, 0.28);
  cabin.castShadow = true;
  group.add(cabin);
  exteriorCabinMeshes.push(cabin);

  const roofCap = new THREE.Mesh(
    new THREE.BoxGeometry(1.44, 0.08, 1.74),
    paintMat
  );
  roofCap.position.set(0, 1.49, 0.24);
  group.add(roofCap);
  exteriorCabinMeshes.push(roofCap);

  const sunroof = new THREE.Mesh(
    new THREE.BoxGeometry(1.06, 0.03, 0.95),
    mats.darkGlass
  );
  sunroof.position.set(0, 1.53, 0.2);
  group.add(sunroof);
  exteriorCabinMeshes.push(sunroof);

  const sharkFin = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.1, 0.22),
    trimMat
  );
  sharkFin.position.set(0, 1.56, 0.95);
  group.add(sharkFin);
  exteriorCabinMeshes.push(sharkFin);

  const rearGlass = new THREE.Mesh(
    new THREE.BoxGeometry(1.38, 0.36, 0.14),
    mats.darkGlass
  );
  rearGlass.position.set(0, 1.21, 1.33);
  rearGlass.rotation.x = 0.42;
  group.add(rearGlass);
  exteriorCabinMeshes.push(rearGlass);

  const spoiler = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.07, 0.26),
    trimMat
  );
  spoiler.position.set(0, 1.49, 1.25);
  group.add(spoiler);
  exteriorCabinMeshes.push(spoiler);

  // 4. Lower Cladding Skirt, Skid Plate & Dual Chrome Exhausts + HR-26 Plate
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(1.96, 0.22, 4.5),
    trimMat
  );
  skirt.position.set(0, 0.34, 0);
  group.add(skirt);

  for (const ex of [-0.56, 0.56]) {
    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.18, 10),
      chromeMat
    );
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex, 0.34, 2.26);
    group.add(pipe);
  }

  const plateMat = new THREE.MeshStandardMaterial({
    map: makeLicensePlateTexture('HR 26 EQ 0001'),
    roughness: 0.35,
  });
  const rearPlate = new THREE.Mesh(
    new THREE.PlaneGeometry(0.48, 0.13),
    plateMat
  );
  rearPlate.position.set(0, 0.62, 2.27);
  group.add(rearPlate);

  const frontPlate = rearPlate.clone();
  frontPlate.rotation.y = Math.PI;
  frontPlate.position.set(0, 0.46, -2.28);
  group.add(frontPlate);

  // 5. Roof Rails (brushed steel)
  for (const sx of [-0.62, 0.62]) {
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.05, 1.66),
      chromeMat
    );
    rail.position.set(sx, 1.54, 0.24);
    group.add(rail);
    exteriorCabinMeshes.push(rail);
  }

  // 6. Front Chrome Grille + Horizontal Slats + Full-Width DRL Light Bar
  const grilleBacking = new THREE.Mesh(
    new THREE.BoxGeometry(1.16, 0.34, 0.08),
    trimMat
  );
  grilleBacking.position.set(0, 0.64, -2.24);
  group.add(grilleBacking);

  for (const sy of [0.56, 0.64, 0.72]) {
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.028, 0.1),
      chromeMat
    );
    slat.position.set(0, sy, -2.24);
    group.add(slat);
  }

  const drlBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.66, 0.04, 0.08),
    drlBarMat
  );
  drlBar.position.set(0, 0.84, -2.23);
  group.add(drlBar);

  // 7. LED Matrix Headlights + Pitch-Stabilized Adaptive Low (110-130° FOV) & 275m High Beam Rig (front -Z)
  const headlightRigPivot = new THREE.Group();
  headlightRigPivot.position.set(0, 0.80, -2.23);
  group.add(headlightRigPivot);

  const headlightSpots: THREE.SpotLight[] = [];
  const highBeamSpots: THREE.SpotLight[] = [];
  const headlightCones: THREE.Mesh[] = [];
  const coneGeo = new THREE.ConeGeometry(2.6, 15.5, 16, 1, true);
  coneGeo.rotateX(Math.PI / 2);
  coneGeo.translate(0, 0, -7.75);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  for (const sx of [-0.68, 0.68]) {
    const hl = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.11, 0.09),
      headlightMat
    );
    hl.position.set(sx, 0.76, -2.23);
    group.add(hl);

    // Front & rear amber turn indicator LED bars
    const indMat = sx < 0 ? leftIndicatorMat : rightIndicatorMat;
    const frontInd = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.055, 0.095), indMat);
    frontInd.position.set(sx < 0 ? -0.82 : 0.82, 0.77, -2.235);
    group.add(frontInd);

    const rearInd = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.095), indMat);
    rearInd.position.set(sx < 0 ? -0.82 : 0.82, 0.87, 2.24);
    group.add(rearInd);

    // Wide horizontal low-beam spread (half-angle ~60 deg -> 120 deg full FOV, widening to 128 deg on hills)
    const lowSpot = new THREE.SpotLight(0xeef6ff, 0, 118, Math.PI / 3, 0.62, 1.05);
    lowSpot.position.set(sx, 0.02, -0.05);
    lowSpot.target.position.set(sx * 1.45, -0.82, -28);
    lowSpot.castShadow = false;
    headlightRigPivot.add(lowSpot);
    headlightRigPivot.add(lowSpot.target);
    headlightSpots.push(lowSpot);

    // Long-range focused high-beam throw (275m+ for unlit Haryana highway)
    const highSpot = new THREE.SpotLight(0xf8fbff, 0, 275, 0.288, 0.42, 0.92);
    highSpot.position.set(sx, 0.03, -0.06);
    highSpot.target.position.set(sx * 0.55, -0.45, -140);
    highSpot.castShadow = false;
    headlightRigPivot.add(highSpot);
    headlightRigPivot.add(highSpot.target);
    highBeamSpots.push(highSpot);

    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(sx, -0.06, -0.05);
    cone.rotation.x = -0.045;
    cone.visible = false;
    headlightRigPivot.add(cone);
    headlightCones.push(cone);
  }

  // Ground light projection pool so night highway & hill beams visibly illuminate wide curbs and asphalt
  const poolGeo = new THREE.PlaneGeometry(24, 48);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    map: makeHeadlightPoolTexture(),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const headlightPool = new THREE.Mesh(poolGeo, poolMat);
  headlightPool.position.set(0, -0.72, -22.5);
  headlightPool.visible = false;
  headlightRigPivot.add(headlightPool);

  // 8. LED Taillight Bar (rear +Z)
  const tailBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.72, 0.11, 0.08),
    brakeLights
  );
  tailBar.position.set(0, 0.92, 2.24);
  group.add(tailBar);

  // 9. Side Mirrors + Fender Arch Flares (hidden in cockpit mode where cockpit ORVM renders)
  for (const sx of [-0.97, 0.97]) {
    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.11, 0.14),
      paintMat
    );
    mirror.position.set(sx, 1.07, -0.55);
    group.add(mirror);
    exteriorCabinMeshes.push(mirror);
  }

  // 10. 4 Composite Wheels (Tire + Brushed Alloy 5-Spoke Rim + Red Brake Caliper)
  const wheels: THREE.Group[] = [];
  const frontPivots: THREE.Group[] = [];
  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.27, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.28, 14);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.29, 0.44, 0.045);

  const wheelPositions: Array<[number, number, number, boolean]> = [
    [-0.93, 0.38, -1.36, true],
    [0.93, 0.38, -1.36, true],
    [-0.93, 0.38, 1.38, false],
    [0.93, 0.38, 1.38, false],
  ];

  for (const [wx, wy, wz, isFront] of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const wheelGroup = new THREE.Group();

    const tire = new THREE.Mesh(tireGeo, tireMat);
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    const spokeA = new THREE.Mesh(spokeGeo, chromeMat);
    const spokeB = new THREE.Mesh(spokeGeo, chromeMat);
    spokeB.rotation.x = Math.PI / 3;
    const spokeC = new THREE.Mesh(spokeGeo, chromeMat);
    spokeC.rotation.x = -Math.PI / 3;

    const caliper = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.15, 0.12),
      caliperMat
    );
    caliper.position.set(wx < 0 ? 0.04 : -0.04, 0.11, 0.12);

    wheelGroup.add(tire, rim, spokeA, spokeB, spokeC);
    pivot.add(wheelGroup, caliper);
    group.add(pivot);
    wheels.push(wheelGroup);
    if (isFront) frontPivots.push(pivot);
  }

  const exterior = new THREE.Group();
  for (const child of [...group.children]) exterior.add(child);
  group.add(exterior);
  // Headlight rig stays on the shared root so the bike is also lit at night.
  group.add(headlightRigPivot);
  const bike = createTrafficCar(0x287e9a, 'motorcycle', mats);
  bike.visible = false;
  group.add(bike);
  const bikeRider = bike.getObjectByName('traffic_rider') ?? null;
  const setVehicle = (id: PlayerVehicleId) => {
    const spec = VEHICLE_CATALOG[id];
    exterior.visible = id !== 'bike';
    bike.visible = id === 'bike';
    exterior.scale.set(spec.widthScale, spec.heightScale, spec.lengthScale);
  };
  return {
    group,
    setVehicle,
    wheels,
    frontPivots,
    exteriorCabinMeshes,
    bikeRider,
    brakeLights,
    leftIndicatorMat,
    rightIndicatorMat,
    headlightMat,
    headlightRigPivot,
    headlightSpots,
    highBeamSpots,
    headlightCones,
    headlightPool,
  };
}

/**
 * Multi-part authentic Indian Highway Traffic Vehicles:
 * - sedan / suv / hatch
 * - tata_ace (yellow/green commercial mini-truck with stacked blue tarpaulin cargo)
 * - motorcycle (with helmeted rider)
 * - truck (tall covered Indian freight carrier)
 * - auto (classic green-yellow 3-wheeler auto-rickshaw)
 */
export function createTrafficCar(
  colorHex: number,
  kind: TrafficVehicleKind,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.3,
    metalness: 0.55,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.9,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.85,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfef9c3,
    emissiveIntensity: 1.05,
  });

  if (kind === 'motorcycle') {
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 12),
      mats.contactShadowMat
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    g.add(shadow);

    const wheelGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.14, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const wz of [-0.68, 0.68]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(0, 0.31, wz);
      g.add(w);
    }

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.36, 1.38),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.6 })
    );
    frame.position.set(0, 0.56, 0);
    g.add(frame);

    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.22, 0.46),
      bodyMat
    );
    tank.position.set(0, 0.82, -0.22);
    g.add(tank);

    const exhaust = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.055, 0.88, 8),
      mats.brushedSteel
    );
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(0.18, 0.36, 0.34);
    g.add(exhaust);

    const handlebar = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.05, 0.06),
      mats.brushedSteel
    );
    handlebar.position.set(0, 1.02, -0.45);
    g.add(handlebar);

    const headlamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.1, 10),
      headMat
    );
    headlamp.rotation.x = Math.PI / 2;
    headlamp.position.set(0, 0.92, -0.62);
    g.add(headlamp);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.06), tailMat);
    tail.position.set(0, 0.72, 0.74);
    g.add(tail);

    // Helmeted rider in grey t-shirt & dark jeans (named so the player's bike can
    // hide the rider in first-person cockpit view without touching the bike itself)
    const rider = new THREE.Group();
    rider.name = 'traffic_rider';
    const torso = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.54, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85 })
    );
    torso.position.set(0, 1.24, 0.08);
    torso.rotation.x = 0.22;
    rider.add(torso);

    const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88 });
    for (const lx of [-0.15, 0.15]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.18), legMat);
      leg.position.set(lx, 0.76, 0.05);
      leg.rotation.x = -0.35;
      rider.add(leg);
    }

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.25, metalness: 0.4 })
    );
    helmet.position.set(0, 1.62, -0.02);
    rider.add(helmet);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.09, 0.14),
      mats.darkGlass
    );
    visor.position.set(0, 1.62, -0.1);
    rider.add(visor);
    g.add(rider);
    return g;
  }

  if (kind === 'tata_ace') {
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 16),
      mats.contactShadowMat
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    g.add(shadow);

    const yellowCabMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.38, metalness: 0.22 });
    const greenApronMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.42, metalness: 0.2 });
    const tarpBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.78 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.7 });

    // Cab lower green apron & upper yellow cabin
    const apron = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.56, 1.48), greenApronMat);
    apron.position.set(0, 0.56, -1.16);
    apron.castShadow = true;
    const upperCab = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.92, 1.38), yellowCabMat);
    upperCab.position.set(0, 1.28, -1.14);
    upperCab.castShadow = true;
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.54, 0.12), mats.darkGlass);
    windshield.position.set(0, 1.36, -1.8);
    windshield.rotation.x = -0.14;
    g.add(apron, upperCab, windshield);

    // Front bumper + headlights
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.18, 0.16), tireMat);
    bumper.position.set(0, 0.36, -1.92);
    g.add(bumper);
    for (const hx of [-0.54, 0.54]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.08), headMat);
      hl.position.set(hx, 0.62, -1.91);
      g.add(hl);
    }

    // Rear open-bed rail + stacked blue tarpaulin cargo + brown crates + strapped rope lines
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.44, 2.25), greenApronMat);
    deck.position.set(0, 0.72, 0.78);
    const cargoBody = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.28, 2.15), tarpBlueMat);
    cargoBody.position.set(0, 1.54, 0.78);
    cargoBody.castShadow = true;
    const roofStack = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.36, 2.95), mats.warmTimber);
    roofStack.position.set(0, 2.28, 0.25);
    g.add(deck, cargoBody, roofStack);

    for (const rz of [-0.25, 0.45, 1.15, 1.7]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(1.62, 1.34, 0.05), ropeMat);
      strap.position.set(0, 1.56, rz);
      g.add(strap);
    }

    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.06), tailMat);
    tail.position.set(0, 0.56, 1.92);
    g.add(tail);

    const wheelGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.2, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[-0.74, -1.22], [0.74, -1.22], [-0.74, 1.18], [0.74, 1.18]]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(wx, 0.29, wz);
      g.add(w);
    }
    return g;
  }

  if (kind === 'truck') {
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(3.4, 16),
      mats.contactShadowMat
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    g.add(shadow);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.15, 2.0), bodyMat);
    cab.position.set(0, 1.52, -2.55);
    cab.castShadow = true;
    const win = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.72, 0.14), mats.darkGlass);
    win.position.set(0, 1.95, -3.52);
    const cargo = new THREE.Mesh(
      new THREE.BoxGeometry(2.38, 2.35, 4.95),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78 })
    );
    cargo.position.set(0, 1.85, 0.95);
    cargo.castShadow = true;
    const tarpCrown = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.42, 4.98),
      new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.74 })
    );
    tarpCrown.position.set(0, 3.12, 0.95);
    const rearBar = new THREE.Mesh(
      new THREE.BoxGeometry(2.24, 0.28, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 })
    );
    rearBar.position.set(0, 0.68, 3.48);
    g.add(cab, win, cargo, tarpCrown, rearBar);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 0.06), tailMat);
    tail.position.set(0, 0.92, 3.47);
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.18, 0.06), headMat);
    head.position.set(0, 0.78, -3.57);
    g.add(tail, head);

    const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.28, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[-1.08, -2.4], [1.08, -2.4], [-1.08, 0.85], [1.08, 0.85], [-1.08, 2.35], [1.08, 2.35]]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(wx, 0.46, wz);
      g.add(w);
    }
    return g;
  }

  if (kind === 'auto') {
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 12),
      mats.contactShadowMat
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    g.add(shadow);

    const greenBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.78, 2.25),
      new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.42 })
    );
    greenBody.position.set(0, 0.62, 0);
    const yellowRoof = new THREE.Mesh(
      new THREE.BoxGeometry(1.26, 0.65, 2.05),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 })
    );
    yellowRoof.position.set(0, 1.3, 0.06);
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.48, 0.1), mats.darkGlass);
    win.position.set(0, 1.24, -1.04);
    win.rotation.x = -0.18;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), headMat);
    head.rotation.x = Math.PI / 2;
    head.position.set(0, 0.68, -1.16);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.06), tailMat);
    tail.position.set(0, 0.56, 1.15);
    g.add(greenBody, yellowRoof, win, head, tail);

    const wheelGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[0, -0.82], [-0.58, 0.72], [0.58, 0.72]]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(wx, 0.24, wz);
      g.add(w);
    }
    return g;
  }

  // Refined Passenger Cars (Sedan / SUV / Hatch)
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(2.3, 16),
    mats.contactShadowMat
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  g.add(shadow);

  const length = kind === 'suv' ? 4.45 : kind === 'sedan' ? 4.35 : 3.72;
  const bodyH = kind === 'suv' ? 0.72 : 0.56;
  const cabinH = kind === 'suv' ? 0.52 : 0.44;
  const cabinLen = kind === 'hatch' ? 2.15 : 1.92;

  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(1.84, bodyH, length),
    bodyMat
  );
  chassis.position.y = 0.28 + bodyH * 0.5;
  chassis.castShadow = true;
  g.add(chassis);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.54, cabinH, cabinLen),
    mats.darkGlass
  );
  cabin.position.set(0, 0.28 + bodyH + cabinH * 0.46, 0.18);
  g.add(cabin);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.08, cabinLen * 0.88),
    bodyMat
  );
  roof.position.set(0, 0.28 + bodyH + cabinH * 0.94, 0.18);
  g.add(roof);

  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(1.52, 0.12, 0.06),
    tailMat
  );
  tail.position.set(0, 0.58, length * 0.5 + 0.02);
  g.add(tail);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.12, 0.06),
    headMat
  );
  head.position.set(0, 0.54, -length * 0.5 - 0.02);
  g.add(head);

  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelZ = length * 0.31;
  for (const [wx, wz] of [
    [-0.88, -wheelZ],
    [0.88, -wheelZ],
    [-0.88, wheelZ],
    [0.88, wheelZ],
  ]) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, 0.34, wz);
    g.add(w);
  }

  return g;
}

/**
 * Iconic Dwarka Expressway (NH-248BB) Blue-Grey Steel Warren-Truss Bridge Span (image_776f2c5f.png)
 */
export function createDwarkaWarrenTrussBridge(
  roadWidth: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const halfW = roadWidth * 0.5 + 1.3;
  const trussLen = 46;
  const trussH = 8.4;
  const bays = 6;
  const bayLen = trussLen / bays;
  const steelBlueMat = new THREE.MeshStandardMaterial({
    color: 0x4b637e,
    roughness: 0.42,
    metalness: 0.72,
  });

  for (const sx of [-halfW, halfW]) {
    // Bottom & top steel chords
    const bottomChord = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.65, trussLen),
      steelBlueMat
    );
    bottomChord.position.set(sx, 0.35, 0);
    const topChord = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.68, trussLen - bayLen * 0.8),
      steelBlueMat
    );
    topChord.position.set(sx, trussH, 0);
    g.add(bottomChord, topChord);

    for (let i = 0; i <= bays; i++) {
      const z = -trussLen * 0.5 + i * bayLen;
      const isEnd = i === 0 || i === bays;
      if (!isEnd) {
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.45, trussH, 0.45),
          steelBlueMat
        );
        post.position.set(sx, trussH * 0.5, z);
        g.add(post);
      }

      if (i < bays) {
        const zNext = z + bayLen;
        const p1 = new THREE.Vector3(sx, i % 2 === 0 ? 0.4 : trussH, z);
        const p2 = new THREE.Vector3(sx, i % 2 === 0 ? trussH : 0.4, zNext);
        const dir = p2.clone().sub(p1);
        const diag = new THREE.Mesh(
          new THREE.BoxGeometry(0.38, dir.length(), 0.38),
          steelBlueMat
        );
        diag.position.copy(p1).addScaledVector(dir, 0.5);
        diag.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir.normalize()
        );
        g.add(diag);
      }
    }
  }

  // Overhead cross-portal bracings & X-struts
  for (let i = 1; i < bays; i++) {
    const z = -trussLen * 0.5 + i * bayLen;
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(halfW * 2 + 0.6, 0.56, 0.56),
      steelBlueMat
    );
    beam.position.set(0, trussH, z);
    g.add(beam);
  }

  const plateSign = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 1.45, 0.22),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({
        map: createSignTexture('NH 248BB', 'DWARKA EXPRESSWAY', 'STEEL TRUSS VIADUCT', '#0b4ea2'),
        roughness: 0.35,
      }),
      createSignTexture('NH 248BB', 'DWARKA EXPRESSWAY', 'STEEL TRUSS VIADUCT', '#0b4ea2')
    )
  );
  plateSign.position.set(0, trussH - 1.15, -trussLen * 0.5 + bayLen * 0.55);
  g.add(plateSign);

  return g;
}

/**
 * White Building (Tata Primanti inspired Gurugram start landmark with textured residential/glass towers)
 */
export function createWhiteBuildingLandmark(mats: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WhiteBuildingGurugram';

  const lawnMat = new THREE.MeshStandardMaterial({
    color: 0x3b6e3c,
    roughness: 0.9,
  });
  const lawn = new THREE.Mesh(new THREE.BoxGeometry(74, 0.35, 56), lawnMat);
  lawn.position.set(0, 0.18, 0);
  lawn.receiveShadow = true;
  group.add(lawn);

  const podium = new THREE.Mesh(
    new THREE.BoxGeometry(62, 5.4, 44),
    mats.stoneWall
  );
  podium.position.set(0, 2.7, -2);
  podium.receiveShadow = true;
  group.add(podium);

  const podiumGlass = new THREE.Mesh(
    new THREE.BoxGeometry(58, 3.6, 44.3),
    mats.darkGlass
  );
  podiumGlass.position.set(0, 2.8, -2);
  group.add(podiumGlass);

  const towerSpecs: Array<[number, number, number, boolean]> = [
    [-19, 44, -6, false],
    [0, 62, -10, true],
    [19, 40, -5, false],
  ];
  for (const [tx, th, tz, isCenter] of towerSpecs) {
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(13.5, th, 13.5),
      isCenter ? mats.buildingGlassMat : mats.buildingApartmentMat
    );
    tower.position.set(tx, 5.4 + th / 2, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    group.add(tower);

    const glassCore = new THREE.Mesh(
      new THREE.BoxGeometry(isCenter ? 8.2 : 13.7, th * 0.92, isCenter ? 13.7 : 6.2),
      mats.darkGlass
    );
    glassCore.position.set(tx, 5.4 + th / 2, tz);
    group.add(glassCore);

    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(14.6, 1.8, 14.6),
      mats.whiteFacade
    );
    crown.position.set(tx, 5.4 + th + 0.9, tz);
    group.add(crown);

    const spire = new THREE.Mesh(
      new THREE.BoxGeometry(6.5, 2.8, 6.5),
      mats.brushedSteel
    );
    spire.position.set(tx, 5.4 + th + 3.1, tz);
    group.add(spire);
  }

  // Entry porte-cochere & security boom barrier
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(22, 0.95, 10.5),
    mats.whiteFacade
  );
  canopy.position.set(0, 6.4, 21.5);
  group.add(canopy);
  for (const px of [-8.8, 8.8]) {
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.65, 6.4, 12),
      mats.concreteViaduct
    );
    pillar.position.set(px, 3.2, 23.5);
    group.add(pillar);
  }

  const gateHouse = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 2.8, 3.4),
    mats.buildingCommercialMat
  );
  gateHouse.position.set(-13, 1.4, 25);
  group.add(gateHouse);

  const boomArm = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 0.14, 0.14),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 })
  );
  boomArm.position.set(-7.5, 1.35, 25);
  boomArm.rotation.z = 0.38; // raised open for departure
  group.add(boomArm);

  const signTex = createSignTexture(
    'SECTOR 72',
    'WHITE BUILDING',
    'GURUGRAM · START POINT',
    '#0f172a'
  );
  const signMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.35,
    }),
    signTex
  );
  const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.3), signMat);
  signBoard.position.set(0, 8.0, 27.0);
  group.add(signBoard);

  return group;
}

/**
 * Perpendicular Elevated Flyover Crossing Overpass Bridge
 */
export function createCrossFlyoverBridge(
  mainRoadWidth: number,
  crossWidth: number,
  clearanceY: number,
  label: string,
  mats: MaterialLibrary,
  bridgeSpanOverride?: number
): THREE.Group {
  const g = new THREE.Group();
  const bridgeSpan = bridgeSpanOverride ?? Math.max(84, mainRoadWidth + 56);

  // Cast-concrete box-girder overpass deck + recessed soffit beams
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(bridgeSpan, 1.45, crossWidth),
    mats.concreteViaduct
  );
  deck.position.y = clearanceY;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  for (const bz of [-crossWidth * 0.36, 0, crossWidth * 0.36]) {
    const girderRib = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan - 0.8, 0.42, 1.1),
      mats.concreteViaduct
    );
    girderRib.position.set(0, clearanceY - 0.82, bz);
    g.add(girderRib);
  }

  // Asphalt top ribbon on cross flyover
  const crossRoad = new THREE.Mesh(
    new THREE.BoxGeometry(bridgeSpan - 0.5, 0.14, crossWidth - 1.8),
    mats.asphaltExpressway
  );
  crossRoad.position.y = clearanceY + 0.78;
  g.add(crossRoad);

  // Concrete crash parapets + alternating green/white acoustic screens along cross bridge edges (image_98525ecc.png)
  for (const pz of [-crossWidth * 0.48, crossWidth * 0.48]) {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan, 1.05, 0.45),
      mats.njBarrier
    );
    wall.position.set(0, clearanceY + 1.24, pz);
    g.add(wall);

    const acousticPanel = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan - 1.0, 1.45, 0.14),
      mats.flyoverGreenWhitePanelMat
    );
    acousticPanel.position.set(0, clearanceY + 2.48, pz);
    g.add(acousticPanel);
  }

  // Supporting piers with tapered hammerhead caps + yellow/black pier base safety bumpers
  const halfClear = mainRoadWidth * 0.5 + 4.2;
  for (const px of [-halfClear, halfClear, -bridgeSpan * 0.43, bridgeSpan * 0.43]) {
    // Tapered hammerhead pier cap spanning across flyover width
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.25, crossWidth * 0.86),
      mats.concreteViaduct
    );
    cap.position.set(px, clearanceY - 1.38, 0);
    g.add(cap);

    for (const pz of [-crossWidth * 0.28, crossWidth * 0.28]) {
      const pier = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 1.08, clearanceY + 1.4, 12),
        mats.concreteViaduct
      );
      pier.position.set(px, clearanceY * 0.5 - 0.85, pz);
      g.add(pier);

      const bumper = new THREE.Mesh(
        new THREE.CylinderGeometry(1.16, 1.22, 1.4, 12),
        mats.pierBumperMat
      );
      bumper.position.set(px, 0.7, pz);
      g.add(bumper);
    }
  }

  // NHAI Royal Blue overhead fascia sign facing oncoming drivers
  const signTex = createSignTexture('FLYOVER', label, 'INTERCHANGE CORRIDOR', '#0b4ea2');
  const signMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.44, metalness: 0.04 }),
    signTex
  );
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 3.3), signMat);
  sign.position.set(0, clearanceY + 1.28, crossWidth * 0.5 + 0.28);
  g.add(sign);

  const signBack = sign.clone();
  signBack.rotation.y = Math.PI;
  signBack.position.z = -crossWidth * 0.5 - 0.28;
  g.add(signBack);

  return g;
}

/**
 * Multi-lane FASTag Toll Plaza
 */
export function createTollPlaza(
  name: string,
  roadWidth: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const span = roadWidth + 6;

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(span, 1.4, 7.2),
    mats.whiteFacade
  );
  roof.position.y = 6.5;
  roof.castShadow = true;
  g.add(roof);

  const fasciaMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.38,
  });
  const fascia = new THREE.Mesh(
    new THREE.BoxGeometry(span + 0.3, 0.95, 7.4),
    fasciaMat
  );
  fascia.position.y = 6.8;
  g.add(fascia);

  const signTex = createSignTexture(
    'FASTag',
    name,
    'SLOW · AUTOMATED TOLL LANES',
    '#1e3a8a'
  );
  const signMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.3,
    }),
    signTex
  );
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 3.6), signMat);
  signMesh.position.set(0, 8.8, 3.75);
  g.add(signMesh);
  const signBack = signMesh.clone();
  signBack.rotation.y = Math.PI;
  signBack.position.z = -3.75;
  g.add(signBack);

  const laneCount = roadWidth >= 22 ? 5 : 3;
  const boothOffsets: number[] = [];
  for (let i = 0; i < laneCount; i++) {
    const frac = i / (laneCount - 1) - 0.5;
    boothOffsets.push(frac * (roadWidth * 0.92));
  }

  const yellowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.45,
  });
  const greenGlowMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 1.3,
  });

  for (const bx of boothOffsets) {
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.5, 8.0),
      yellowMat
    );
    island.position.set(bx, 0.25, 0);
    g.add(island);

    const booth = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 2.7, 3.2),
      mats.whiteFacade
    );
    booth.position.set(bx, 1.85, 0);
    g.add(booth);

    const pillar = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 6.2, 0.55),
      mats.brushedSteel
    );
    pillar.position.set(bx, 3.1, 2.4);
    g.add(pillar);

    const beacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.28, 0.28),
      greenGlowMat
    );
    beacon.position.set(bx, 5.45, 3.75);
    g.add(beacon);
  }

  return g;
}

/**
 * Raised Yellow/Black Speed Breaker Strip
 */
export function createSpeedBreaker(
  roadWidth: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const hump = new THREE.Mesh(
    new THREE.CylinderGeometry(
      0.32,
      0.32,
      roadWidth * 0.94,
      10,
      1,
      false,
      0,
      Math.PI
    ),
    mats.speedBreaker
  );
  hump.rotation.z = Math.PI / 2;
  hump.rotation.y = Math.PI / 2;
  hump.scale.set(1, 0.45, 2.4);
  hump.position.y = 0.02;
  g.add(hump);

  const bollardMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.45,
  });
  for (const bx of [-roadWidth * 0.52, roadWidth * 0.52]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 1.15, 8),
      bollardMat
    );
    post.position.set(bx, 0.57, 0);
    g.add(post);
  }
  return g;
}

/**
 * Highway Wayside Amenity / Rest Stop
 */
export function createRestStop(name: string, mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const apron = new THREE.Mesh(
    new THREE.BoxGeometry(24, 0.14, 38),
    mats.concreteViaduct
  );
  apron.position.set(18, 0.07, 0);
  g.add(apron);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(15, 0.75, 20),
    mats.whiteFacade
  );
  roof.position.set(22, 5.5, 0);
  g.add(roof);
  const orangeBand = new THREE.Mesh(
    new THREE.BoxGeometry(15.3, 0.48, 20.3),
    new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4 })
  );
  orangeBand.position.set(22, 5.95, 0);
  g.add(orangeBand);

  for (const pz of [-6.5, 6.5]) {
    for (const px of [17, 27]) {
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.36, 5.3, 10),
        mats.brushedSteel
      );
      col.position.set(px, 2.65, pz);
      g.add(col);
    }
  }

  const cafe = new THREE.Mesh(
    new THREE.BoxGeometry(10, 4.4, 18),
    mats.warmTimber
  );
  cafe.position.set(26, 2.2, -13);
  g.add(cafe);
  const windowBand = new THREE.Mesh(
    new THREE.BoxGeometry(10.2, 1.9, 13),
    mats.darkGlass
  );
  windowBand.position.set(26, 2.5, -13);
  g.add(windowBand);

  const signTex = createSignTexture(
    'WAYSIDE',
    name,
    'FUEL · FOOD COURT · EV CHARGE',
    '#0369a1'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(9.2, 3.2),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35 }),
      signTex
    )
  );
  sign.position.set(14, 5.6, 10.5);
  sign.rotation.y = -Math.PI / 5;
  g.add(sign);

  return g;
}

/**
 * Saha NH-152 / NH-344 Chowk Milestone & Market Front
 */
export function createSahaChowkLandmark(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(22, 0.4, 28),
    mats.concreteViaduct
  );
  base.position.set(-19, 0.2, 0);
  g.add(base);

  const complex = new THREE.Mesh(
    new THREE.BoxGeometry(14, 7.5, 20),
    mats.whiteFacade
  );
  complex.position.set(-22, 3.8, 0);
  g.add(complex);

  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(14.2, 3.6, 15),
    mats.darkGlass
  );
  glass.position.set(-22, 4.4, 0);
  g.add(glass);

  const signTex = createSignTexture(
    'NH-152 / 344',
    'SAHA JUNCTION',
    'AMBALA · SAHA · PANCHKULA · CHD',
    '#0b4ea2'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(10.5, 3.6),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.44, metalness: 0.04 }),
      signTex
    )
  );
  sign.position.set(-13, 6.2, 0);
  sign.rotation.y = Math.PI / 2;
  g.add(sign);

  return g;
}

/**
 * Iconic Giani Da Dhaba (Dharampur, Himachal)
 */
export function createGianiDhaba(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(22, 0.65, 28),
    mats.stoneWall
  );
  deck.position.set(-16, 0.32, 0);
  g.add(deck);

  const hall = new THREE.Mesh(
    new THREE.BoxGeometry(13, 4.6, 19),
    mats.warmTimber
  );
  hall.position.set(-18, 2.9, 0);
  g.add(hall);

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(13.2, 3.8, 4),
    mats.terracottaRoof
  );
  roof.rotation.y = Math.PI / 4;
  roof.position.set(-18, 7.0, 0);
  g.add(roof);

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(5.8, 0.28, 17),
    mats.dhabaGlow
  );
  awning.position.set(-10.5, 3.9, 0);
  g.add(awning);

  for (let i = -5; i <= 5; i += 5) {
    const table = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.78, 1.5),
      mats.warmTimber
    );
    table.position.set(-9.5, 0.98, i);
    g.add(table);
  }

  const signTex = createSignTexture(
    'DHARAMPUR',
    'GIANI DA DHABA',
    'EST. HIMACHAL · PARATHA & CHAI',
    '#9a3412'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(10.5, 3.8),
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0x3b1806,
      emissiveIntensity: 0.45,
    })
  );
  sign.position.set(-7.5, 5.4, 4.5);
  sign.rotation.y = Math.PI / 2.4;
  g.add(sign);

  return g;
}

/**
 * Parwanoo Timber Trail Ropeway Towers & Cable Cars spanning the NH-5 gorge
 */
export function createParwanooTimberTrail(mats: MaterialLibrary): {
  group: THREE.Group;
  gondolas: THREE.Group[];
} {
  const g = new THREE.Group();
  const gondolas: THREE.Group[] = [];

  for (const sx of [-28, 28]) {
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 1.1, 24, 6),
      mats.brushedSteel
    );
    tower.position.set(sx, 12, 0);
    g.add(tower);

    const crossArm = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.7, 7.2),
      mats.brushedSteel
    );
    crossArm.position.set(sx, 24, 0);
    g.add(crossArm);
  }

  const cableMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
  for (const cz of [-2.4, 2.4]) {
    const cable = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 62, 6),
      cableMat
    );
    cable.rotation.z = Math.PI / 2;
    cable.position.set(0, 24, cz);
    g.add(cable);
  }

  const cabinColors = [0xdc2626, 0xeab308];
  [-2.4, 2.4].forEach((cz, idx) => {
    const gondola = new THREE.Group();
    gondola.position.set(idx === 0 ? -10 : 12, 21.5, cz);
    const hanger = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6),
      mats.brushedSteel
    );
    hanger.position.y = 1.4;
    const car = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 2.0, 1.9),
      new THREE.MeshStandardMaterial({ color: cabinColors[idx], roughness: 0.35 })
    );
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(2.9, 1.0, 1.6),
      mats.darkGlass
    );
    glass.position.y = 0.25;
    gondola.add(hanger, car, glass);
    g.add(gondola);
    gondolas.push(gondola);
  });

  const signTex = createSignTexture(
    'PARWANOO',
    'TIMBER TRAIL ROPEWAY',
    'SHIVALIK GORGE · KAUSHALYA VALLEY',
    '#0f766e'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 3.4),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35 }),
      signTex
    )
  );
  sign.position.set(-15, 7.5, 4);
  sign.rotation.y = Math.PI / 4;
  g.add(sign);

  return { group: g, gondolas };
}

/**
 * Sector 17, Chandigarh — Unmistakable Concrete Piazza, Brise-Soleil Secretariat,
 * Red Sandstone Kerbs, Fountain & Rotating Open Hand Monument
 */
export function createChandigarhSector17(mats: MaterialLibrary): {
  group: THREE.Group;
  openHandHead: THREE.Group;
} {
  const g = new THREE.Group();

  // Wide concrete Sector 17 Piazza Plaza + Chandigarh red sandstone border strips
  const plaza = new THREE.Mesh(
    new THREE.BoxGeometry(58, 0.38, 64),
    mats.concreteViaduct
  );
  plaza.position.set(-28, 0.19, 0);
  g.add(plaza);

  const sandstoneWalk = new THREE.Mesh(
    new THREE.BoxGeometry(8, 0.44, 64),
    mats.chandigarhSandstone
  );
  sandstoneWalk.position.set(-13, 0.22, 0);
  g.add(sandstoneWalk);

  // Heritage brick & corrugated green fence bordering Sector 17 Piazza along boulevard edge (image_1c7f413f.png)
  for (const fz of [-24, 24]) {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 2.25, 16),
      mats.chdCorrugatedFenceMat
    );
    wall.position.set(-10.5, 1.12, fz);
    g.add(wall);
  }

  // Le Corbusier-style Sector 17 SCO / Secretariat blocks with shaded ground-floor colonnade arcades & verandahs
  for (const bz of [-18, 18]) {
    const block = new THREE.Mesh(
      new THREE.BoxGeometry(38, 15, 12),
      mats.buildingChandigarhMat
    );
    block.position.set(-36, 7.6, bz);
    block.castShadow = true;
    block.receiveShadow = true;
    g.add(block);

    // Shaded concrete pedestrian colonnade verandah + square béton brut piers facing Piazza
    const arcadeSlab = new THREE.Mesh(
      new THREE.BoxGeometry(38.6, 0.65, 4.2),
      mats.concreteViaduct
    );
    arcadeSlab.position.set(-36, 4.15, bz + (bz < 0 ? 7.6 : -7.6));
    g.add(arcadeSlab);
    for (let px = -53; px <= -19; px += 4.2) {
      const col = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 4.0, 0.55),
        mats.concreteViaduct
      );
      col.position.set(px, 2.0, bz + (bz < 0 ? 9.2 : -9.2));
      g.add(col);
    }

    const brickWing = new THREE.Mesh(
      new THREE.BoxGeometry(11, 12.2, 12.8),
      mats.chdBrickWallMat
    );
    brickWing.position.set(-51, 6.2, bz);
    g.add(brickWing);

    const roofParapet = new THREE.Mesh(
      new THREE.BoxGeometry(39.4, 1.1, 13.2),
      mats.concreteViaduct
    );
    roofParapet.position.set(-36, 15.6, bz);
    g.add(roofParapet);

    for (let fx = -53; fx <= -19; fx += 3.2) {
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 13, 1.6),
        mats.concreteViaduct
      );
      fin.position.set(fx, 7.8, bz + (bz < 0 ? 6.4 : -6.4));
      g.add(fin);
    }
  }

  // Central Sector 17 Fountain Pool
  const basin = new THREE.Mesh(
    new THREE.CylinderGeometry(7.2, 7.8, 0.85, 24),
    mats.chandigarhSandstone
  );
  basin.position.set(-23, 0.78, 0);
  g.add(basin);

  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(6.6, 6.6, 0.9, 24),
    mats.streamWater
  );
  water.position.set(-23, 0.8, 0);
  g.add(water);

  // Iconic Open Hand Monument (Le Corbusier Chandigarh emblem) with fluted concrete pylon
  const pedestal = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 10.5, 2.2),
    mats.concreteViaduct
  );
  pedestal.position.set(-23, 5.6, 0);
  g.add(pedestal);

  const openHandHead = new THREE.Group();
  openHandHead.position.set(-23, 11.4, 0);

  const palm = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 2.8, 0.45),
    mats.brushedSteel
  );
  palm.position.y = 1.8;
  openHandHead.add(palm);

  const thumb = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.65, 0.45),
    mats.brushedSteel
  );
  thumb.position.set(2.1, 1.3, 0);
  thumb.rotation.z = -0.35;
  openHandHead.add(thumb);

  for (let fi = 0; fi < 4; fi++) {
    const finger = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 2.0 + (fi === 1 ? 0.35 : 0), 0.42),
      mats.brushedSteel
    );
    finger.position.set(-1.15 + fi * 0.78, 4.1, 0);
    openHandHead.add(finger);
  }
  g.add(openHandHead);

  const signTex = createSignTexture(
    'SECTOR 17',
    'CHANDIGARH PIAZZA',
    'OPEN HAND · JAN MARG · THE CITY BEAUTIFUL',
    '#0b4ea2'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(12.5, 4.4),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35 }),
      signTex
    )
  );
  sign.position.set(-12.5, 6.8, 0);
  sign.rotation.y = Math.PI / 2;
  g.add(sign);

  return { group: g, openHandHead };
}

/**
 * 3D Galvanized Steel Space-Frame Box-Truss Gantry Portal (image_321ea49c.png)
 * Four-chord vertical columns + horizontal & diagonal web overhead box girder truss.
 */
export function createTrussGantryFrame(
  span: number,
  height: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const steel = mats.brushedSteel;
  const colHalfW = 0.34;
  const colHalfD = 0.34;
  const chordGeo = new THREE.BoxGeometry(0.11, height, 0.11);
  const horizTieGeo = new THREE.BoxGeometry(colHalfW * 2.1, 0.08, colHalfD * 2.1);
  const plinthGeo = new THREE.BoxGeometry(1.15, 0.85, 1.15);

  for (const sx of [-span * 0.5, span * 0.5]) {
    const plinth = new THREE.Mesh(plinthGeo, mats.concreteViaduct);
    plinth.position.set(sx, 0.425, 0);
    g.add(plinth);

    for (const [cx, cz] of [
      [-colHalfW, -colHalfD],
      [colHalfW, -colHalfD],
      [-colHalfW, colHalfD],
      [colHalfW, colHalfD],
    ]) {
      const chord = new THREE.Mesh(chordGeo, steel);
      chord.position.set(sx + cx, height * 0.5, cz);
      g.add(chord);
    }

    const tiers = 5;
    for (let t = 1; t <= tiers; t++) {
      const ty = (t / (tiers + 0.3)) * height;
      const tie = new THREE.Mesh(horizTieGeo, steel);
      tie.position.set(sx, ty, 0);
      g.add(tie);
    }
  }

  // Overhead 3D space-frame box truss girder
  const beamW = span + 1.2;
  const trussBotY = height - 1.1;
  const trussTopY = height;
  const longChordGeo = new THREE.BoxGeometry(beamW, 0.12, 0.12);
  for (const [by, bz] of [
    [trussBotY, -colHalfD],
    [trussBotY, colHalfD],
    [trussTopY, -colHalfD],
    [trussTopY, colHalfD],
  ]) {
    const chord = new THREE.Mesh(longChordGeo, steel);
    chord.position.set(0, by, bz);
    g.add(chord);
  }

  const bays = Math.max(8, Math.round(beamW / 2.2));
  const bayW = beamW / bays;
  const vertWebGeo = new THREE.BoxGeometry(0.08, trussTopY - trussBotY, colHalfD * 2);
  const diagLen = Math.hypot(bayW, trussTopY - trussBotY);
  const diagGeo = new THREE.BoxGeometry(diagLen, 0.07, 0.07);
  const diagAngle = Math.atan2(trussTopY - trussBotY, bayW);

  for (let i = 0; i <= bays; i++) {
    const x = -beamW * 0.5 + i * bayW;
    const vert = new THREE.Mesh(vertWebGeo, steel);
    vert.position.set(x, (trussBotY + trussTopY) * 0.5, 0);
    g.add(vert);

    if (i < bays) {
      const cx = x + bayW * 0.5;
      const cy = (trussBotY + trussTopY) * 0.5;
      for (const bz of [-colHalfD, colHalfD]) {
        const diag = new THREE.Mesh(diagGeo, steel);
        diag.position.set(cx, cy, bz);
        diag.rotation.z = i % 2 === 0 ? diagAngle : -diagAngle;
        g.add(diag);
      }
    }
  }

  return g;
}

/**
 * Roadside Cantilever Truss Signboard (mounted on shoulder projecting left over slow/exit lanes).
 * Ideal for 'TOLL BOOTH AHEAD · 1 KM', 'NE-5 <-> 152D', and Chandigarh Sector boards.
 */
export function createCantileverSign(
  roadWidth: number,
  shield: string,
  title: string,
  subtitle: string,
  mats: MaterialLibrary,
  destinations?: Array<{ arrow: string; place: string; km: string }>,
  bgHex = '#0b4ea2',
  exitTab?: string
): THREE.Group {
  const g = new THREE.Group();
  const steel = mats.brushedSteel;
  const shoulderX = roadWidth * 0.5 + 1.8;
  const height = 8.4;
  const armReach = Math.min(8.4, roadWidth * 0.44);

  // Concrete plinth + twin steel upright lattice mast
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 0.9, 1.1),
    mats.concreteViaduct
  );
  plinth.position.set(shoulderX, 0.45, 0);
  g.add(plinth);

  for (const cz of [-0.26, 0.26]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.18, height, 8),
      steel
    );
    post.position.set(shoulderX, height * 0.5, cz);
    g.add(post);
  }
  for (let ty = 1.6; ty < height; ty += 1.6) {
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.58), steel);
    tie.position.set(shoulderX, ty, 0);
    g.add(tie);
  }

  // Horizontal cantilevered lattice boom extending left over outer lanes
  const armCenterX = shoulderX - armReach * 0.5 + 0.3;
  for (const by of [height - 0.75, height]) {
    for (const bz of [-0.22, 0.22]) {
      const chord = new THREE.Mesh(
        new THREE.BoxGeometry(armReach + 0.6, 0.1, 0.1),
        steel
      );
      chord.position.set(armCenterX, by, bz);
      g.add(chord);
    }
  }
  const webCount = 5;
  for (let i = 0; i <= webCount; i++) {
    const wx = shoulderX - (i / webCount) * armReach;
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.46), steel);
    strut.position.set(wx, height - 0.37, 0);
    g.add(strut);
  }

  // Reflective NHAI Blue Signboard
  const hasDest = Boolean(destinations && destinations.length > 0);
  const boardW = Math.min(7.8, armReach * 0.94);
  const boardH = hasDest ? 3.2 : 2.6;
  const tex = createSignTexture(shield, title, subtitle, bgHex, 4, destinations, exitTab);
  const boardMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.44,
      metalness: 0.04,
    }),
    tex
  );
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(boardW, boardH, 0.22),
    makeSingleSidedSignMaterials(boardMat, steel)
  );
  board.position.set(armCenterX - 0.2, height - 1.55, 0);
  g.add(board);

  return g;
}

/**
 * Chandigarh "WELCOME TO CHANDIGARH · THE CITY BEAUTIFUL" Gateway Arch (image_ea3e6bb2.png)
 */
export function createChandigarhWelcomeArch(
  roadWidth: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const span = roadWidth + 5.6;

  // Dual steel truss portals supporting an iconic teal-blue City Beautiful header arch
  const frame = createTrussGantryFrame(span, 10.8, mats);
  g.add(frame);

  // Decorative stepped curved arch shoulder caps
  const archTealMat = new THREE.MeshStandardMaterial({
    color: 0x0b6690,
    roughness: 0.42,
    metalness: 0.08,
  });
  const archRim = new THREE.Mesh(
    new THREE.BoxGeometry(span + 1.8, 0.48, 1.05),
    mats.whiteFacade
  );
  archRim.position.set(0, 10.95, 0);
  g.add(archRim);

  const backing = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(18.5, span * 0.88), 3.6, 0.34),
    archTealMat
  );
  backing.position.set(0, 8.75, 0);
  g.add(backing);

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 280;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b6690';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Crisp double white reflective border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  // Circular saffron-white-green Open Hand emblem badge on left (matching image_ea3e6bb2.png)
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(135, 140, 82, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.arc(135, 140, 68, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#15803d';
  ctx.beginPath();
  ctx.arc(135, 140, 68, 0, Math.PI);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CHD', 135, 142);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 60px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('WELCOME TO CHANDIGARH', 725, 106, 940);

  ctx.fillStyle = '#fde047';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText('THE CITY BEAUTIFUL  ·  चंडीगढ़ में स्वागत है', 725, 186, 940);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const boardMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.44, metalness: 0.04 }),
    tex
  );
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(18.0, span * 0.85), 3.4, 0.4),
    makeSingleSidedSignMaterials(boardMat, mats.brushedSteel)
  );
  board.position.set(0, 8.75, 0);
  g.add(board);

  return g;
}

/**
 * Overhead Expressway IRC-67 Steel Space-Frame Gantry Signboard (default NHAI Royal Blue #0b4ea2)
 */
export function createHighwaySign(
  roadWidth: number,
  shield: string,
  title: string,
  subtitle: string,
  mats: MaterialLibrary,
  destinations?: Array<{ arrow: string; place: string; km: string }>,
  bgHex = '#0b4ea2',
  exitTab?: string
): THREE.Group {
  const span = roadWidth + 4.4;
  const g = createTrussGantryFrame(span, 11.2, mats);

  const hasDest = Boolean(destinations && destinations.length > 0);
  const boardW = Math.min(16.2, span * 0.8);
  const boardH = hasDest ? 4.5 : 3.6;

  const tex = createSignTexture(shield, title, subtitle, bgHex, 4, destinations, exitTab);
  const boardMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.44,
      metalness: 0.04,
    }),
    tex
  );
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(boardW, boardH, 0.26),
    makeSingleSidedSignMaterials(boardMat, mats.brushedSteel)
  );
  board.position.set(0, 8.2, 0);
  g.add(board);

  return g;
}

export function makeSingleSidedSignMaterials(
  boardMat: THREE.Material,
  steelMat: THREE.Material
): THREE.Material[] {
  // BoxGeometry face 5 (-Z) faces approaching drivers when lookAt(pos + tangent) is used;
  // face 4 (+Z) and side edges stay dark brushed steel so opposite-side boards never bleed through.
  return [steelMat, steelMat, steelMat, steelMat, steelMat, boardMat];
}

/**
 * Roadside IRC-67 Circular Speed Limit Pole
 */
export function createSpeedLimitSign(
  limitKmh: number,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.1, 3.2, 8),
    mats.brushedSteel
  );
  pole.position.y = 1.6;
  g.add(pole);

  const rimGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.08, 24);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, mats.brushedSteel);
  rim.position.set(0, 2.85, 0);
  g.add(rim);

  const faceGeo = new THREE.CircleGeometry(0.75, 24);
  const limitTex = createSpeedLimitTexture(limitKmh);
  const faceMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: limitTex,
      roughness: 0.35,
    }),
    limitTex
  );
  const frontFace = new THREE.Mesh(faceGeo, faceMat);
  frontFace.position.set(0, 2.85, 0.045);
  const backFace = new THREE.Mesh(faceGeo, faceMat);
  backFace.rotation.y = Math.PI;
  backFace.position.set(0, 2.85, -0.045);
  g.add(frontFace, backFace);
  return g;
}

/**
 * Shivalik Mountain Hairpin Curve Black-on-Yellow Chevron Marker
 */
export function createChevronSign(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.09, 2.4, 8),
    mats.brushedSteel
  );
  pole.position.y = 1.2;
  g.add(pole);

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.82, 0.08),
    mats.chevronMat
  );
  board.position.set(0, 2.1, 0);
  g.add(board);
  return g;
}

/**
 * Indian Expressway Galvanized Octagonal High-Mast Floodlight Tower (22m)
 * Placed at KMP, NE-5, NH-152D, Dwarka Expy & Parwanoo Tolls / Interchanges
 */
export function createHighMastTower(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const basePlinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.75, 0.95, 1.2, 8),
    mats.concreteViaduct
  );
  basePlinth.position.y = 0.6;
  g.add(basePlinth);

  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.44, 21.5, 8),
    mats.brushedSteel
  );
  mast.position.y = 11.4;
  g.add(mast);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.35, 0.09, 6, 16),
    mats.brushedSteel
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 21.8;
  g.add(ring);

  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.12, 1.35),
      mats.brushedSteel
    );
    arm.position.set(Math.cos(angle) * 0.65, 21.8, Math.sin(angle) * 0.65);
    arm.rotation.y = -angle + Math.PI / 2;
    g.add(arm);

    const flood = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.24, 0.55),
      mats.lampLedCoolMat
    );
    flood.position.set(Math.cos(angle) * 1.35, 21.7, Math.sin(angle) * 1.35);
    flood.rotation.y = -angle;
    flood.rotation.x = 0.22;
    g.add(flood);
  }
  return g;
}

/**
 * Tata Myst, Kasauli — Ultra-Luxury Hillside Estate modeled on real Street View:
 * Clean concrete arrival drive flanked on both sides by fitted dry-stone masonry planter walls,
 * neat manicured conical cypress/thuja topiaries, modern pole lamps on square concrete plinths,
 * stone monolith gatehouse, cantilevered glass-stone-wood luxury hillside villas & orchards.
 */
export function createTataMystSanctuary(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  g.name = 'TataMystKasauli';

  // 1. Clean concrete arrival avenue matching real Tata Myst driveway
  const concreteDriveMat = new THREE.MeshStandardMaterial({
    color: 0xcbd2d9,
    roughness: 0.78,
    metalness: 0.04,
  });
  const arrivalDrive = new THREE.Mesh(
    new THREE.BoxGeometry(9.6, 0.22, 38),
    concreteDriveMat
  );
  arrivalDrive.position.set(0, 0.11, -3);
  arrivalDrive.receiveShadow = true;
  g.add(arrivalDrive);

  const jointMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 });
  for (let jz = 14; jz >= -20; jz -= 5.2) {
    const seam = new THREE.Mesh(new THREE.BoxGeometry(9.65, 0.24, 0.08), jointMat);
    seam.position.set(0, 0.115, jz);
    g.add(seam);
  }

  // 2. Flanking Fitted Dry-Stone Masonry Planter Walls + Rows of Alpha-Cutout Cypress Topiaries + Pole Lamps
  const thujaTrunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.9 });
  const topiaryPlaneGeo = new THREE.PlaneGeometry(2.3, 3.8);
  const topiaryTrunkGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.9, 6);

  for (const side of [-1, 1]) {
    // Raised dry-stone masonry retaining planter wall (image_15da83cf.png)
    const stonePlanter = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 1.05, 34),
      mats.stoneRetainingMat
    );
    stonePlanter.position.set(side * 6.4, 0.52, -1);
    stonePlanter.castShadow = true;
    stonePlanter.receiveShadow = true;
    g.add(stonePlanter);

    const coping = new THREE.Mesh(
      new THREE.BoxGeometry(3.35, 0.14, 34.2),
      mats.stoneWall
    );
    coping.position.set(side * 6.4, 1.08, -1);
    g.add(coping);

    // Row of 7 neatly spaced textured cypress/thuja topiaries per side (3 intersecting alpha-cutout planes)
    for (let ti = 0; ti < 7; ti++) {
      const tz = 13 - ti * 4.7;
      const tx = side * 6.4;
      const trunk = new THREE.Mesh(topiaryTrunkGeo, thujaTrunkMat);
      trunk.position.set(tx, 1.45, tz);
      g.add(trunk);

      const topiaryGroup = new THREE.Group();
      topiaryGroup.position.set(tx, 3.25, tz);
      for (const ang of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
        const card = new THREE.Mesh(topiaryPlaneGeo, mats.cypressTopiaryMat);
        card.rotation.y = ang + ti * 0.4;
        topiaryGroup.add(card);
      }
      g.add(topiaryGroup);
    }

    // Modern silver pole lamps on square concrete plinths beside the masonry planter wall
    for (const lz of [11.5, -2.5]) {
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.58, 1.15),
        mats.concreteViaduct
      );
      plinth.position.set(side * 5.0, 0.29, lz);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.11, 6.8, 8),
        mats.brushedSteel
      );
      pole.position.set(side * 5.0, 3.9, lz);
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.14, 0.35),
        mats.lampChdWarmMat
      );
      lamp.position.set(side * 4.75, 7.25, lz);
      g.add(plinth, pole, lamp);
    }
  }

  // 3. Tata Myst Architect-Designed Gated Security Gatehouse, Guardhouse Cabin & Perimeter Boundary Walls
  for (const px of [-7.5, 7.5]) {
    const pier = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 6.2, 2.4),
      mats.stoneRetainingMat
    );
    pier.position.set(px, 3.1, -18.5);
    pier.castShadow = true;
    pier.receiveShadow = true;
    g.add(pier);
  }
  const gateCanopy = new THREE.Mesh(
    new THREE.BoxGeometry(18.8, 0.85, 3.2),
    mats.warmTimber
  );
  gateCanopy.position.set(0, 6.3, -18.5);
  gateCanopy.castShadow = true;
  g.add(gateCanopy);

  // Security guardhouse booth + automated striped boom barrier at entrance gate
  const guardhouseBody = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 3.1, 3.1),
    mats.stoneRetainingMat
  );
  guardhouseBody.position.set(-5.4, 1.55, -15.2);
  guardhouseBody.castShadow = true;
  const guardhouseGlass = new THREE.Mesh(
    new THREE.BoxGeometry(2.26, 1.05, 1.9),
    mats.darkGlass
  );
  guardhouseGlass.position.set(-5.4, 2.0, -15.0);
  const guardhouseRoof = new THREE.Mesh(
    new THREE.BoxGeometry(2.7, 0.22, 3.6),
    mats.warmTimber
  );
  guardhouseRoof.position.set(-5.4, 3.2, -15.2);
  g.add(guardhouseBody, guardhouseGlass, guardhouseRoof);

  const boomPost = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 1.25, 0.42),
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.3 })
  );
  boomPost.position.set(-4.35, 0.62, -18.5);
  const boomArm = new THREE.Mesh(
    new THREE.BoxGeometry(4.8, 0.11, 0.11),
    mats.bwBarrierMat
  );
  // Open elevated angle (48 deg) so resident & guest cars drive cleanly through the gatehouse
  boomArm.position.set(-2.5, 2.65, -18.5);
  boomArm.rotation.z = 0.84;
  g.add(boomPost, boomArm);

  // Continuous Dry-Stone & Wrought-Iron Perimeter Society Boundary Walls framing the 94m x 60m Estate
  const ironFenceMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.72,
  });
  const addPerimeterWallRun = (
    cx: number,
    cz: number,
    lenX: number,
    lenZ: number,
    heightY = 2.4
  ) => {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(lenX, heightY, lenZ),
      mats.stoneRetainingMat
    );
    wall.position.set(cx, heightY * 0.5 - 0.1, cz);
    wall.castShadow = true;
    wall.receiveShadow = true;
    g.add(wall);

    const copingStone = new THREE.Mesh(
      new THREE.BoxGeometry(lenX + 0.18, 0.16, lenZ + 0.18),
      mats.stoneWall
    );
    copingStone.position.set(cx, heightY - 0.05, cz);
    g.add(copingStone);

    const railHeight = 0.75;
    const ironRail = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.14, lenX - 0.3), railHeight, Math.max(0.14, lenZ - 0.3)),
      ironFenceMat
    );
    ironRail.position.set(cx, heightY + railHeight * 0.5, cz);
    g.add(ironRail);
  };

  // Front boundary wall wings flanking the gate piers (leaving [-6..+6] central gate lane clear)
  addPerimeterWallRun(-27.5, -18.5, 37.6, 0.95);
  addPerimeterWallRun(27.5, -18.5, 37.6, 0.95);
  // West, East, and Rear Cliffside Perimeter Compound Walls
  addPerimeterWallRun(-46.5, -48.5, 0.95, 60.4);
  addPerimeterWallRun(46.5, -48.5, 0.95, 60.4);
  addPerimeterWallRun(0, -78.5, 94.0, 0.95);

  // Corner masonry watch/lantern pillars along compound boundary
  for (const [px, pz] of [
    [-46.5, -18.5],
    [46.5, -18.5],
    [-46.5, -78.5],
    [46.5, -78.5],
  ] as const) {
    const cornerPillar = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 3.6, 1.5),
      mats.stoneWall
    );
    cornerPillar.position.set(px, 1.75, pz);
    const lantern = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 8, 8),
      mats.lampChdWarmMat
    );
    lantern.position.set(px, 3.75, pz);
    g.add(cornerPillar, lantern);
  }

  // Cantilevered corrugated-steel hillside pavilion wing near arrival
  const wingDeck = new THREE.Mesh(
    new THREE.BoxGeometry(14, 2.8, 8.5),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.48, metalness: 0.35 })
  );
  wingDeck.position.set(-16, 4.4, 6);
  wingDeck.rotation.y = 0.25;
  const wingWindows = new THREE.Mesh(
    new THREE.BoxGeometry(12.4, 1.6, 8.7),
    mats.darkGlass
  );
  wingWindows.position.copy(wingDeck.position);
  wingWindows.rotation.copy(wingDeck.rotation);
  const wingRoof = new THREE.Mesh(
    new THREE.BoxGeometry(15.2, 0.26, 9.6),
    mats.brushedSteel
  );
  wingRoof.position.set(-16, 5.95, 6);
  wingRoof.rotation.y = 0.25;
  wingRoof.rotation.x = -0.06;
  g.add(wingDeck, wingWindows, wingRoof);

  const welcomeTex = createSignTexture(
    'KASAULI · HP · GATED ESTATE',
    'TATA MYST',
    'HILLSIDE VILLAS · BIO-GARDENS · 1,560 M ASL',
    '#14532d'
  );
  const welcomeSign = new THREE.Mesh(
    new THREE.PlaneGeometry(12.2, 4.0),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: welcomeTex, roughness: 0.35 }),
      welcomeTex
    )
  );
  welcomeSign.position.set(0, 8.4, -17.0);
  g.add(welcomeSign);

  // Central stone courtyard roundabout + internal society drive apron + visitor parking bays
  const courtyardBase = new THREE.Mesh(
    new THREE.BoxGeometry(58, 0.22, 42),
    concreteDriveMat
  );
  courtyardBase.position.set(0, 0.08, -40);
  courtyardBase.receiveShadow = true;
  g.add(courtyardBase);

  const court = new THREE.Mesh(
    new THREE.CylinderGeometry(19, 19, 0.28, 24),
    mats.stoneRetainingMat
  );
  court.position.set(0, 0.14, -30);
  g.add(court);

  const centerPlanter = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.6, 0.65, 18),
    mats.stoneWall
  );
  centerPlanter.position.set(0, 0.42, -30);
  const centerGreen = new THREE.Mesh(
    new THREE.CylinderGeometry(3.8, 3.8, 0.25, 18),
    mats.medianPlanterMat
  );
  centerGreen.position.set(0, 0.72, -30);
  g.add(centerPlanter, centerGreen);

  // Marked visitor & resident parking stalls beside gate plaza
  const bayPaintMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  for (let bi = 0; bi < 4; bi++) {
    const bx = 9.5 + bi * 3.1;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 4.8), bayPaintMat);
    stripe.position.set(bx, 0.22, -24.5);
    g.add(stripe);
  }

  // 4. Multi-Tier Ultra-Luxury Cantilevered Glass, Cedar & Stone Villas
  const villaSpecs: Array<[number, number, number, number, number]> = [
    [-23, 1.6, -34, 0.35, 1.06],
    [-11, 4.4, -44, 0.12, 1.15],
    [15, 3.6, -42, -0.25, 1.08],
    [27, 1.4, -30, -0.52, 0.98],
    [-28, 6.2, -54, 0.42, 1.02],
    [2, 8.0, -58, 0.0, 1.24],
    [24, 6.6, -54, -0.35, 1.05],
  ];

  const ochreStuccoMat = new THREE.MeshStandardMaterial({
    color: 0xd9a05b,
    roughness: 0.72,
    metalness: 0.04,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.52,
    metalness: 0.28,
  });
  const warmLampMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfbbf24,
    emissiveIntensity: 1.5,
  });

  for (const [vx, vy, vz, rotY, sc] of villaSpecs) {
    const villa = new THREE.Group();
    villa.position.set(vx, vy, vz);
    villa.rotation.y = rotY;
    villa.scale.setScalar(sc);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(12.2, 9.6, 9.6),
      mats.stoneRetainingMat
    );
    plinth.position.y = -2.4;
    villa.add(plinth);

    const lowerOchre = new THREE.Mesh(
      new THREE.BoxGeometry(11.0, 2.2, 8.6),
      ochreStuccoMat
    );
    lowerOchre.position.y = 3.2;
    villa.add(lowerOchre);

    const upperCedar = new THREE.Mesh(
      new THREE.BoxGeometry(10.2, 1.9, 8.0),
      mats.warmTimber
    );
    upperCedar.position.y = 5.1;
    villa.add(upperCedar);

    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(9.4, 2.9, 8.75),
      mats.darkGlass
    );
    glass.position.y = 4.25;
    villa.add(glass);

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(12.8, 0.34, 3.8),
      mats.warmTimber
    );
    deck.position.set(0, 2.3, 4.9);
    villa.add(deck);

    const deckRail = new THREE.Mesh(
      new THREE.BoxGeometry(12.7, 0.95, 0.12),
      mats.darkGlass
    );
    deckRail.position.set(0, 2.85, 6.72);
    villa.add(deckRail);

    const pool = new THREE.Mesh(
      new THREE.BoxGeometry(5.8, 0.14, 2.4),
      mats.streamWater
    );
    pool.position.set(2.4, 2.48, 5.2);
    villa.add(pool);

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(8.8, 2.8, 4),
      roofMat
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 7.3;
    villa.add(roof);

    for (const lx of [-4.8, 4.8]) {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 8, 8),
        warmLampMat
      );
      lamp.position.set(lx, 3.1, 6.2);
      villa.add(lamp);
    }

    g.add(villa);
  }

  // 5. Cantilevered Private Clubhouse Overlook Deck above Pine Gorge
  const deckGroup = new THREE.Group();
  deckGroup.position.set(0, 2.4, -72);
  const deckPlatform = new THREE.Mesh(
    new THREE.BoxGeometry(23, 0.58, 15),
    mats.warmTimber
  );
  deckGroup.add(deckPlatform);
  for (const dx of [-9, 0, 9]) {
    const strut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.48, 13, 8),
      mats.stoneRetainingMat
    );
    strut.position.set(dx, -6.5, -4);
    deckGroup.add(strut);
  }
  const glassRail = new THREE.Mesh(
    new THREE.BoxGeometry(22.6, 1.15, 0.14),
    mats.darkGlass
  );
  glassRail.position.set(0, 0.85, -7.3);
  deckGroup.add(glassRail);
  for (const cx of [-7, 7]) {
    const pergola = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.26, 4.8),
      mats.warmTimber
    );
    pergola.position.set(cx, 3.2, -1);
    deckGroup.add(pergola);
  }
  const deckSignTex = createSignTexture(
    'TATA MYST',
    'VALLEY CLUBHOUSE DECK',
    '30.8443° N, 77.0444° E · 1,560 M ASL',
    '#0f172a'
  );
  const deckSign = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 2.2),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: deckSignTex, roughness: 0.4 }),
      deckSignTex
    )
  );
  deckSign.position.set(0, 1.9, -7.1);
  deckGroup.add(deckSign);
  g.add(deckGroup);

  // 6. Terraced Organic Fruit Orchards (alpha-cutout apple/plum foliage cards)
  const crateMat = new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.85 });
  const orchardTrunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.9 });
  const orchardPlaneGeo = new THREE.PlaneGeometry(3.8, 3.6);

  for (const side of [-1, 1]) {
    const oxBase = side * 35;
    const terrace = new THREE.Mesh(
      new THREE.BoxGeometry(20, 1.2, 30),
      mats.stoneRetainingMat
    );
    terrace.position.set(oxBase, 0.6, -40);
    g.add(terrace);

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const tx = oxBase - 6 + col * 6;
        const tz = -50 + row * 9;
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.26, 2.2, 7),
          orchardTrunkMat
        );
        trunk.position.set(tx, 2.1, tz);
        g.add(trunk);

        const crownGroup = new THREE.Group();
        crownGroup.position.set(tx, 3.9, tz);
        for (const ang of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
          const card = new THREE.Mesh(orchardPlaneGeo, mats.orchardFoliageMat);
          card.rotation.y = ang + (row + col) * 0.4;
          crownGroup.add(card);
        }
        g.add(crownGroup);
      }
    }

    for (let c = 0; c < 4; c++) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.75, 0.9), crateMat);
      crate.position.set(oxBase - side * 8, 1.58, -32 + c * 1.8);
      g.add(crate);
    }
  }

  return g;
}

/**
 * Chandigarh Iconic Circular Chowk Roundabout (Tribune Chowk / Aroma Chowk / Matka Chowk):
 * Central manicured grassy island with striped B&W curb ring, radial white zebra crossings,
 * white Chandigarh Traffic Police Chowk booth with blue band, and blue sector sign.
 */
export function createChandigarhChowkRoundabout(
  radius: number,
  roadWidth: number,
  name: string,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();

  // Wide paved roundabout apron flush just above road deck
  const apronR = radius + roadWidth * 0.46;
  const apron = new THREE.Mesh(
    new THREE.CylinderGeometry(apronR, apronR, 0.09, 32),
    mats.asphaltUrban
  );
  apron.position.y = 0.045;
  g.add(apron);

  // Outer B&W striped circular perimeter curbs
  const islandR = Math.max(8, radius * 0.52);
  const curbSegs = 24;
  for (let i = 0; i < curbSegs; i++) {
    const a = (i / curbSegs) * Math.PI * 2;
    const block = new THREE.Mesh(
      new THREE.BoxGeometry((2 * Math.PI * islandR) / curbSegs + 0.15, 0.36, 0.42),
      mats.bwBarrierMat
    );
    block.position.set(Math.sin(a) * islandR, 0.22, Math.cos(a) * islandR);
    block.rotation.y = a;
    g.add(block);
  }

  // Lush manicured Chandigarh green grass rotary center
  const grass = new THREE.Mesh(
    new THREE.CylinderGeometry(islandR - 0.3, islandR - 0.3, 0.34, 28),
    new THREE.MeshStandardMaterial({ color: 0x3b6e35, roughness: 0.92 })
  );
  grass.position.y = 0.19;
  g.add(grass);

  // Ornamental inner hedge ring + central architectural sculpture pillar
  const hedge = new THREE.Mesh(
    new THREE.TorusGeometry(islandR * 0.56, 0.72, 6, 20),
    mats.medianPlanterMat
  );
  hedge.rotation.x = Math.PI / 2;
  hedge.position.y = 0.56;
  g.add(hedge);

  const monument = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.5, 4.8, 8),
    mats.whiteFacade
  );
  monument.position.y = 2.6;
  g.add(monument);

  // Radial white pedestrian zebra-crossing stripes on both approaches
  const zebraMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  for (const sideZ of [-apronR + 2.2, apronR - 2.2]) {
    for (let sx = -roadWidth * 0.36; sx <= roadWidth * 0.36; sx += 1.65) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.04, 3.2), zebraMat);
      stripe.position.set(sx, 0.1, sideZ);
      g.add(stripe);
    }
  }

  // White Chandigarh Traffic Police Chowk Booth on brick corner island (image_f758f587.png)
  const boothIsland = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 0.34, 6.2),
    mats.chdBrickPathMat
  );
  boothIsland.position.set(-(apronR * 0.68), 0.17, -(apronR * 0.68));
  g.add(boothIsland);

  const booth = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 2.75, 3.4),
    mats.whiteFacade
  );
  booth.position.set(-(apronR * 0.68), 1.68, -(apronR * 0.68));
  g.add(booth);

  const boothTrim = new THREE.Mesh(
    new THREE.BoxGeometry(3.65, 0.42, 3.65),
    new THREE.MeshStandardMaterial({ color: 0x0b4ea2, roughness: 0.4 })
  );
  boothTrim.position.set(-(apronR * 0.68), 3.12, -(apronR * 0.68));
  g.add(boothTrim);

  const boothWin = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 1.05, 3.5),
    mats.darkGlass
  );
  boothWin.position.set(-(apronR * 0.68), 1.95, -(apronR * 0.68));
  g.add(boothWin);

  // Blue Chandigarh Roundabout Signboard
  const signTex = createSignTexture('CHANDIGARH', name, 'SLOW · ROUNDABOUT AHEAD', '#0b4ea2');
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 2.4),
    mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35 }),
      signTex
    )
  );
  sign.position.set(apronR * 0.56, 4.2, apronR * 0.52);
  sign.rotation.y = -Math.PI / 4;
  g.add(sign);

  return g;
}

/**
 * Chandigarh Sector Bus Shelter (CTU Bus Stop modeled on image_23c58135.png):
 * Cantilevered concrete/steel shelter roof, blue & terracotta back wall, stainless bench.
 */
export function createCtuBusShelter(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.24, 9.2),
    mats.concreteViaduct
  );
  roof.position.set(0, 3.1, 0);
  g.add(roof);

  const backWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 2.9, 8.6),
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.55 })
  );
  backWall.position.set(1.35, 1.55, 0);
  g.add(backWall);

  const sidePanel = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 2.8, 0.26),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.6 })
  );
  sidePanel.position.set(0.15, 1.5, -4.3);
  g.add(sidePanel);

  for (const pz of [-4.2, 0, 4.2]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 3.0, 8),
      mats.brushedSteel
    );
    post.position.set(-1.15, 1.5, pz);
    g.add(post);
  }

  const bench = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 0.14, 5.4),
    mats.brushedSteel
  );
  bench.position.set(0.65, 0.58, 0.4);
  g.add(bench);

  return g;
}

/**
 * Galvanized Steel High-Voltage Transmission Pylon Tower (32m tall lattice tower matching image_985c6d24.png)
 */
export function createTransmissionPylon(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const mat = mats.brushedSteel;
  const H = 31;
  const baseHalf = 3.2;
  const topHalf = 0.72;

  const legLen = Math.hypot(H, baseHalf - topHalf);
  const legGeo = new THREE.BoxGeometry(0.28, legLen, 0.28);

  const corners: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const [cx, cz] of corners) {
    const leg = new THREE.Mesh(legGeo, mat);
    leg.position.set(cx * (baseHalf + topHalf) * 0.5, H * 0.5, cz * (baseHalf + topHalf) * 0.5);
    leg.lookAt(cx * topHalf, H, cz * topHalf);
    leg.rotateX(Math.PI / 2);
    g.add(leg);
  }

  // Horizontal steel truss rings & X-brace bands up the shaft
  for (const frac of [0.22, 0.45, 0.66, 0.84, 0.98]) {
    const y = frac * H;
    const hw = baseHalf * (1 - frac) + topHalf * frac;
    const brace = new THREE.Mesh(
      new THREE.BoxGeometry(hw * 2.02, 0.2, hw * 2.02),
      mat
    );
    brace.position.y = y;
    g.add(brace);
  }

  // 3 Wide horizontal conductor cross-arms + hanging insulators
  const insMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4 });
  const armSpecs: Array<[number, number]> = [
    [20.5, 9.4],
    [25.2, 11.2],
    [29.4, 7.6],
  ];
  for (const [ay, span] of armSpecs) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(span, 0.45, 0.55), mat);
    arm.position.y = ay;
    g.add(arm);

    for (const sx of [-span * 0.48, span * 0.48]) {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.35, 6), insMat);
      ins.position.set(sx, ay - 0.72, 0);
      g.add(ins);
    }
  }

  // Earth-wire peak pinnacle
  const peak = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.4, 4), mat);
  peak.rotation.y = Math.PI / 4;
  peak.position.y = H + 1.2;
  g.add(peak);

  return g;
}

/**
 * Dharampur / Kumarhatti Himachal Hillside Green-Roof House on Stone Plinth (image_045e26a8.png)
 */
export function createGreenRoofHillHouse(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(11.6, 5.2, 9.6),
    mats.stoneRetainingMat
  );
  plinth.position.y = 2.6;
  g.add(plinth);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1eee6, roughness: 0.78 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(10.6, 5.4, 8.6), wallMat);
  body.position.y = 7.9;
  g.add(body);

  const glass = new THREE.Mesh(new THREE.BoxGeometry(9.2, 2.1, 8.75), mats.darkGlass);
  glass.position.y = 8.4;
  g.add(glass);

  const greenRoofMat = new THREE.MeshStandardMaterial({
    color: 0x166534,
    roughness: 0.46,
    metalness: 0.25,
  });
  const roof = new THREE.Mesh(new THREE.ConeGeometry(8.6, 2.6, 4), greenRoofMat);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 11.9;
  g.add(roof);

  return g;
}

/**
 * NHAI Temporary Highway Roadwork Hazard Cluster (orange/white cones, drums & striped barricade)
 */
export function createRoadworkHazardCluster(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const coneGeo = new THREE.ConeGeometry(0.28, 0.85, 8);
  const baseGeo = new THREE.BoxGeometry(0.65, 0.08, 0.65);
  const drumGeo = new THREE.CylinderGeometry(0.34, 0.36, 1.05, 10);
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });

  for (let i = 0; i < 6; i++) {
    const z = -12 + i * 4.4;
    const x = -1.2 + Math.min(2.2, i * 0.48);
    if (i % 2 === 0) {
      const drum = new THREE.Mesh(drumGeo, mats.roadworkOrangeMat);
      drum.position.set(x, 0.54, z);
      g.add(drum);
    } else {
      const cone = new THREE.Mesh(coneGeo, mats.roadworkOrangeMat);
      cone.position.set(x, 0.46, z);
      const base = new THREE.Mesh(baseGeo, baseMat);
      base.position.set(x, 0.04, z);
      g.add(cone, base);
    }
  }

  // NHAI MEN AT WORK striped board
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.62, 0.14),
    mats.roadworkOrangeMat
  );
  board.position.set(0.5, 1.15, 2);
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.12), baseMat);
  legL.position.set(-0.5, 0.68, 2);
  const legR = legL.clone();
  legR.position.x = 1.5;
  g.add(board, legL, legR);
  return g;
}

/**
 * North-Indian Roadside Cattle Herd Silhouette Props for GT Road / Saha rural cut zones
 */
export function createRoadsideCattleCluster(): THREE.Group {
  const g = new THREE.Group();
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.88 });
  const brownMat = new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.88 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });

  const placements: Array<{ x: number; z: number; rotY: number; mat: THREE.Material }> = [
    { x: -1.1, z: -2.4, rotY: 0.45, mat: whiteMat },
    { x: 0.6, z: 1.5, rotY: -0.35, mat: brownMat },
    { x: -0.2, z: 4.8, rotY: 1.1, mat: darkMat },
  ];

  for (const p of placements) {
    const cow = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.66, 1.55), p.mat);
    torso.position.y = 0.96;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.48), p.mat);
    head.position.set(0, 1.16, -0.92);
    head.rotation.x = 0.25;
    cow.add(torso, head);
    for (const [lx, lz] of [[-0.22, -0.52], [0.22, -0.52], [-0.22, 0.52], [0.22, 0.52]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.12), p.mat);
      leg.position.set(lx, 0.34, lz);
      cow.add(leg);
    }
    cow.position.set(p.x, 0, p.z);
    cow.rotation.y = p.rotY;
    g.add(cow);
  }
  return g;
}

/**
 * Chandigarh Yellow L-Cantilever 3-Aspect + Countdown Traffic Signal Gantry
 * Modeled on Sarovar Path / Sector 20A Street View (image_11daeb5a.png)
 */
export function createTrafficSignalGantry(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ChandigarhTrafficSignalGantry';

  // Concrete base plinth + black/white curb collar
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.52, 0.65, 10),
    mats.concreteViaduct
  );
  plinth.position.y = 0.325;
  g.add(plinth);

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.28, 0.9, 10),
    mats.bwBarrierMat
  );
  collar.position.y = 1.05;
  g.add(collar);

  // Vertical bright yellow mast
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.19, 6.2, 10),
    mats.signalYellowMat
  );
  mast.position.y = 3.6;
  g.add(mast);

  // Curved elbow & overhanging horizontal yellow cantilever boom
  const boom = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8),
    mats.signalYellowMat
  );
  boom.rotation.z = Math.PI / 2;
  boom.position.set(2.55, 6.6, 0);
  g.add(boom);

  const gusset = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.14, 0.14),
    mats.signalYellowMat
  );
  gusset.position.set(0.55, 6.15, 0);
  gusset.rotation.z = Math.PI / 4;
  g.add(gusset);

  const darkHousingMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.52,
    metalness: 0.25,
  });
  const redMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.25,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.2,
  });
  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 1.8,
  });

  const buildSignalHead = (px: number, py: number, pz: number, horizontal = false) => {
    const boxW = horizontal ? 1.5 : 0.55;
    const boxH = horizontal ? 0.55 : 1.5;
    const housing = new THREE.Mesh(
      new THREE.BoxGeometry(boxW, boxH, 0.36),
      darkHousingMat
    );
    housing.position.set(px, py, pz);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(boxW + 0.12, boxH + 0.12, 0.08),
      mats.signalYellowMat
    );
    visor.position.set(px, py, pz - 0.16);
    g.add(housing, visor);

    const aspects: Array<[number, THREE.Material]> = [
      [-0.44, redMat],
      [0, amberMat],
      [0.44, greenMat],
    ];
    for (const [off, mat] of aspects) {
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12), mat);
      lamp.position.set(
        horizontal ? px + off : px,
        horizontal ? py : py - off,
        pz + 0.19
      );
      g.add(lamp);
    }
  };

  // Pole-mounted vertical 3-aspect + Overhead horizontal 3-aspect + digital countdown display
  buildSignalHead(0.34, 4.1, 0.12, false);
  buildSignalHead(2.6, 6.22, 0.14, true);
  buildSignalHead(4.3, 6.22, 0.14, true);

  const timerCanvas = document.createElement('canvas');
  timerCanvas.width = 256;
  timerCanvas.height = 128;
  const tctx = timerCanvas.getContext('2d')!;
  tctx.fillStyle = '#090d16';
  tctx.fillRect(0, 0, 256, 128);
  tctx.strokeStyle = '#334155';
  tctx.lineWidth = 4;
  tctx.strokeRect(4, 4, 248, 120);
  tctx.fillStyle = '#ef4444';
  tctx.font = '900 72px monospace';
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.fillText('11', 64, 66);
  tctx.fillStyle = '#22c55e';
  tctx.font = '900 60px sans-serif';
  tctx.fillText('↑ ↱', 178, 66);
  const timerTex = new THREE.CanvasTexture(timerCanvas);
  timerTex.colorSpace = THREE.SRGBColorSpace;
  const timerFaceMat = new THREE.MeshStandardMaterial({
    map: timerTex,
    emissive: 0xffffff,
    emissiveMap: timerTex,
    emissiveIntensity: 1.45,
    roughness: 0.3,
  });

  const timerBox = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.56, 0.28),
    darkHousingMat
  );
  timerBox.position.set(1.45, 6.22, 0.12);
  const timerFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.98, 0.44),
    timerFaceMat
  );
  timerFace.position.set(1.45, 6.22, 0.27);
  g.add(timerBox, timerFace);

  return g;
}

/**
 * Chandigarh Sector 20A/21D/17 Diagonal & Curbside Parked Vehicle Pocket
 */
export function createParkedCarCluster(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const bodyColors = [0xf8fafc, 0xcbd5e1, 0x334155, 0xb91c1c, 0x1d4ed8];
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });

  for (let i = 0; i < 4; i++) {
    const car = new THREE.Group();
    const carMat = new THREE.MeshStandardMaterial({
      color: bodyColors[(i * 2 + 1) % bodyColors.length],
      roughness: 0.28,
      metalness: 0.55,
    });
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.62, 4.15), carMat);
    chassis.position.y = 0.54;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.52, 2.05), mats.darkGlass);
    cabin.position.set(0, 1.04, 0.12);
    car.add(chassis, cabin);
    for (const [wx, wz] of [[-0.86, -1.25], [0.86, -1.25], [-0.86, 1.25], [0.86, 1.25]]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10), wheelMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.32, wz);
      car.add(wheel);
    }
    car.position.set((i % 2) * 0.25, 0, (i - 1.5) * 5.2);
    car.rotation.y = 0.18 * (i % 2 === 0 ? 1 : -1);
    g.add(car);
  }
  return g;
}

/**
 * Zirakpur Flyover Commercial Showrooms, Malls & Illuminated Rooftop Hoardings
 */
export function createZirakpurCommercialFlank(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const blocks: Array<{ x: number; z: number; w: number; h: number; d: number; mat: THREE.Material }> = [
    { x: 0, z: -14, w: 18, h: 16, d: 22, mat: mats.buildingCommercialMat },
    { x: 2, z: 14, w: 20, h: 24, d: 24, mat: mats.buildingGlassMat },
    { x: -1, z: 42, w: 16, h: 14, d: 18, mat: mats.buildingApartmentMat },
  ];
  for (const b of blocks) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), b.mat);
    mesh.position.set(b.x, b.h * 0.5, b.z);
    g.add(mesh);
  }
  const hoardingTex = createSignTexture('ZIRAKPUR PLAZA', 'TRICITY GATEWAY · SECTOR 17 · SHIMLA', 'CHANDIGARH / NH-5', '#0b4ea2');
  const hoardingMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: hoardingTex, roughness: 0.4 }),
    hoardingTex
  );
  const board = new THREE.Mesh(new THREE.BoxGeometry(11.5, 4.2, 0.4), hoardingMat);
  board.position.set(2, 26.8, 14);
  g.add(board);
  return g;
}

/**
 * Helper to extrude a banked highway ramp ribbon with concrete NJ edge curbs, box-girder soffit,
 * and curvature-derived inward superelevation along a 3D CatmullRomCurve3.
 */
export function buildBankedRampRibbon(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  halfW: number,
  inwardBankRad: number,
  mats: MaterialLibrary,
  surfaceMat: THREE.Material = mats.asphaltLoopRamp,
  addOuterChevrons = false
): THREE.Group {
  const rampGroup = new THREE.Group();
  const up = new THREE.Vector3(0, 1, 0);
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices: number[] = [];

  const soffitPos = new Float32Array((segments + 1) * 2 * 3);
  const soffitUvs = new Float32Array((segments + 1) * 2 * 2);
  const soffitIdx: number[] = [];
  const sidePosL = new Float32Array((segments + 1) * 2 * 3);
  const sidePosR = new Float32Array((segments + 1) * 2 * 3);
  const curbPosL = new Float32Array((segments + 1) * 2 * 3);
  const curbPosR = new Float32Array((segments + 1) * 2 * 3);
  const curbIdx: number[] = [];

  const curveLen = Math.max(24, curve.getLength());
  const uvRepeat = Math.max(4, Math.round(curveLen / 12));
  const chevronSamples: Array<{
    pos: THREE.Vector3;
    tan: THREE.Vector3;
    right: THREE.Vector3;
    outerSign: number;
  }> = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    const flatRight = new THREE.Vector3().crossVectors(tan, up).normalize();

    // Compute true horizontal curvature direction so inner edge of every curve banks DOWNWARD
    const uPrev = Math.max(0, u - 0.035);
    const uNext = Math.min(1, u + 0.035);
    const tanPrev = curve.getTangentAt(uPrev).setY(0).normalize();
    const tanNext = curve.getTangentAt(uNext).setY(0).normalize();
    const turnVec = tanNext.sub(tanPrev);
    const turnDot = turnVec.dot(flatRight);
    const bankDir =
      Math.abs(turnDot) > 1e-4
        ? -Math.sign(turnDot)
        : inwardBankRad >= 0
          ? -1
          : 1;
    const tilt = bankDir * Math.sin(u * Math.PI) * Math.abs(inwardBankRad);

    const right = flatRight
      .clone()
      .multiplyScalar(Math.cos(tilt))
      .addScaledVector(up, Math.sin(tilt))
      .normalize();
    const rampNormal = new THREE.Vector3().crossVectors(right, tan).normalize();
    if (rampNormal.y < 0) rampNormal.negate();

    const lx = p.x - right.x * halfW;
    const ly = p.y - right.y * halfW;
    const lz = p.z - right.z * halfW;
    const rx = p.x + right.x * halfW;
    const ry = p.y + right.y * halfW;
    const rz = p.z + right.z * halfW;

    positions[i * 6] = lx;
    positions[i * 6 + 1] = ly;
    positions[i * 6 + 2] = lz;
    positions[i * 6 + 3] = rx;
    positions[i * 6 + 4] = ry;
    positions[i * 6 + 5] = rz;

    uvs[i * 4] = 0;
    uvs[i * 4 + 1] = u * uvRepeat;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = u * uvRepeat;

    if (addOuterChevrons && Math.abs(turnDot) > 0.025 && i > 1 && i < segments - 1 && i % 4 === 0) {
      chevronSamples.push({
        pos: p.clone(),
        tan: tan.clone(),
        right: right.clone(),
        outerSign: -bankDir,
      });
    }

    // Smoothly taper soffit girder & parapet height at ramp entry/exit ends so merges sit flush with highways
    const edgeFade = Math.min(1, u / 0.1, (1 - u) / 0.1);
    const girderDepth = 0.06 + 0.79 * edgeFade;
    const soffitHalfW = Math.max(2.2, halfW - 0.55);
    const slx = p.x - right.x * soffitHalfW - rampNormal.x * girderDepth;
    const sly = p.y - right.y * soffitHalfW - rampNormal.y * girderDepth;
    const slz = p.z - right.z * soffitHalfW - rampNormal.z * girderDepth;
    const srx = p.x + right.x * soffitHalfW - rampNormal.x * girderDepth;
    const sry = p.y + right.y * soffitHalfW - rampNormal.y * girderDepth;
    const srz = p.z + right.z * soffitHalfW - rampNormal.z * girderDepth;

    soffitPos[i * 6] = slx;
    soffitPos[i * 6 + 1] = sly;
    soffitPos[i * 6 + 2] = slz;
    soffitPos[i * 6 + 3] = srx;
    soffitPos[i * 6 + 4] = sry;
    soffitPos[i * 6 + 5] = srz;
    soffitUvs[i * 4] = 0;
    soffitUvs[i * 4 + 1] = u * Math.max(3, Math.round(uvRepeat * 0.5));
    soffitUvs[i * 4 + 2] = 1;
    soffitUvs[i * 4 + 3] = u * Math.max(3, Math.round(uvRepeat * 0.5));

    sidePosL[i * 6] = lx;
    sidePosL[i * 6 + 1] = ly;
    sidePosL[i * 6 + 2] = lz;
    sidePosL[i * 6 + 3] = slx;
    sidePosL[i * 6 + 4] = sly;
    sidePosL[i * 6 + 5] = slz;

    sidePosR[i * 6] = rx;
    sidePosR[i * 6 + 1] = ry;
    sidePosR[i * 6 + 2] = rz;
    sidePosR[i * 6 + 3] = srx;
    sidePosR[i * 6 + 4] = sry;
    sidePosR[i * 6 + 5] = srz;

    // Raised concrete NJ side parapet edge ribbons (tapered flush at merge/diverge points)
    const curbH = 0.04 + 0.52 * edgeFade;
    curbPosL[i * 6] = lx;
    curbPosL[i * 6 + 1] = ly;
    curbPosL[i * 6 + 2] = lz;
    curbPosL[i * 6 + 3] = lx + rampNormal.x * curbH;
    curbPosL[i * 6 + 4] = ly + rampNormal.y * curbH;
    curbPosL[i * 6 + 5] = lz + rampNormal.z * curbH;

    curbPosR[i * 6] = rx;
    curbPosR[i * 6 + 1] = ry;
    curbPosR[i * 6 + 2] = rz;
    curbPosR[i * 6 + 3] = rx + rampNormal.x * curbH;
    curbPosR[i * 6 + 4] = ry + rampNormal.y * curbH;
    curbPosR[i * 6 + 5] = rz + rampNormal.z * curbH;

    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      soffitIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      curbIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  deckGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  deckGeo.setIndex(indices);
  deckGeo.computeVertexNormals();
  const deckMesh = new THREE.Mesh(deckGeo, surfaceMat);
  deckMesh.receiveShadow = true;
  rampGroup.add(deckMesh);

  const soffitGeo = new THREE.BufferGeometry();
  soffitGeo.setAttribute('position', new THREE.BufferAttribute(soffitPos, 3));
  soffitGeo.setAttribute('uv', new THREE.BufferAttribute(soffitUvs, 2));
  soffitGeo.setIndex(soffitIdx);
  soffitGeo.computeVertexNormals();
  rampGroup.add(new THREE.Mesh(soffitGeo, mats.concreteViaduct));

  const fasciaMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
  for (const sPos of [sidePosL, sidePosR]) {
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    sGeo.setIndex(curbIdx);
    sGeo.computeVertexNormals();
    rampGroup.add(new THREE.Mesh(sGeo, fasciaMat));
  }

  const parapetMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  for (const cPos of [curbPosL, curbPosR]) {
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    cGeo.setIndex(curbIdx);
    cGeo.computeVertexNormals();
    rampGroup.add(new THREE.Mesh(cGeo, parapetMat));
  }

  // Outer-curve yellow-black reflective chevron warning posts along tight cloverleaf loops
  if (chevronSamples.length > 0) {
    const postGeo = new THREE.BoxGeometry(0.14, 1.35, 0.14);
    const boardGeo = new THREE.BoxGeometry(0.95, 0.85, 0.08);
    for (const cs of chevronSamples) {
      const marker = new THREE.Group();
      const post = new THREE.Mesh(postGeo, mats.brushedSteel);
      post.position.y = 0.68;
      const board = new THREE.Mesh(boardGeo, mats.chevronMat);
      board.position.y = 1.25;
      marker.add(post, board);
      marker.position.copy(cs.pos).addScaledVector(cs.right, cs.outerSign * (halfW + 0.18));
      marker.lookAt(marker.position.clone().sub(cs.tan));
      rampGroup.add(marker);
    }
  }

  return rampGroup;
}

/**
 * Procedural generator for true 3D multi-level banked cloverleaf interchange junctions:
 * - Level 1 (y = 0, Z-axis): Player's main expressway passes unobstructed underneath.
 * - Level 2 (y = clearanceY, X-axis): Elevated cross-expressway box-girder deck + acoustic screens + NHAI gantry sign.
 * - 4 Banked 270-degree Loop Ramps (`mats.asphaltLoopRamp`) + curve chevrons + piers.
 * - 4 Sweeping Outer Exit Collector Slip-Ramps (`mats.asphaltExitSlip`) + gore apron plates.
 */
export function createCloverleafInterchange(
  mainRoadWidth: number,
  mats: MaterialLibrary,
  crossWidth = 20,
  clearanceY = 9.4,
  label = 'Expressway Cloverleaf',
  skipLoopQuadrants: number[] = []
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ProceduralCloverleafInterchange';

  const loopRadius = 30;
  const cxOffset = mainRoadWidth * 0.5 + loopRadius - 0.8;
  const czOffset = crossWidth * 0.5 + loopRadius - 0.8;
  const bridgeSpan = Math.max(176, mainRoadWidth + loopRadius * 4.4);

  // Level 2 Overpass Bridge Deck along X (perpendicular above main Z-axis expressway)
  const deckGeo = new THREE.BoxGeometry(bridgeSpan, 1.45, crossWidth);
  const deckMesh = new THREE.Mesh(deckGeo, mats.concreteViaduct);
  deckMesh.position.set(0, clearanceY, 0);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  for (const bz of [-crossWidth * 0.36, 0, crossWidth * 0.36]) {
    const girderRib = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan - 0.8, 0.42, 1.1),
      mats.concreteViaduct
    );
    girderRib.position.set(0, clearanceY - 0.82, bz);
    group.add(girderRib);
  }

  // Upper expressway asphalt deck
  const deckSurface = new THREE.Mesh(
    new THREE.BoxGeometry(bridgeSpan - 0.5, 0.14, crossWidth - 1.6),
    mats.asphaltExpressway
  );
  deckSurface.position.set(0, clearanceY + 0.78, 0);
  deckSurface.receiveShadow = true;
  group.add(deckSurface);

  // Ground approaches: the cross expressway must climb from terrain level onto
  // the overpass instead of floating as an isolated deck with open ends.
  const approachLen = Math.max(52, clearanceY * 5.6);
  const approachAngle = Math.atan2(clearanceY, approachLen);
  for (const dir of [-1, 1]) {
    const midX = dir * (bridgeSpan * 0.5 + approachLen * 0.5 - 0.6);
    const midY = clearanceY * 0.5 + 0.1;
    const ramp = new THREE.Mesh(
      new THREE.BoxGeometry(approachLen, 1.5, crossWidth),
      mats.concreteViaduct
    );
    ramp.position.set(midX, midY, 0);
    ramp.rotation.z = dir * approachAngle;
    ramp.receiveShadow = true;
    group.add(ramp);

    const approachSurface = new THREE.Mesh(
      new THREE.BoxGeometry(approachLen - 0.6, 0.14, crossWidth - 1.6),
      mats.asphaltExpressway
    );
    approachSurface.position.set(midX, midY + 0.82, 0);
    approachSurface.rotation.z = dir * approachAngle;
    approachSurface.receiveShadow = true;
    group.add(approachSurface);

    for (const pz of [-crossWidth * 0.48, crossWidth * 0.48]) {
      const approachWall = new THREE.Mesh(
        new THREE.BoxGeometry(approachLen, 1.05, 0.45),
        mats.njBarrier
      );
      approachWall.position.set(midX, midY + 1.32, pz);
      approachWall.rotation.z = dir * approachAngle;
      group.add(approachWall);
    }
  }

  // Crash parapets + green/white anti-glare screens along cross overpass deck
  for (const pz of [-crossWidth * 0.48, crossWidth * 0.48]) {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan, 1.05, 0.45),
      mats.njBarrier
    );
    wall.position.set(0, clearanceY + 1.24, pz);
    group.add(wall);

    const acousticPanel = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan - 1.2, 1.38, 0.14),
      mats.flyoverGreenWhitePanelMat
    );
    acousticPanel.position.set(0, clearanceY + 2.44, pz);
    group.add(acousticPanel);
  }

  // Supporting piers with hammerhead caps & yellow-black bumpers strictly outside main Z-roadway
  const halfClear = mainRoadWidth * 0.5 + 4.8;
  for (const px of [
    -halfClear,
    halfClear,
    -bridgeSpan * 0.28,
    bridgeSpan * 0.28,
    -bridgeSpan * 0.46,
    bridgeSpan * 0.46,
  ]) {
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.25, crossWidth * 0.86),
      mats.concreteViaduct
    );
    cap.position.set(px, clearanceY - 1.38, 0);
    group.add(cap);

    for (const pz of [-crossWidth * 0.28, crossWidth * 0.28]) {
      const pier = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 1.08, clearanceY + 1.4, 12),
        mats.concreteViaduct
      );
      pier.position.set(px, clearanceY * 0.5 - 0.85, pz);
      group.add(pier);

      const bumper = new THREE.Mesh(
        new THREE.CylinderGeometry(1.16, 1.22, 1.4, 12),
        mats.pierBumperMat
      );
      bumper.position.set(px, 0.7, pz);
      group.add(bumper);
    }
  }

  // NHAI Royal Blue Cloverleaf Overpass Fascia Signs facing both oncoming directions on Z
  const signTex = createSignTexture('CLOVERLEAF', label, 'MULTI-LEVEL INTERCHANGE', '#0b4ea2');
  const signMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.44, metalness: 0.04 }),
    signTex
  );
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 3.6), signMat);
  sign.position.set(0, clearanceY + 1.35, crossWidth * 0.5 + 0.3);
  group.add(sign);

  const signBack = sign.clone();
  signBack.rotation.y = Math.PI;
  signBack.position.z = -crossWidth * 0.5 - 0.3;
  group.add(signBack);

  // 4 Quadrant 270° Tight Banked Loop Ramps (`mats.asphaltLoopRamp`) + 4 Proportional Collector Slip-Ramps (`mats.asphaltExitSlip`)
  const upperDeckY = clearanceY + 0.76;
  const lowerDeckY = 0.04;

  const quadrants = [
    { sx: 1, sz: 1 },
    { sx: -1, sz: 1 },
    { sx: -1, sz: -1 },
    { sx: 1, sz: -1 },
  ];

  const goreApronGeo = new THREE.BoxGeometry(5.6, 0.05, 18.0);
  const loopGrassMat = new THREE.MeshStandardMaterial({ color: 0x3b7635, roughness: 0.88 });
  const rampPoleGeo = new THREE.CylinderGeometry(0.08, 0.12, 6.2, 6);
  const rampArmGeo = new THREE.BoxGeometry(1.45, 0.1, 0.12);
  const rampHeadGeo = new THREE.BoxGeometry(0.7, 0.12, 0.32);

  for (let qIdx = 0; qIdx < quadrants.length; qIdx++) {
    const quad = quadrants[qIdx];
    const cx = quad.sx * cxOffset;
    const cz = quad.sz * czOffset;

    // Landscaped green grass island inside each proportional cloverleaf petal + perimeter high-mast floodlight
    const petalLawn = new THREE.Mesh(
      new THREE.CylinderGeometry(loopRadius - 4.8, loopRadius - 4.2, 0.28, 28),
      loopGrassMat
    );
    petalLawn.position.set(cx, 0.1, cz);
    group.add(petalLawn);

    const mast = createHighMastTower(mats);
    mast.position.set(cx, 0, cz);
    group.add(mast);

    if (skipLoopQuadrants.includes(qIdx)) continue;

    // 270-degree Loop Curve: branches flush from Z-highway shoulder edge and merges cleanly into X-overpass deck
    const aStart = quad.sx > 0 ? Math.PI : 0;
    const deltaAng = (quad.sx * quad.sz > 0 ? -1 : 1) * Math.PI * 1.5;
    const loopPts3D: THREE.Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const u = i / 32;
      const angle = aStart + u * deltaAng;
      const lx = cx + Math.cos(angle) * loopRadius;
      const lz = cz + Math.sin(angle) * loopRadius;
      const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
      const ly = lowerDeckY + ease * (upperDeckY - lowerDeckY);
      loopPts3D.push(new THREE.Vector3(lx, ly, lz));
    }
    const loopCurve = new THREE.CatmullRomCurve3(loopPts3D);
    group.add(
      buildBankedRampRibbon(
        loopCurve,
        36,
        5.2,
        0.2,
        mats,
        mats.asphaltLoopRamp,
        true
      )
    );

    // Proportional Outer Sweeping Directional Exit/Merge Collector Slip-Ramp (`mats.asphaltExitSlip`)
    const outerEndX = Math.min(bridgeSpan * 0.5 - 6, cxOffset + loopRadius + 14);
    const outerStartZ = czOffset + loopRadius + 24;
    const outerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(quad.sx * (mainRoadWidth * 0.5 - 0.4), lowerDeckY, quad.sz * outerStartZ),
      new THREE.Vector3(quad.sx * (mainRoadWidth * 0.5 + 8.5), lowerDeckY + 0.7, quad.sz * (outerStartZ - 18)),
      new THREE.Vector3(quad.sx * (cxOffset + loopRadius + 4), lowerDeckY + 3.4, quad.sz * (czOffset + loopRadius * 0.65)),
      new THREE.Vector3(quad.sx * (outerEndX - 4), lowerDeckY + 6.6, quad.sz * (crossWidth * 0.5 + 11)),
      new THREE.Vector3(quad.sx * outerEndX, upperDeckY, quad.sz * (crossWidth * 0.5 - 0.8)),
    ]);
    group.add(
      buildBankedRampRibbon(
        outerCurve,
        28,
        5.0,
        0.14,
        mats,
        mats.asphaltExitSlip,
        false
      )
    );

    // Flush exit/merge gore taper plate + LHT Indian gore crash cushion barrels
    const lowerGore = new THREE.Mesh(goreApronGeo, mats.asphaltExitSlip);
    lowerGore.position.set(
      quad.sx * (mainRoadWidth * 0.5 + 1.4),
      0.03,
      quad.sz * (czOffset + loopRadius + 16)
    );
    lowerGore.rotation.y = quad.sx * quad.sz * 0.11;
    group.add(lowerGore);

    const goreNose = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.15, 1.05, 10),
      mats.pierBumperMat
    );
    goreNose.position.set(
      quad.sx * (mainRoadWidth * 0.5 + 2.4),
      0.54,
      quad.sz * (czOffset + loopRadius + 9)
    );
    group.add(goreNose);

    // Directional left-slip / 270-degree loop indicator signboard for LHT clarity
    const slipLabelTex = createSignTexture(
      'LHT',
      quad.sx < 0 ? 'LEFT SLIP EXIT' : '270° LOOP RAMP',
      'KEEP LEFT ON TAPER',
      '#0b4ea2'
    );
    const slipLabelMat = mats.registerNightSign(
      new THREE.MeshStandardMaterial({ map: slipLabelTex, roughness: 0.42 }),
      slipLabelTex
    );
    const slipPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.1, 3.8, 6),
      mats.brushedSteel
    );
    slipPost.position.set(
      quad.sx * (mainRoadWidth * 0.5 + 3.4),
      1.9,
      quad.sz * (czOffset + loopRadius + 19)
    );
    const slipBoard = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 1.3, 0.14),
      makeSingleSidedSignMaterials(slipLabelMat, mats.brushedSteel)
    );
    slipBoard.position.set(
      quad.sx * (mainRoadWidth * 0.5 + 3.4),
      3.55,
      quad.sz * (czOffset + loopRadius + 19)
    );
    group.add(slipPost, slipBoard);

    // Curved Ramp Streetlight Poles along petal curve so driver sees sweeping lighted loops
    for (const uLamp of [0.28, 0.52, 0.76]) {
      const lp = loopCurve.getPointAt(uLamp);
      const radial = new THREE.Vector3(lp.x - cx, 0, lp.z - cz).normalize();
      const poleGroup = new THREE.Group();
      poleGroup.position.set(lp.x + radial.x * 2.9, lp.y, lp.z + radial.z * 2.9);
      poleGroup.rotation.y = Math.atan2(-radial.x, -radial.z) + Math.PI * 0.5;

      const pole = new THREE.Mesh(rampPoleGeo, mats.brushedSteel);
      pole.position.y = 3.1;
      const arm = new THREE.Mesh(rampArmGeo, mats.brushedSteel);
      arm.position.set(-0.7, 6.1, 0);
      const head = new THREE.Mesh(rampHeadGeo, mats.lampLedCoolMat);
      head.position.set(-1.35, 6.02, 0);
      poleGroup.add(pole, arm, head);
      group.add(poleGroup);
    }

    // Concrete cylindrical support piers beneath loop & outer slip ramps
    for (const uPier of [0.42, 0.66, 0.85]) {
      const midPt = loopCurve.getPointAt(uPier);
      if (midPt.y > 2.0) {
        const rampPier = new THREE.Mesh(
          new THREE.CylinderGeometry(0.78, 0.98, midPt.y - 0.5, 8),
          mats.concreteViaduct
        );
        rampPier.position.set(midPt.x, (midPt.y - 0.5) * 0.5, midPt.z);
        group.add(rampPier);
      }
    }
    for (const uOuter of [0.45, 0.75]) {
      const outerMid = outerCurve.getPointAt(uOuter);
      if (outerMid.y > 2.0) {
        const outerPier = new THREE.Mesh(
          new THREE.CylinderGeometry(0.75, 0.94, outerMid.y - 0.5, 8),
          mats.concreteViaduct
        );
        outerPier.position.set(outerMid.x, (outerMid.y - 0.5) * 0.5, outerMid.z);
        group.add(outerPier);
      }
    }
  }

  return group;
}

/**
 * Overhead ANPR Speed Camera Enforcement Gantry with radar pods, IR flashers, and speed-limit board
 */
export function createSpeedCameraGantry(
  roadWidth: number,
  limitKmh: number,
  label: string,
  mats: MaterialLibrary
): THREE.Group {
  const span = roadWidth + 3.6;
  const g = createTrussGantryFrame(span, 8.6, mats);
  g.name = `SpeedCameraGantry_${limitKmh}`;

  const boardTex = createSignTexture(
    'ANPR',
    `SPEED CAMERA · LIMIT ${limitKmh} KM/H`,
    label,
    '#0f3d7a',
    4
  );
  const boardMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.38,
      metalness: 0.06,
    }),
    boardTex
  );
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(11.5, span * 0.62), 2.35, 0.22),
    makeSingleSidedSignMaterials(boardMat, mats.brushedSteel)
  );
  board.position.set(0, 7.1, 0);
  g.add(board);

  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.6,
  });
  const radarLensMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 2.1,
    roughness: 0.2,
  });

  const laneSpacing = Math.max(2.8, roadWidth * 0.24);
  for (const cx of [-laneSpacing, laneSpacing]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 0.95), housingMat);
    pod.position.set(cx, 5.72, 0.25);
    pod.rotation.x = 0.24;
    g.add(pod);

    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.12, 12),
      radarLensMat
    );
    lens.rotation.x = Math.PI / 2 + 0.24;
    lens.position.set(cx, 5.66, 0.72);
    g.add(lens);
  }

  const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.28, 0.38), beaconMat);
  beacon.position.set(0, 8.95, 0);
  g.add(beacon);

  return g;
}

function addRampSupportPiers(
  group: THREE.Group,
  curve: THREE.CatmullRomCurve3,
  fractions: number[],
  mats: MaterialLibrary
): void {
  for (const u of fractions) {
    const pt = curve.getPointAt(u);
    if (pt.y > 2.0) {
      const h = pt.y - 0.5;
      const pier = new THREE.Mesh(
        new THREE.CylinderGeometry(0.76, 0.95, h, 8),
        mats.concreteViaduct
      );
      pier.position.set(pt.x, h * 0.5, pt.z);
      group.add(pier);
    }
  }
}

function addInterchangeSignalPortal(
  group: THREE.Group,
  x: number,
  y: number,
  z: number,
  span: number,
  mats: MaterialLibrary,
  rotY = 0
): void {
  const g = createTrussGantryFrame(span, 5.8, mats);
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 1.5,
  });
  for (const lx of [-span * 0.22, span * 0.22]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 0.34), housingMat);
    head.position.set(lx, 5.1, 0);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), greenMat);
    bulb.position.set(lx, 4.82, 0.18);
    g.add(head, bulb);
  }
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  group.add(g);
}

/**
 * Dispatcher building 8 physically distinct, architecturally accurate 3D interchange topologies
 * with all piers strictly outside the main roadway clearance envelope.
 */
export function createInterchangeByStyle(
  style: InterchangeStyle,
  mainRoadWidth: number,
  mats: MaterialLibrary,
  crossWidth = 20,
  clearanceY = 9.4,
  label = 'Expressway Interchange',
  skipLoopQuadrants: number[] = []
): THREE.Group {
  if (style === 'cloverleaf') {
    return createCloverleafInterchange(
      mainRoadWidth,
      mats,
      crossWidth,
      clearanceY,
      label,
      skipLoopQuadrants
    );
  }

  if (style === 'cd_cloverleaf') {
    const group = createCloverleafInterchange(
      mainRoadWidth,
      mats,
      crossWidth,
      clearanceY,
      `${label} (C-D)`,
      skipLoopQuadrants
    );
    group.name = 'CollectorDistributorCloverleaf';
    // Parallel Collector-Distributor (C-D) physical concrete separation curbs + outer gantry portals
    const cdOffsetX = mainRoadWidth * 0.5 + 3.85;
    for (const sx of [-1, 1]) {
      const cdDivider = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.92, 168),
        mats.njBarrier
      );
      cdDivider.position.set(sx * cdOffsetX, 0.46, 0);
      group.add(cdDivider);

      const cdApron = new THREE.Mesh(
        new THREE.BoxGeometry(6.8, 0.08, 178),
        mats.asphaltExitSlip
      );
      cdApron.position.set(sx * (cdOffsetX + 3.6), 0.03, 0);
      group.add(cdApron);
    }
    const cdSign = createHighwaySign(
      mainRoadWidth + 6,
      'C-D LANE',
      `${label} · COLLECTOR-DISTRIBUTOR`,
      'SEPARATED WEAVING CORRIDOR · EXPRESS LANES STRAIGHT',
      mats,
      [
        { arrow: '↑', place: 'EXPRESS THROUGH LANES', km: 'STRAIGHT' },
        { arrow: '↖', place: 'C-D COLLECTOR LOOPS', km: 'KEEP LEFT' },
      ],
      '#0b4ea2'
    );
    cdSign.position.set(0, 0, 92);
    group.add(cdSign);
    return group;
  }

  if (style === 'parclo') {
    // Partial Cloverleaf (Parclo A2): 2 diagonal opposite 270° loops + 2 straight diagonal slip ramps
    const group = createCloverleafInterchange(
      mainRoadWidth,
      mats,
      crossWidth,
      clearanceY,
      `${label} (Parclo)`,
      [1, 3]
    );
    group.name = 'ParcloInterchange';
    const upperY = clearanceY + 0.76;
    const diagQuads = [
      { sx: -1, sz: 1 },
      { sx: 1, sz: -1 },
    ];
    for (const q of diagQuads) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 - 0.3), 0.05, q.sz * 76),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 10), 1.6, q.sz * 48),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 26), upperY * 0.68, q.sz * (crossWidth * 0.5 + 14)),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 44), upperY, q.sz * (crossWidth * 0.5 - 0.6)),
      ]);
      group.add(buildBankedRampRibbon(curve, 22, 5.0, 0.08, mats, mats.asphaltExitSlip, false));
      addRampSupportPiers(group, curve, [0.45, 0.78], mats);
    }
    return group;
  }

  if (style === 'diamond') {
    const diamondSpan = Math.max(128, mainRoadWidth + 96);
    const group = createCrossFlyoverBridge(
      mainRoadWidth,
      crossWidth,
      clearanceY,
      `${label} · Diamond`,
      mats,
      diamondSpan
    );
    group.name = 'DiamondInterchange';
    const upperY = clearanceY + 0.76;
    const quads = [
      { sx: 1, sz: 1 },
      { sx: -1, sz: 1 },
      { sx: -1, sz: -1 },
      { sx: 1, sz: -1 },
    ];
    for (const q of quads) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 - 0.3), 0.05, q.sz * 82),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 8), 1.4, q.sz * 50),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 20), upperY * 0.65, q.sz * (crossWidth * 0.5 + 12)),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 32), upperY, q.sz * (crossWidth * 0.5 - 0.6)),
      ]);
      group.add(buildBankedRampRibbon(curve, 20, 4.8, 0.03, mats, mats.asphaltExitSlip, false));
      addRampSupportPiers(group, curve, [0.5, 0.8], mats);
    }
    addInterchangeSignalPortal(group, -(mainRoadWidth * 0.5 + 30), upperY, 0, crossWidth, mats, Math.PI / 2);
    addInterchangeSignalPortal(group, mainRoadWidth * 0.5 + 30, upperY, 0, crossWidth, mats, Math.PI / 2);
    return group;
  }

  if (style === 'spui') {
    // Single-Point Urban Interchange: flared central hourglass deck + 4 tight skewed X-ramps + central signal hub
    const spuiSpan = Math.max(118, mainRoadWidth + 86);
    const group = createCrossFlyoverBridge(
      mainRoadWidth,
      crossWidth + 6,
      clearanceY,
      `${label} · SPUI`,
      mats,
      spuiSpan
    );
    group.name = 'SinglePointUrbanInterchange';
    const upperY = clearanceY + 0.76;

    // Widened central concrete diamond plaza above main lanes
    const plaza = new THREE.Mesh(
      new THREE.BoxGeometry(mainRoadWidth + 24, 1.4, crossWidth + 22),
      mats.concreteViaduct
    );
    plaza.position.set(0, clearanceY, 0);
    plaza.rotation.y = Math.PI * 0.25;
    group.add(plaza);

    const plazaTop = new THREE.Mesh(
      new THREE.BoxGeometry(mainRoadWidth + 22, 0.16, crossWidth + 20),
      mats.asphaltExpressway
    );
    plazaTop.position.set(0, clearanceY + 0.78, 0);
    plazaTop.rotation.y = Math.PI * 0.25;
    group.add(plazaTop);

    // Central high-clearance SPUI multi-arm signal gantry
    addInterchangeSignalPortal(group, 0, upperY, 0, crossWidth + 10, mats, Math.PI * 0.25);

    const quads = [
      { sx: 1, sz: 1 },
      { sx: -1, sz: 1 },
      { sx: -1, sz: -1 },
      { sx: 1, sz: -1 },
    ];
    for (const q of quads) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 - 0.3), 0.05, q.sz * 76),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 6.5), 1.8, q.sz * 44),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 13), upperY * 0.72, q.sz * 20),
        new THREE.Vector3(q.sx * (mainRoadWidth * 0.5 + 18), upperY, q.sz * (crossWidth * 0.5 - 0.5)),
      ]);
      group.add(buildBankedRampRibbon(curve, 18, 4.9, 0.04, mats, mats.asphaltExitSlip, false));
      addRampSupportPiers(group, curve, [0.55, 0.82], mats);
    }
    return group;
  }

  if (style === 'trumpet') {
    // Asymmetric Trumpet Interchange: compact 270° banked trumpet loop on West (-X), sweeping Y-flyover on East (+X) flush with deck
    const trumpetSpan = Math.max(156, mainRoadWidth + 124);
    const group = createCrossFlyoverBridge(
      mainRoadWidth,
      crossWidth,
      clearanceY,
      `${label} · Trumpet`,
      mats,
      trumpetSpan
    );
    group.name = 'TrumpetInterchange';
    const upperY = clearanceY + 0.76;
    const loopR = 30;
    const cx = -(mainRoadWidth * 0.5 + loopR - 0.8);
    const cz = -(crossWidth * 0.5 + loopR - 0.8);

    const loopPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      const ang = u * Math.PI * 1.5;
      const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
      loopPts.push(
        new THREE.Vector3(
          cx + Math.cos(ang) * loopR,
          0.05 + ease * (upperY - 0.05),
          cz + Math.sin(ang) * loopR
        )
      );
    }
    const loopCurve = new THREE.CatmullRomCurve3(loopPts);
    group.add(buildBankedRampRibbon(loopCurve, 30, 5.2, 0.2, mats, mats.asphaltLoopRamp, true));
    addRampSupportPiers(group, loopCurve, [0.45, 0.7, 0.88], mats);

    const mast = createHighMastTower(mats);
    mast.position.set(cx, 0, cz);
    group.add(mast);

    // Sweeping directional Y-branch flyover on opposite side (+X) merging cleanly onto cross deck
    const sweepEndX = Math.min(trumpetSpan * 0.5 - 6, mainRoadWidth * 0.5 + 52);
    const sweepCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(mainRoadWidth * 0.5 - 0.3, 0.05, 82),
      new THREE.Vector3(mainRoadWidth * 0.5 + 14, 2.2, 48),
      new THREE.Vector3(mainRoadWidth * 0.5 + 36, upperY * 0.78, 16),
      new THREE.Vector3(sweepEndX, upperY, 0),
    ]);
    group.add(buildBankedRampRibbon(sweepCurve, 26, 5.4, 0.14, mats, mats.asphaltExitSlip, true));
    addRampSupportPiers(group, sweepCurve, [0.42, 0.72, 0.9], mats);
    return group;
  }

  if (style === 'directional_t') {
    // Multi-tier 3-Level Braided Directional T-Stack (compact sweeping elevated flyovers tied cleanly to cross deck)
    const dirTSpan = Math.max(168, mainRoadWidth + 136);
    const group = createCrossFlyoverBridge(
      mainRoadWidth,
      crossWidth,
      clearanceY,
      `${label} · 3-Level T`,
      mats,
      dirTSpan
    );
    group.name = 'DirectionalTStackInterchange';
    const upperY2 = clearanceY + 0.76;
    const upperY3 = clearanceY + 5.6;

    for (const sx of [-1, 1]) {
      const endSweepX = Math.min(dirTSpan * 0.5 - 6, mainRoadWidth * 0.5 + 58);
      const highSweep = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 - 0.3), 0.05, 92),
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 + 14), 3.2, 52),
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 + 36), upperY3, 14),
        new THREE.Vector3(sx * endSweepX, upperY2, 0),
      ]);
      group.add(buildBankedRampRibbon(highSweep, 28, 5.4, 0.15, mats, mats.asphaltLoopRamp, true));
      addRampSupportPiers(group, highSweep, [0.35, 0.58, 0.82], mats);

      const slipExit = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 - 0.3), 0.05, -82),
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 + 14), 2.4, -44),
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 + 42), upperY2, -(crossWidth * 0.5 - 0.6)),
      ]);
      group.add(buildBankedRampRibbon(slipExit, 22, 5.0, 0.12, mats, mats.asphaltExitSlip, false));
      addRampSupportPiers(group, slipExit, [0.48, 0.8], mats);
    }
    return group;
  }

  // 'roundabout_interchange': Elevated Rotary Ring Bridge spanning high above the main corridor
  const group = new THREE.Group();
  group.name = 'RoundaboutInterchange';
  const ringRadius = Math.max(24, mainRoadWidth * 0.75 + 12);
  const ringPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * ringRadius, clearanceY + 0.76, Math.sin(a) * ringRadius));
  }
  const ringCurve = new THREE.CatmullRomCurve3(ringPts, true);
  group.add(buildBankedRampRibbon(ringCurve, 44, 9.2, 0.04, mats, mats.asphaltExpressway, false));

  // Piers strictly outside mainRoadWidth
  const halfClear = mainRoadWidth * 0.5 + 4.8;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const px = Math.cos(a) * ringRadius;
    const pz = Math.sin(a) * ringRadius;
    if (Math.abs(px) < halfClear) continue;
    const pier = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 1.05, clearanceY, 10),
      mats.concreteViaduct
    );
    pier.position.set(px, clearanceY * 0.5 - 0.3, pz);
    group.add(pier);
  }

  const rotarySignTex = createSignTexture(
    'ROTARY',
    label,
    'GRADE-SEPARATED ROUNDABOUT INTERCHANGE',
    '#0b4ea2'
  );
  const rotarySignMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: rotarySignTex, roughness: 0.42 }),
    rotarySignTex
  );
  const rotaryFascia = new THREE.Mesh(
    new THREE.BoxGeometry(12.2, 3.1, 0.28),
    makeSingleSidedSignMaterials(rotarySignMat, mats.brushedSteel)
  );
  rotaryFascia.position.set(0, clearanceY + 1.8, ringRadius + 4.9);
  group.add(rotaryFascia);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const ramp = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * (mainRoadWidth * 0.5 + 2.0), 0.05, sz * 102),
        new THREE.Vector3(sx * (ringRadius * 0.85), clearanceY * 0.48, sz * (ringRadius + 24)),
        new THREE.Vector3(sx * (ringRadius * 0.72), clearanceY + 0.76, sz * (ringRadius * 0.72)),
      ]);
      group.add(buildBankedRampRibbon(ramp, 20, 5.0, 0.08, mats, mats.asphaltExitSlip, false));
      addRampSupportPiers(group, ramp, [0.55], mats);
    }
  }
  return group;
}

/**
 * Open-ended Shivalik Highway Twin-Tube / Single-Vault Tunnel Portal along NH-5
 * (Pinjore–Parwanoo & Himalayan Expressway Tunnel): strictly keeps road lane envelope open.
 */
export function createHighwayTunnelPortal(
  roadWidth: number,
  tunnelLengthM: number,
  label: string,
  mats: MaterialLibrary
): THREE.Group {
  const g = new THREE.Group();
  g.name = `HighwayTunnel_${label}`;
  const innerHalf = roadWidth * 0.5 + 2.4;
  const wallH = 3.4;
  const archR = innerHalf;
  const totalLen = Math.max(48, tunnelLengthM);

  const archMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.88,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const portalMat = mats.concreteViaduct;

  // Semicircular vaulted ceiling + concrete side lining walls leaving entire road open
  const vaultGeo = new THREE.CylinderGeometry(
    archR,
    archR,
    totalLen,
    18,
    1,
    true,
    0,
    Math.PI
  );
  vaultGeo.rotateX(Math.PI / 2);
  vaultGeo.rotateZ(Math.PI / 2);
  const vault = new THREE.Mesh(vaultGeo, archMat);
  vault.position.set(0, wallH, 0);
  g.add(vault);

  for (const sx of [-1, 1]) {
    const sideWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, wallH + 0.4, totalLen),
      archMat
    );
    sideWall.position.set(sx * (innerHalf + 0.45), wallH * 0.5, 0);
    g.add(sideWall);

    // Reflective amber/white safety delineator kerb stripe inside tunnel walls
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.24, totalLen - 2),
      mats.chevronMat
    );
    stripe.position.set(sx * (innerHalf - 0.02), 1.05, 0);
    g.add(stripe);
  }

  // Concrete portal headwalls at entry (+Z) & exit (-Z) without blocking carriageway
  for (const sz of [-1, 1]) {
    const zPortal = sz * (totalLen * 0.5);
    for (const sx of [-1, 1]) {
      const pylon = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, wallH + archR + 2.2, 2.2),
        portalMat
      );
      pylon.position.set(sx * (innerHalf + 1.55), (wallH + archR + 2.2) * 0.5, zPortal);
      g.add(pylon);
    }
    const header = new THREE.Mesh(
      new THREE.BoxGeometry(innerHalf * 2 + 6.4, 2.4, 2.2),
      portalMat
    );
    header.position.set(0, wallH + archR + 0.8, zPortal);
    g.add(header);
  }

  // Green IRC Tunnel Entry Portal Boards facing oncoming drivers (-Z face = index 5)
  const portalTex = createSignTexture(
    'TUNNEL',
    label.toUpperCase(),
    `LENGTH ${Math.round(totalLen)} M · SWITCH ON HEADLIGHTS`,
    '#06603b',
    4
  );
  const portalSignMat = mats.registerNightSign(
    new THREE.MeshStandardMaterial({ map: portalTex, roughness: 0.36 }),
    portalTex
  );
  const entryBoard = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(12.5, roadWidth * 0.72), 2.25, 0.24),
    makeSingleSidedSignMaterials(portalSignMat, mats.brushedSteel)
  );
  entryBoard.position.set(0, wallH + archR + 0.5, totalLen * 0.5 + 1.18);
  g.add(entryBoard);

  // Warm sodium ceiling strip luminaires & twin ventilation jet fans inside tunnel crown
  const lightGeo = new THREE.BoxGeometry(1.8, 0.14, 0.55);
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    emissive: 0xf59e0b,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  const fanGeo = new THREE.CylinderGeometry(0.46, 0.46, 2.2, 10);
  fanGeo.rotateX(Math.PI / 2);
  for (let lz = -totalLen * 0.44; lz <= totalLen * 0.44; lz += 22) {
    const lamp = new THREE.Mesh(lightGeo, lampGlowMat);
    lamp.position.set(0, wallH + archR - 0.55, lz);
    g.add(lamp);

    if (Math.abs(lz) < totalLen * 0.35) {
      const fan = new THREE.Mesh(fanGeo, mats.brushedSteel);
      fan.position.set(innerHalf * 0.42, wallH + archR - 1.05, lz + 9);
      g.add(fan);
    }
  }

  return g;
}

/**
 * UNESCO Kalka–Shimla Heritage Narrow-Gauge Toy Train (762 mm) & hillside trackbed rig
 */
export function createKalkaShimlaTrainRig(mats: MaterialLibrary): {
  group: THREE.Group;
  trainMesh: THREE.Group;
  spanMeters: number;
} {
  const spanMeters = 280;
  const group = new THREE.Group();
  group.name = 'KalkaShimlaHeritageRailway';

  const ballast = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.36, spanMeters),
    mats.terrainHills
  );
  ballast.position.y = 0.18;
  group.add(ballast);

  const railMat = mats.brushedSteel;
  const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x452c1e, roughness: 0.9 });
  for (const rx of [-0.42, 0.42]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, spanMeters), railMat);
    rail.position.set(rx, 0.44, 0);
    group.add(rail);
  }
  const sleeperGeo = new THREE.BoxGeometry(1.55, 0.1, 0.22);
  for (let sz = -spanMeters * 0.48; sz <= spanMeters * 0.48; sz += 2.4) {
    const sleeper = new THREE.Mesh(sleeperGeo, sleeperMat);
    sleeper.position.set(0, 0.36, sz);
    group.add(sleeper);
  }

  // Shivalik Deluxe Railcar + 2 Blue/Cream Heritage Coaches
  const trainMesh = new THREE.Group();
  const blueBodyMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.38 });
  const creamRoofMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, roughness: 0.42 });
  const yellowStripeMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.14,
    metalness: 0.4,
  });
  const headLampMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfde047,
    emissiveIntensity: 2.2,
  });

  const carOffsets = [-16, 0, 16];
  carOffsets.forEach((cz, idx) => {
    const coach = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.55, 13.5), blueBodyMat);
    hull.position.y = 1.45;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.38, 13.7), creamRoofMat);
    roof.position.y = 2.42;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.24, 13.55), yellowStripeMat);
    stripe.position.y = 1.15;
    const windows = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.62, 11.4), glassMat);
    windows.position.y = 1.75;
    const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.45, 11.2), mats.brushedSteel);
    bogie.position.y = 0.62;
    coach.add(hull, roof, stripe, windows, bogie);

    if (idx === 0) {
      const noseLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.2, 10), headLampMat);
      noseLamp.rotation.x = Math.PI / 2;
      noseLamp.position.set(0, 1.4, -6.82);
      coach.add(noseLamp);
    }
    coach.position.z = cz;
    trainMesh.add(coach);
  });

  group.add(trainMesh);
  return { group, trainMesh, spanMeters };
}

/**
 * NHAI / ATMS Highway Traffic Surveillance CCTV Mast:
 * 7.5 m galvanized pole, cantilevered bracket arm, twin PTZ/bullet cameras,
 * rooftop solar PV panel, and active emerald telemetry status LED.
 */
export function createTrafficCameraMast(mats: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.5, 10);
  const pole = new THREE.Mesh(poleGeo, mats.brushedSteel);
  pole.position.y = 3.75;
  group.add(pole);

  const plinthGeo = new THREE.CylinderGeometry(0.32, 0.38, 0.45, 8);
  const plinth = new THREE.Mesh(plinthGeo, mats.concreteViaduct);
  plinth.position.y = 0.225;
  group.add(plinth);

  const boxGeo = new THREE.BoxGeometry(0.46, 0.62, 0.34);
  const cabinet = new THREE.Mesh(boxGeo, mats.brushedSteel);
  cabinet.position.set(0.24, 1.55, 0);
  group.add(cabinet);

  // Cantilevered camera boom arm extending over roadside shoulder
  const armGeo = new THREE.CylinderGeometry(0.06, 0.075, 2.35, 8);
  const arm = new THREE.Mesh(armGeo, mats.brushedSteel);
  arm.rotation.z = Math.PI / 2;
  arm.position.set(-1.1, 6.95, 0);
  group.add(arm);

  const camHousingGeo = new THREE.BoxGeometry(0.48, 0.24, 0.28);
  const lensGeo = new THREE.CylinderGeometry(0.07, 0.08, 0.12, 10);
  const lensGlowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.3,
    roughness: 0.15,
  });
  const statusLedMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x22c55e,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });

  // Twin bullet/PTZ housings monitoring northbound & southbound carriageway lanes
  for (const [cx, yaw] of [
    [-1.45, -0.35],
    [-2.05, 0.38],
  ] as const) {
    const camUnit = new THREE.Group();
    camUnit.position.set(cx, 6.78, 0);
    camUnit.rotation.y = yaw;

    const body = new THREE.Mesh(camHousingGeo, mats.whiteFacade);
    body.rotation.x = 0.24;
    camUnit.add(body);

    const lens = new THREE.Mesh(lensGeo, mats.darkGlass);
    lens.rotation.x = Math.PI / 2 + 0.24;
    lens.position.set(0, -0.05, 0.26);
    camUnit.add(lens);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.065, 0.015, 6, 12),
      lensGlowMat
    );
    ring.position.set(0, -0.06, 0.31);
    camUnit.add(ring);

    group.add(camUnit);
  }

  // Active live telemetry LED on cabinet & mast collar
  const statusLed = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), statusLedMat);
  statusLed.position.set(0.24, 1.92, 0.19);
  group.add(statusLed);

  // Tilted solar PV array at top of mast
  const solarMat = new THREE.MeshStandardMaterial({
    color: 0x172554,
    roughness: 0.22,
    metalness: 0.72,
  });
  const solarPanel = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.05, 0.78), solarMat);
  solarPanel.position.set(0, 7.62, 0);
  solarPanel.rotation.x = 0.38;
  group.add(solarPanel);

  return group;
}
