import * as THREE from 'three';
import { MaterialLibrary } from './materials';

export type CityBldgStyle =
  | 'glass'
  | 'apartment'
  | 'chandigarh'
  | 'commercial'
  | 'industrial'
  | 'colonial_hill';

export interface CityClusterSpec {
  cx: number;
  cz: number;
  cy: number;
  count: number;
  spreadX: number;
  spreadZ: number;
  minH: number;
  maxH: number;
  styles: CityBldgStyle[];
  tintPalette: number[];
  groundFollowTerrain?: boolean;
}

export interface CitySkylineStats {
  totalBuildings: number;
  heights: number[];
  nonMonotonicDirectionChanges: number;
}

/**
 * Evaluates a rich, non-monotonic urban skyline height envelope mixing golden-ratio
 * harmonics, downtown cluster peaks, and courtyard low-rise dips (never flat/monotonic).
 */
export function computeNonMonotonicBuildingHeight(
  wx: number,
  wz: number,
  clusterCx: number,
  clusterCz: number,
  minH: number,
  maxH: number,
  randVal: number
): number {
  const dx = (wx - clusterCx) * 0.0085;
  const dz = (wz - clusterCz) * 0.0065;
  const waveA = 0.5 + 0.5 * Math.sin(dx * 2.1 + dz * 1.45);
  const waveB = 0.5 + 0.5 * Math.cos(dx * 3.7 - dz * 2.9);
  const plazaDip = 0.35 + 0.65 * Math.abs(Math.sin(wx * 0.017 + wz * 0.013));
  const silhouetteFactor = Math.max(
    0,
    Math.min(1, waveA * 0.42 + waveB * 0.33 + plazaDip * 0.15 + randVal * 0.28 - 0.08)
  );
  return Number((minH + silhouetteFactor * (maxH - minH)).toFixed(2));
}

export function countHeightDirectionChanges(heights: ReadonlyArray<number>): number {
  if (heights.length < 3) return 0;
  let flips = 0;
  let prevSign = 0;
  for (let i = 1; i < heights.length; i++) {
    const diff = heights[i] - heights[i - 1];
    if (Math.abs(diff) < 0.75) continue;
    const sign = diff > 0 ? 1 : -1;
    if (prevSign !== 0 && sign !== prevSign) flips++;
    prevSign = sign;
  }
  return flips;
}

