import * as THREE from 'three';
import { computeRoadBankAngleRad } from '../sim/vehiclePhysics';
import type { RoadSegmentRuntime, RouteNetwork } from './routeGraph';

export interface SpatialVisibilityChunk {
  id: string;
  object: THREE.Object3D;
  centerX: number;
  centerZ: number;
  radius: number;
}

/**
 * Spatial chunk visibility manager that toggles off-range road & roadside corridor chunks
 * outside the active fog/camera horizon without per-frame allocations.
 */
export class ChunkVisibilityManager {
  private readonly chunks: SpatialVisibilityChunk[] = [];

  get count(): number {
    return this.chunks.length;
  }

  registerChunk(
    id: string,
    object: THREE.Object3D,
    centerX: number,
    centerZ: number,
    radius: number
  ): void {
    this.chunks.push({ id, object, centerX, centerZ, radius });
  }

  registerSegmentGroup(
    seg: RoadSegmentRuntime,
    object: THREE.Object3D,
    extraPaddingM = 180
  ): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < seg.samples.length; i++) {
      const p = seg.samples[i].position;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const radius =
      Math.hypot(maxX - centerX, maxZ - centerZ) + seg.width + extraPaddingM;

    this.registerChunk(seg.id, object, centerX, centerZ, radius);
  }

  update(playerPos: THREE.Vector3, viewRangeM: number): void {
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const dx = chunk.centerX - playerPos.x;
      const dz = chunk.centerZ - playerPos.z;
      const limit = viewRangeM + chunk.radius;
      const visible = dx * dx + dz * dz <= limit * limit;
      if (chunk.object.visible !== visible) {
        chunk.object.visible = visible;
      }
    }
  }

  clear(): void {
    this.chunks.length = 0;
  }
}

