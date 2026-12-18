import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildNonMonotonicCityBuildings,
  computeNonMonotonicBuildingHeight,
  countHeightDirectionChanges,
} from './cityBuildings';
import type { MaterialLibrary } from './materials';

test('city skyline height generation is strictly non-monotonic across urban cluster', () => {
  const heights: number[] = [];
  for (let i = 0; i < 18; i++) {
    const wx = -260 + i * 32;
    const wz = -180 + ((i * 53) % 140);
    const randVal = ((i * 37) % 100) / 100;
    heights.push(
      computeNonMonotonicBuildingHeight(wx, wz, 0, -150, 14, 96, randVal)
    );
  }

  const flips = countHeightDirectionChanges(heights);
  assert.ok(flips >= 5, `Expected non-monotonic height variations, got ${flips} flips`);
  const minVal = Math.min(...heights);
  const maxVal = Math.max(...heights);
  assert.ok(maxVal - minVal > 28, 'Skyline should span low-rise podiums to tall towers');
});

test('buildNonMonotonicCityBuildings clusters industrial parks and terrain-following colonial_hill buildings', () => {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const mats = {
    buildingGlassMat: mat,
    buildingApartmentMat: mat,
    buildingChandigarhMat: mat,
    buildingCommercialMat: mat,
    concreteViaduct: mat,
    whiteFacade: mat,
    warmTimber: mat,
    brushedSteel: mat,
    dhabaGlow: mat,
    terracottaRoof: mat,
  } as unknown as MaterialLibrary;
  const geos: THREE.BufferGeometry[] = [];

  const stats = buildNonMonotonicCityBuildings({
    group,
    mats,
    clusters: [
      {
        cx: 500,
        cz: -1800,
        cy: 0,
        count: 14,
        spreadX: 280,
        spreadZ: 240,
        minH: 10,
        maxH: 22,
        styles: ['industrial', 'commercial'],
        tintPalette: [0x64748b, 0x94a3b8],
      },
      {
        cx: 320,
        cz: -19500,
        cy: 180,
        count: 14,
        spreadX: 240,
        spreadZ: 220,
        minH: 7,
        maxH: 15,
        styles: ['colonial_hill'],
        tintPalette: [0xf1e9d8, 0xe7d9c2],
        groundFollowTerrain: true,
      },
    ],
    isNearAnyRoad: () => false,
    geometriesToDispose: geos,
    sampleTerrainHeight: (x, z) => 160 + Math.sin(x * 0.02) * 8 + Math.cos(z * 0.02) * 6,
  });

  assert.equal(stats.totalBuildings, 28);
  assert.ok(stats.nonMonotonicDirectionChanges >= 4);
  assert.ok(group.children.length >= 6);

  mat.dispose();
  for (const g of geos) g.dispose();
});