export function buildNonMonotonicCityBuildings(params: {
  group: THREE.Group;
  mats: MaterialLibrary;
  clusters: ReadonlyArray<CityClusterSpec>;
  isNearAnyRoad: (x: number, z: number, margin: number) => boolean;
  geometriesToDispose: THREE.BufferGeometry[];
  sampleTerrainHeight?: (x: number, z: number) => number;
}): CitySkylineStats {
  const {
    group,
    mats,
    clusters,
    isNearAnyRoad,
    geometriesToDispose,
    sampleTerrainHeight,
  } = params;

  const boxUnitGeo = new THREE.BoxGeometry(1, 1, 1);
  const canopyTrimGeo = new THREE.BoxGeometry(1, 1, 1);
  const tankGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  const pitchedRoofGeo = new THREE.ConeGeometry(0.76, 1, 4);
  pitchedRoofGeo.rotateY(Math.PI * 0.25);
  geometriesToDispose.push(boxUnitGeo, canopyTrimGeo, tankGeo, pitchedRoofGeo);

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  let bSeed = 2026;
  const bRand = () => {
    bSeed = (bSeed * 16807) % 2147483647;
    return (bSeed - 1) / 2147483646;
  };

  const bldgBuckets: Record<
    CityBldgStyle,
    Array<{ matrix: THREE.Matrix4; color: number }>
  > = {
    glass: [],
    apartment: [],
    chandigarh: [],
    commercial: [],
    industrial: [],
    colonial_hill: [],
  };
  const podiumMatrices: THREE.Matrix4[] = [];
  const mullionMatrices: THREE.Matrix4[] = [];
  const corniceMatrices: THREE.Matrix4[] = [];
  const balconyMatrices: THREE.Matrix4[] = [];
  const glowingPenthouseMatrices: THREE.Matrix4[] = [];
  const tankMatrices: THREE.Matrix4[] = [];
  const pitchedRoofMatrices: THREE.Matrix4[] = [];
  const industrialRoofMatrices: THREE.Matrix4[] = [];
  const recordedHeights: number[] = [];

  for (const cluster of clusters) {
    // Generate 3–4 non-uniform organic density pockets inside each cluster
    const pocketOffsets = [
      { ox: -0.26 * cluster.spreadX, oz: -0.24 * cluster.spreadZ },
      { ox: 0.24 * cluster.spreadX, oz: -0.05 * cluster.spreadZ },
      { ox: -0.08 * cluster.spreadX, oz: 0.28 * cluster.spreadZ },
    ];

    for (let i = 0; i < cluster.count; i++) {
      const usePocket = i % 3 !== 0;
      const pocket = pocketOffsets[i % pocketOffsets.length];
      const bx = usePocket
        ? cluster.cx + pocket.ox + (bRand() - 0.5) * cluster.spreadX * 0.44
        : cluster.cx + (bRand() - 0.5) * cluster.spreadX;
      const offsetSign = bx >= cluster.cx ? 1 : -1;
      let safeBx =
        Math.abs(bx - cluster.cx) < 34 ? cluster.cx + offsetSign * (38 + bRand() * 14) : bx;
      const bz = usePocket
        ? cluster.cz + pocket.oz + (bRand() - 0.5) * cluster.spreadZ * 0.42
        : cluster.cz + (bRand() - 0.5) * cluster.spreadZ;
      if (bz > -150 && Math.abs(safeBx) < 96) {
        safeBx = safeBx >= 0 ? Math.max(safeBx, 100) : Math.min(safeBx, -100);
      }

      const style = cluster.styles[Math.floor(bRand() * cluster.styles.length)];
      const isIndustrial = style === 'industrial';
      const isColonialHill = style === 'colonial_hill';

      const bw = isIndustrial ? 22 + bRand() * 24 : isColonialHill ? 10 + bRand() * 9 : 13 + bRand() * 19;
      const bd = isIndustrial ? 18 + bRand() * 20 : isColonialHill ? 9 + bRand() * 8 : 13 + bRand() * 19;
      const bh = computeNonMonotonicBuildingHeight(
        safeBx,
        bz,
        cluster.cx,
        cluster.cz,
        cluster.minH,
        cluster.maxH,
        bRand()
      );

      if (isNearAnyRoad(safeBx, bz, Math.max(bw, bd) * 0.68 + 11)) continue;
      recordedHeights.push(bh);

      const baseGroundY =
        cluster.groundFollowTerrain && sampleTerrainHeight
          ? sampleTerrainHeight(safeBx, bz) - 0.6
          : cluster.cy;

      const rotY =
        style === 'chandigarh'
          ? 0 // Le Corbusier crisp orthogonal sector grid
          : isIndustrial
            ? (bRand() > 0.5 ? 0 : Math.PI * 0.5) + (bRand() - 0.5) * 0.08
            : (bRand() - 0.5) * 0.34;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const hex =
        cluster.tintPalette[Math.floor(bRand() * cluster.tintPalette.length)];

      // 1) Grounded Retail / Stone Plinth / Colonnade Podium Base
      const podiumH =
        style === 'chandigarh'
          ? Math.min(4.2, bh * 0.3)
          : isColonialHill
            ? Math.min(2.6, bh * 0.28)
            : isIndustrial
              ? 1.4
              : Math.min(8.2, Math.max(3.6, bh * 0.22));
      dummy.position.set(safeBx, baseGroundY + podiumH * 0.5, bz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(bw * 1.14, podiumH, bd * 1.14);
      dummy.updateMatrix();
      podiumMatrices.push(dummy.matrix.clone());

      // 2) Main Shaft (with stepped setback split for tall towers)
      const hasUpperSetback = !isIndustrial && !isColonialHill && bh > 26;
      const mainH = hasUpperSetback ? bh * 0.68 : bh;
      dummy.position.set(safeBx, baseGroundY + mainH * 0.5, bz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(bw, mainH, bd);
      dummy.updateMatrix();
      bldgBuckets[style].push({ matrix: dummy.matrix.clone(), color: hex });

      // 3) Asymmetrical Upper Setbacks, Colonial Pitched Roofs & Sawtooth Industrial Bays
      if (isColonialHill) {
        // Asymmetrical steep terracotta-slate hill roof + dormer wing + projecting timber veranda balcony
        const roofH = 2.8 + bRand() * 1.8;
        dummy.position.set(safeBx, baseGroundY + mainH + roofH * 0.48, bz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 1.12, roofH, bd * 1.12);
        dummy.updateMatrix();
        pitchedRoofMatrices.push(dummy.matrix.clone());

        // Secondary offset gable wing
        const wingW = bw * 0.52;
        const wingD = bd * 0.54;
        const wingH = mainH * 0.72;
        const wx = safeBx + (bw * 0.34) * cosR;
        const wz = bz + (bw * 0.34) * sinR;
        dummy.position.set(wx, baseGroundY + wingH * 0.5, wz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(wingW, wingH, wingD);
        dummy.updateMatrix();
        bldgBuckets[style].push({ matrix: dummy.matrix.clone(), color: hex });

        dummy.position.set(wx, baseGroundY + wingH + roofH * 0.36, wz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(wingW * 1.14, roofH * 0.75, wingD * 1.14);
        dummy.updateMatrix();
        pitchedRoofMatrices.push(dummy.matrix.clone());

        // Projecting front veranda / balcony deck + warm window glow strip
        const vx = safeBx - (bd * 0.52) * sinR;
        const vz = bz + (bd * 0.52) * cosR;
        dummy.position.set(vx, baseGroundY + mainH * 0.45, vz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.88, 0.32, 2.2);
        dummy.updateMatrix();
        balconyMatrices.push(dummy.matrix.clone());

        dummy.position.set(vx, baseGroundY + mainH * 0.58, vz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.62, 1.1, 0.4);
        dummy.updateMatrix();
        glowingPenthouseMatrices.push(dummy.matrix.clone());
      } else if (isIndustrial) {
        // Multi-bay sawtooth / clerestory factory roofline + illuminated loading bay strip
        const bays = 3;
        const bayW = bw / bays;
        for (let b = 0; b < bays; b++) {
          const lx = -bw * 0.5 + bayW * (b + 0.5);
          const rx = safeBx + lx * cosR;
          const rz = bz + lx * sinR;
          dummy.position.set(rx, baseGroundY + mainH + 1.1, rz);
          dummy.rotation.set(0, rotY, 0.22);
          dummy.scale.set(bayW * 0.94, 1.8, bd * 0.98);
          dummy.updateMatrix();
          industrialRoofMatrices.push(dummy.matrix.clone());
        }
        // Loading dock canopy & warm industrial amber bay glow
        const dockX = safeBx - (bd * 0.54) * sinR;
        const dockZ = bz + (bd * 0.54) * cosR;
        dummy.position.set(dockX, baseGroundY + 3.8, dockZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.74, 0.38, 2.6);
        dummy.updateMatrix();
        corniceMatrices.push(dummy.matrix.clone());

        dummy.position.set(dockX, baseGroundY + 2.1, dockZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.58, 1.6, 0.45);
        dummy.updateMatrix();
        glowingPenthouseMatrices.push(dummy.matrix.clone());
      } else if (hasUpperSetback) {
        const upperH = bh * 0.34;
        const shiftX = (bRand() - 0.5) * bw * 0.24;
        const shiftZ = (bRand() - 0.5) * bd * 0.24;
        const ux = safeBx + shiftX * cosR - shiftZ * sinR;
        const uz = bz + shiftX * sinR + shiftZ * cosR;
        dummy.position.set(ux, baseGroundY + mainH + upperH * 0.5 - 0.3, uz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.72, upperH, bd * 0.72);
        dummy.updateMatrix();
        bldgBuckets[style].push({ matrix: dummy.matrix.clone(), color: hex });

        // Asymmetrical mechanical penthouse / side terrace step
        const asymW = bw * 0.32;
        const asymH = 2.4 + bRand() * 2.2;
        dummy.position.set(
          ux + bw * 0.14 * cosR,
          baseGroundY + bh + asymH * 0.45,
          uz + bw * 0.14 * sinR
        );
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(asymW, asymH, bd * 0.38);
        dummy.updateMatrix();
        corniceMatrices.push(dummy.matrix.clone());

        // Glowing glass sky-lounge / architectural crown band
        const crownBandH = 1.65;
        dummy.position.set(ux, baseGroundY + bh + crownBandH * 0.45, uz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.64, crownBandH, bd * 0.64);
        dummy.updateMatrix();
        glowingPenthouseMatrices.push(dummy.matrix.clone());
      } else {
        const corniceH = 0.75;
        dummy.position.set(safeBx, baseGroundY + bh + corniceH * 0.4, bz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 1.07, corniceH, bd * 1.07);
        dummy.updateMatrix();
        corniceMatrices.push(dummy.matrix.clone());
      }

      // 4) Iconic NCR / Chandigarh Facade Articulation (balconies, storefronts, mullions, water tanks)
      if (style === 'glass' && bh > 20) {
        for (const [lx, lz] of [
          [-bw * 0.5, -bd * 0.5],
          [bw * 0.5, -bd * 0.5],
          [-bw * 0.5, bd * 0.5],
          [bw * 0.5, bd * 0.5],
          [-bw * 0.18, bd * 0.506],
          [bw * 0.18, bd * 0.506],
        ] as const) {
          const mx = safeBx + lx * cosR - lz * sinR;
          const mz = bz + lx * sinR + lz * cosR;
          dummy.position.set(mx, baseGroundY + mainH * 0.5, mz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(0.46, mainH + 0.4, 0.46);
          dummy.updateMatrix();
          mullionMatrices.push(dummy.matrix.clone());
        }
        if (bh > 38) {
          const spireH = 6.5 + bRand() * 9.5;
          dummy.position.set(safeBx, baseGroundY + bh + 1.6 + spireH * 0.5, bz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(0.36, spireH, 0.36);
          dummy.updateMatrix();
          mullionMatrices.push(dummy.matrix.clone());
        }
      } else if (style === 'chandigarh' || style === 'apartment') {
        // Projecting balconies on alternating floors + Chandigarh brise-soleil + rooftop water tanks
        const balconyTiers = style === 'apartment' && bh > 18 ? [0.34, 0.62] : [0.52];
        for (const tierFrac of balconyTiers) {
          const sideSign = bRand() > 0.5 ? 1 : -1;
          const balX = safeBx + (sideSign * (bw * 0.52)) * cosR;
          const balZ = bz + (sideSign * (bw * 0.52)) * sinR;
          dummy.position.set(balX, baseGroundY + bh * tierFrac, balZ);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(1.9, 0.42, bd * 0.62);
          dummy.updateMatrix();
          balconyMatrices.push(dummy.matrix.clone());
        }

        const midY = baseGroundY + bh * 0.52;
        dummy.position.set(safeBx, midY, bz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 1.05, 0.55, bd * 1.05);
        dummy.updateMatrix();
        corniceMatrices.push(dummy.matrix.clone());

        if (bRand() > 0.32) {
          dummy.position.set(safeBx + bw * 0.18, baseGroundY + bh + 1.4, bz - bd * 0.15);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1.8, 2.0, 1.8);
          dummy.updateMatrix();
          tankMatrices.push(dummy.matrix.clone());
        }
      } else if (style === 'commercial') {
        // Cantilevered mid-rise entrance marquee + illuminated street-level retail storefront glazing
        const frontX = safeBx - (bd * 0.54) * sinR;
        const frontZ = bz + (bd * 0.54) * cosR;
        dummy.position.set(frontX, baseGroundY + podiumH + 0.3, frontZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.68, 0.5, 2.8);
        dummy.updateMatrix();
        corniceMatrices.push(dummy.matrix.clone());

        dummy.position.set(frontX, baseGroundY + podiumH * 0.46, frontZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(bw * 0.72, Math.max(1.8, podiumH * 0.62), 0.55);
        dummy.updateMatrix();
        glowingPenthouseMatrices.push(dummy.matrix.clone());
      }
    }
  }

  const matByStyle: Record<CityBldgStyle, THREE.MeshStandardMaterial> = {
    glass: mats.buildingGlassMat,
    apartment: mats.buildingApartmentMat,
    chandigarh: mats.buildingChandigarhMat,
    commercial: mats.buildingCommercialMat,
    industrial: mats.concreteViaduct,
    colonial_hill: mats.whiteFacade,
  };

  for (const style of Object.keys(bldgBuckets) as CityBldgStyle[]) {
    const items = bldgBuckets[style];
    if (items.length === 0) continue;
    const inst = new THREE.InstancedMesh(boxUnitGeo, matByStyle[style], items.length);
    items.forEach((item, idx) => {
      inst.setMatrixAt(idx, item.matrix);
      tmpColor.setHex(item.color);
      inst.setColorAt(idx, tmpColor);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
  }

  const addBatch = (
    matrices: THREE.Matrix4[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material
  ) => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
  };

  addBatch(podiumMatrices, canopyTrimGeo, mats.concreteViaduct);
  addBatch(corniceMatrices, canopyTrimGeo, mats.concreteViaduct);
  addBatch(balconyMatrices, canopyTrimGeo, mats.warmTimber);
  addBatch(mullionMatrices, canopyTrimGeo, mats.brushedSteel);
  addBatch(glowingPenthouseMatrices, canopyTrimGeo, mats.dhabaGlow);
  addBatch(tankMatrices, tankGeo, mats.concreteViaduct);
  addBatch(pitchedRoofMatrices, pitchedRoofGeo, mats.terracottaRoof);
  addBatch(industrialRoofMatrices, canopyTrimGeo, mats.brushedSteel);

  return {
    totalBuildings: recordedHeights.length,
    heights: recordedHeights,
    nonMonotonicDirectionChanges: countHeightDirectionChanges(recordedHeights),
  };
}