export function buildRoadRibbonGeometry(
  network: RouteNetwork,
  seg: RoadSegmentRuntime,
  width: number,
  yOffset: number
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const surf = network.getRoadSurfaceOffsetY(seg.id, sample.s);
    const py = sample.position.y + surf.dy + yOffset;
    const halfW = width * 0.5;
    const tilt = computeRoadBankAngleRad(seg, sample.s);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const rxVec = sample.right.x * cosT;
    const ryVec = sinT;
    const rzVec = sample.right.z * cosT;

    const lx = sample.position.x - rxVec * halfW;
    const ly = py - ryVec * halfW;
    const lz = sample.position.z - rzVec * halfW;
    const rx = sample.position.x + rxVec * halfW;
    const ry = py + ryVec * halfW;
    const rz = sample.position.z + rzVec * halfW;

    const vIdx = i * 6;
    positions[vIdx] = lx;
    positions[vIdx + 1] = ly;
    positions[vIdx + 2] = lz;
    positions[vIdx + 3] = rx;
    positions[vIdx + 4] = ry;
    positions[vIdx + 5] = rz;

    const uvIdx = i * 4;
    const vCoord = sample.s / 20;
    uvs[uvIdx] = 0;
    uvs[uvIdx + 1] = vCoord;
    uvs[uvIdx + 2] = 1;
    uvs[uvIdx + 3] = vCoord;

    if (i < count - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a lateral-offset road verge ribbon (e.g. Chandigarh terracotta footpaths & cycle tracks).
 */
export function buildLateralRibbonGeometry(
  network: RouteNetwork,
  seg: RoadSegmentRuntime,
  lateralOffset: number,
  width: number,
  yOffset: number
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const surf = network.getRoadSurfaceOffsetY(seg.id, sample.s);
    const py = sample.position.y + surf.dy + yOffset;
    const halfW = width * 0.5;
    const cx = sample.position.x + sample.right.x * lateralOffset;
    const cz = sample.position.z + sample.right.z * lateralOffset;

    const vIdx = i * 6;
    positions[vIdx] = cx - sample.right.x * halfW;
    positions[vIdx + 1] = py;
    positions[vIdx + 2] = cz - sample.right.z * halfW;
    positions[vIdx + 3] = cx + sample.right.x * halfW;
    positions[vIdx + 4] = py;
    positions[vIdx + 5] = cz + sample.right.z * halfW;

    const uvIdx = i * 4;
    const vCoord = sample.s / 5.5;
    uvs[uvIdx] = 0;
    uvs[uvIdx + 1] = vCoord;
    uvs[uvIdx + 2] = 1;
    uvs[uvIdx + 3] = vCoord;

    if (i < count - 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a continuous 3D crash barrier / guardrail / striped NJ barrier ribbon with length-tiled UVs.
 */
export function buildBarrierStripGeometry(
  seg: RoadSegmentRuntime,
  lateralOffset: number,
  halfWidth: number,
  height: number,
  baseYOffset = 0.03,
  tileMeters = 4.6
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const tilt = computeRoadBankAngleRad(seg, sample.s);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const cx = sample.position.x + sample.right.x * cosT * lateralOffset;
    const cz = sample.position.z + sample.right.z * cosT * lateralOffset;
    const y0 = sample.position.y + sinT * lateralOffset + baseYOffset;
    const y1 = y0 + height;

    const idx = i * 12;
    positions[idx] = cx - sample.right.x * halfWidth;
    positions[idx + 1] = y0;
    positions[idx + 2] = cz - sample.right.z * halfWidth;

    positions[idx + 3] = cx - sample.right.x * halfWidth;
    positions[idx + 4] = y1;
    positions[idx + 5] = cz - sample.right.z * halfWidth;

    positions[idx + 6] = cx + sample.right.x * halfWidth;
    positions[idx + 7] = y1;
    positions[idx + 8] = cz + sample.right.z * halfWidth;

    positions[idx + 9] = cx + sample.right.x * halfWidth;
    positions[idx + 10] = y0;
    positions[idx + 11] = cz + sample.right.z * halfWidth;

    const uCoord = sample.s / tileMeters;
    const uvIdx = i * 8;
    uvs[uvIdx] = uCoord;
    uvs[uvIdx + 1] = 0;
    uvs[uvIdx + 2] = uCoord;
    uvs[uvIdx + 3] = 1;
    uvs[uvIdx + 4] = uCoord;
    uvs[uvIdx + 5] = 1;
    uvs[uvIdx + 6] = uCoord;
    uvs[uvIdx + 7] = 0;

    if (i < count - 1) {
      const a = i * 4;
      const na = (i + 1) * 4;
      indices.push(a, a + 1, na, a + 1, na + 1, na);
      indices.push(a + 1, a + 2, na + 1, a + 2, na + 2, na + 1);
      indices.push(a + 2, a + 3, na + 2, a + 3, na + 3, na + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildRoadEmbankmentGeometry(
  seg: RoadSegmentRuntime,
  topWidth: number,
  depthDown: number,
  tileMeters = 10
): THREE.BufferGeometry {
  const count = seg.samples.length;
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const sample = seg.samples[i];
    const halfTop = topWidth * 0.5;
    const halfBot = halfTop + depthDown * 0.28;
    const yTop = sample.position.y - 0.1;
    const yBot = sample.position.y - depthDown;

    const idx = i * 12;
    positions[idx] = sample.position.x - sample.right.x * halfTop;
    positions[idx + 1] = yTop;
    positions[idx + 2] = sample.position.z - sample.right.z * halfTop;

    positions[idx + 3] = sample.position.x - sample.right.x * halfBot;
    positions[idx + 4] = yBot;
    positions[idx + 5] = sample.position.z - sample.right.z * halfBot;

    positions[idx + 6] = sample.position.x + sample.right.x * halfTop;
    positions[idx + 7] = yTop;
    positions[idx + 8] = sample.position.z + sample.right.z * halfTop;

    positions[idx + 9] = sample.position.x + sample.right.x * halfBot;
    positions[idx + 10] = yBot;
    positions[idx + 11] = sample.position.z + sample.right.z * halfBot;

    const uCoord = sample.s / tileMeters;
    const uvIdx = i * 8;
    uvs[uvIdx] = uCoord;
    uvs[uvIdx + 1] = 1;
    uvs[uvIdx + 2] = uCoord;
    uvs[uvIdx + 3] = 0;
    uvs[uvIdx + 4] = uCoord;
    uvs[uvIdx + 5] = 1;
    uvs[uvIdx + 6] = uCoord;
    uvs[uvIdx + 7] = 0;

    if (i < count - 1) {
      const a = i * 4;
      const na = (i + 1) * 4;
      indices.push(a, a + 1, na, a + 1, na + 1, na);
      indices.push(a + 2, na + 2, a + 3, a + 3, na + 2, na + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
