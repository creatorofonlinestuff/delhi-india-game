import * as THREE from 'three';
import type { RouteNetwork } from '../world/routeGraph';
import type { TrafficVehicleKind } from '../world/models';
import type { TrafficVehicleState } from './vehiclePhysics';

export const PLAYER_SUV_BOUNDS = {
  lengthM: 4.55,
  widthM: 1.84,
  heightM: 1.62,
} as const;

export const MIN_OVERPASS_CLEARANCE_M = Number((PLAYER_SUV_BOUNDS.heightM + 0.6).toFixed(2)); // 2.22 m minimum; highway flyovers >= 5.5 m

export type StaticColliderKind =
  | 'barrier'
  | 'pier'
  | 'toll_island'
  | 'building'
  | 'tree'
  | 'retaining_wall';

export interface StaticBoxCollider {
  id: string;
  kind: StaticColliderKind;
  segmentId?: string;
  x: number;
  z: number;
  minY: number;
  maxY: number;
  halfW: number;
  halfL: number;
  radius?: number;
  /** Optional unit local X/Z axes in XZ plane for oriented bounding boxes (e.g. rotated compounds/curves) */
  axisXx?: number;
  axisXz?: number;
  axisZx?: number;
  axisZz?: number;
}

export interface FlyoverClearanceViolation {
  segmentId: string;
  crossingLabel: string;
  clearanceY: number;
  requiredMinM: number;
}

export interface CollisionResolutionInput {
  segmentId: string;
  s: number;
  laneOffset: number;
  tripDirection: 1 | -1;
  speedKmh: number;
  worldPosition: THREE.Vector3;
  worldLength: number;
  roadWidth: number;
  hasMedian: boolean;
  rightVec: THREE.Vector3;
  tangentVec: THREE.Vector3;
  staticColliders: ReadonlyArray<StaticBoxCollider>;
  traffic: ReadonlyArray<TrafficVehicleState>;
}

export interface CollisionResolutionResult {
  collided: boolean;
  impactIntensity: number; // 0..1
  colliderKind: StaticColliderKind | 'traffic' | 'median' | 'guardrail' | null;
  correctedLaneOffset: number;
  correctedS: number;
  speedAfterKmh: number;
}

export const TRAFFIC_DIMENSIONS: Record<TrafficVehicleKind, { halfW: number; halfL: number }> = {
  truck: { halfW: 1.25, halfL: 3.9 },
  suv: { halfW: 0.94, halfL: 2.3 },
  sedan: { halfW: 0.9, halfL: 2.2 },
  hatch: { halfW: 0.85, halfL: 1.85 },
  tata_ace: { halfW: 0.84, halfL: 1.9 },
  auto: { halfW: 0.72, halfL: 1.35 },
  motorcycle: { halfW: 0.42, halfL: 1.05 },
};

/**
 * Validates that every flyover crossing on every corridor segment provides vertical clearance
 * safely exceeding the player SUV height + safety margin (and highway standard 5.5m).
 */
export function validateFlyoverClearances(
  network: RouteNetwork
): FlyoverClearanceViolation[] {
  const violations: FlyoverClearanceViolation[] = [];
  for (const seg of network.segmentList) {
    if (!seg.flyoverCrossings) continue;
    for (const crossing of seg.flyoverCrossings) {
      const clearance = crossing.clearanceY ?? 9.5;
      const requiredMinM = Math.max(MIN_OVERPASS_CLEARANCE_M, 5.5);
      if (clearance < requiredMinM) {
        violations.push({
          segmentId: seg.id,
          crossingLabel: crossing.label,
          clearanceY: clearance,
          requiredMinM,
        });
      }
    }
  }
  return violations;
}

/**
 * Builds deterministic static colliders for bridge piers, toll booth islands,
 * mountain cliff retaining walls, tunnel sidewalls, and the gated Tata Myst society compound.
 */
export function buildStaticCollidersFromNetwork(
  network: RouteNetwork
): StaticBoxCollider[] {
  const colliders: StaticBoxCollider[] = [];

  for (const seg of network.segmentList) {
    // 1. Flyover concrete bridge piers placed just outside the paved shoulders
    if (seg.flyoverCrossings) {
      seg.flyoverCrossings.forEach((crossing, idx) => {
        const s = crossing.t * seg.worldLength;
        const sample = network.sampleAtS(seg.id, s);
        const halfRoad = seg.width * 0.5;
        const pierOffset = halfRoad + 2.4;
        const clearance = crossing.clearanceY ?? 10.5;

        for (const side of [-1, 1] as const) {
          const px = sample.position.x + sample.right.x * side * pierOffset;
          const pz = sample.position.z + sample.right.z * side * pierOffset;
          colliders.push({
            id: `pier:${seg.id}:${idx}:${side}`,
            kind: 'pier',
            segmentId: seg.id,
            x: px,
            z: pz,
            minY: sample.position.y - 1,
            maxY: sample.position.y + clearance,
            halfW: 1.15,
            halfL: 1.15,
            radius: 1.3,
          });
        }
      });
    }

    // 2. FASTag Toll Plaza concrete islands between active lanes (leaving open drivable lane bays)
    for (const feat of seg.features) {
      if (feat.kind !== 'toll') continue;
      const s = feat.t * seg.worldLength;
      const sample = network.sampleAtS(seg.id, s);
      // Islands sit on center median and outer dividers, leaving clear driving lanes at +/-3.2m and +/-7.0m
      const islandOffsets = seg.width >= 22 ? [-9.6, -5.2, 0, 5.2, 9.6] : [-4.8, 0, 4.8];
      for (let k = 0; k < islandOffsets.length; k++) {
        const off = islandOffsets[k];
        colliders.push({
          id: `toll_island:${seg.id}:${feat.id}:${k}`,
          kind: 'toll_island',
          segmentId: seg.id,
          x: sample.position.x + sample.right.x * off,
          z: sample.position.z + sample.right.z * off,
          minY: sample.position.y - 0.5,
          maxY: sample.position.y + 4.8,
          halfW: 0.68,
          halfL: 4.4,
          radius: 1.45,
        });
      }
    }

    // 3. Himalayan mountain cut-bank retaining walls & cliffside parapet colliders
    const isHillSegment =
      seg.roadClass === 'hill_nahan' ||
      seg.roadClass === 'hill_myst' ||
      seg.id === 'himalayan_expy_dharampur' ||
      seg.id === 'pinjore_nh5';
    if (isHillSegment) {
      const wallOffset = seg.width * 0.5 + 1.05;
      for (let s = 22; s < seg.worldLength - 22; s += 18) {
        const sample = network.sampleAtS(seg.id, s);
        const rx = sample.right.x;
        const rz = sample.right.z;
        const tx = sample.tangent.x;
        const tz = sample.tangent.z;
        const rLen = Math.hypot(rx, rz) || 1;
        const tLen = Math.hypot(tx, tz) || 1;
        for (const side of [-1, 1] as const) {
          colliders.push({
            id: `hill_wall:${seg.id}:${Math.round(s)}:${side}`,
            kind: 'retaining_wall',
            segmentId: seg.id,
            x: sample.position.x + rx * side * wallOffset,
            z: sample.position.z + rz * side * wallOffset,
            minY: sample.position.y - 3.5,
            maxY: sample.position.y + 8.0,
            halfW: 0.72,
            halfL: 9.2,
            radius: 9.5,
            axisXx: rx / rLen,
            axisXz: rz / rLen,
            axisZx: tx / tLen,
            axisZz: tz / tLen,
          });
        }
      }
    }

    // 4. Reinforced concrete tunnel sidewalls
    if (seg.tunnels && seg.tunnels.length > 0) {
      for (const tunnel of seg.tunnels) {
        const sStart = tunnel.tStart * seg.worldLength;
        const sEnd = tunnel.tEnd * seg.worldLength;
        const wallOffset = seg.width * 0.5 + 0.92;
        for (let s = sStart + 8; s <= sEnd - 8; s += 16) {
          const sample = network.sampleAtS(seg.id, s);
          const rx = sample.right.x;
          const rz = sample.right.z;
          const tx = sample.tangent.x;
          const tz = sample.tangent.z;
          const rLen = Math.hypot(rx, rz) || 1;
          const tLen = Math.hypot(tx, tz) || 1;
          for (const side of [-1, 1] as const) {
            colliders.push({
              id: `tunnel_wall:${seg.id}:${tunnel.id}:${Math.round(s)}:${side}`,
              kind: 'barrier',
              segmentId: seg.id,
              x: sample.position.x + rx * side * wallOffset,
              z: sample.position.z + rz * side * wallOffset,
              minY: sample.position.y - 1.0,
              maxY: sample.position.y + 6.5,
              halfW: 0.7,
              halfL: 8.2,
              radius: 8.6,
              axisXx: rx / rLen,
              axisXz: rz / rLen,
              axisZx: tx / tLen,
              axisZz: tz / tLen,
            });
          }
        }
      }
    }

    // 5. Tata Myst Gated Residential Society Compound Boundary Walls, Gatehouse & Villas
    if (seg.id === 'joharji_tata_myst' && seg.samples.length > 0) {
      const endSample = seg.samples[seg.samples.length - 1];
      const basePos = endSample.position;
      const fwdLen = Math.hypot(endSample.tangent.x, endSample.tangent.z) || 1;
      const fwdX = endSample.tangent.x / fwdLen;
      const fwdZ = endSample.tangent.z / fwdLen;
      // Right vector matching `myst.lookAt(pos - tangent)` local +X
      const rightX = -fwdZ;
      const rightZ = fwdX;

      const addCompoundBox = (
        id: string,
        kind: StaticColliderKind,
        lx: number,
        lz: number,
        halfW: number,
        halfL: number,
        heightM = 8.5,
        baseOffsetY = -1.5
      ) => {
        // Local -Z aligns with fwd (arrival direction), local +X aligns with right
        const wx = basePos.x + rightX * lx + fwdX * (-lz);
        const wz = basePos.z + rightZ * lx + fwdZ * (-lz);
        colliders.push({
          id: `tata_myst:${id}`,
          kind,
          segmentId: 'global',
          x: wx,
          z: wz,
          minY: basePos.y + baseOffsetY,
          maxY: basePos.y + heightM,
          halfW,
          halfL,
          radius: Math.hypot(halfW, halfL) + 0.5,
          axisXx: rightX,
          axisXz: rightZ,
          axisZx: fwdX,
          axisZz: fwdZ,
        });
      };

      // Perimeter dry-stone + wrought-iron boundary walls (front leaves 12m gate drive aisle open at [-6..+6])
      addCompoundBox('gate_pier_left', 'pier', -7.5, -18.5, 1.35, 1.35, 7.0);
      addCompoundBox('gate_pier_right', 'pier', 7.5, -18.5, 1.35, 1.35, 7.0);
      addCompoundBox('guardhouse', 'building', -5.4, -15.2, 1.15, 1.65, 5.5);
      addCompoundBox('wall_front_left', 'retaining_wall', -27.5, -18.5, 18.8, 0.85, 5.5);
      addCompoundBox('wall_front_right', 'retaining_wall', 27.5, -18.5, 18.8, 0.85, 5.5);
      addCompoundBox('wall_west', 'retaining_wall', -46.5, -48.5, 0.85, 30.2, 6.0);
      addCompoundBox('wall_east', 'retaining_wall', 46.5, -48.5, 0.85, 30.2, 6.0);
      addCompoundBox('wall_north', 'retaining_wall', 0, -78.5, 47.0, 0.85, 6.0);

      // Cantilevered hillside villa structural plinth colliders inside the gated society
      const villaCoords: Array<[string, number, number, number, number]> = [
        ['villa_1', -23, -34, 6.4, 5.2],
        ['villa_2', -11, -44, 6.8, 5.5],
        ['villa_3', 15, -42, 6.4, 5.2],
        ['villa_4', 27, -30, 5.9, 4.8],
        ['villa_5', -28, -54, 6.2, 5.0],
        ['villa_6', 2, -58, 7.4, 5.8],
        ['villa_7', 24, -54, 6.3, 5.1],
      ];
      for (const [vid, vx, vz, vw, vl] of villaCoords) {
        addCompoundBox(vid, 'building', vx, vz, vw, vl, 12.0, -3.0);
      }
    }
  }

  return colliders;
}

/**
 * Resolves player SUV collision against road edge guardrails, divided medians, static bridge piers/toll islands,
 * mountain cliff retaining walls, Tata Myst gated compound walls, and moving AI traffic vehicles.
 */
export function resolvePlayerCollisions(
  input: CollisionResolutionInput
): CollisionResolutionResult {
  let correctedLaneOffset = input.laneOffset;
  let correctedS = input.s;
  let speedAfterKmh = input.speedKmh;
  let collided = false;
  let impactIntensity = 0;
  let colliderKind: CollisionResolutionResult['colliderKind'] = null;

  const playerHalfW = PLAYER_SUV_BOUNDS.widthM * 0.5;
  const playerHalfL = PLAYER_SUV_BOUNDS.lengthM * 0.5;
  const playerY = input.worldPosition.y;

  // 1. Outer road guardrail / retaining wall bounds (leave shoulder clearance inside concrete barrier)
  const outerGuardLimit = Math.max(2.6, input.roadWidth * 0.45 - playerHalfW * 0.55);
  if (Math.abs(correctedLaneOffset) > outerGuardLimit) {
    const absSpd = Math.abs(speedAfterKmh);
    correctedLaneOffset = Math.sign(correctedLaneOffset) * outerGuardLimit;
    if (absSpd > 8) {
      collided = true;
      impactIntensity = Math.max(impactIntensity, Math.min(1, absSpd / 110));
      colliderKind = 'guardrail';
      speedAfterKmh *= 0.86;
    }
  }

  // 2. Divided expressway concrete central median check (prevents crossing Jersey barrier at full speed)
  if (input.hasMedian && input.roadWidth >= 18) {
    const medianMinClearance = 1.15;
    if (Math.abs(correctedLaneOffset) < medianMinClearance) {
      // Push gently back toward whichever side the vehicle approached from (default LHT negative laneOffset)
      const sideSign = correctedLaneOffset === 0 ? -1 : Math.sign(correctedLaneOffset);
      correctedLaneOffset = sideSign * medianMinClearance;
      if (Math.abs(speedAfterKmh) > 10) {
        collided = true;
        impactIntensity = Math.max(impactIntensity, Math.min(0.85, Math.abs(speedAfterKmh) / 100));
        colliderKind = 'median';
        speedAfterKmh *= 0.82;
      }
    }
  }

  // 3. Static world obstacles (piers, toll islands, retaining walls, buildings, Tata Myst compound)
  const px = input.worldPosition.x;
  const pz = input.worldPosition.z;
  for (const box of input.staticColliders) {
    if (box.segmentId && box.segmentId !== 'global' && box.segmentId !== input.segmentId) continue;
    if (playerY > box.maxY || playerY + PLAYER_SUV_BOUNDS.heightM < box.minY) continue;

    const dx = px - box.x;
    const dz = pz - box.z;
    const maxR = (box.radius ?? Math.hypot(box.halfW, box.halfL)) + playerHalfL;
    if (dx * dx + dz * dz > maxR * maxR) continue;

    const axX = box.axisXx ?? input.rightVec.x;
    const axZ = box.axisXz ?? input.rightVec.z;
    const azX = box.axisZx ?? input.tangentVec.x;
    const azZ = box.axisZz ?? input.tangentVec.z;

    const relAlongRight = dx * axX + dz * axZ;
    const relAlongForward = dx * azX + dz * azZ;
    const overlapX = box.halfW + playerHalfW - Math.abs(relAlongRight);
    const overlapZ = box.halfL + playerHalfL - Math.abs(relAlongForward);

    if (overlapX > 0 && overlapZ > 0) {
      collided = true;
      colliderKind = box.kind;
      const absSpd = Math.abs(speedAfterKmh);
      impactIntensity = Math.max(impactIntensity, Math.min(1, Math.max(0.2, absSpd / 85)));

      if (box.axisXx !== undefined) {
        // World-oriented pushback projected into current road frame
        let pushWx = 0;
        let pushWz = 0;
        if (overlapX < overlapZ) {
          const signX = relAlongRight >= 0 ? 1 : -1;
          pushWx = axX * signX * (overlapX + 0.08);
          pushWz = axZ * signX * (overlapX + 0.08);
          speedAfterKmh *= 0.58;
        } else {
          const signZ = relAlongForward >= 0 ? 1 : -1;
          pushWx = azX * signZ * (overlapZ + 0.14);
          pushWz = azZ * signZ * (overlapZ + 0.14);
          speedAfterKmh *= 0.22;
        }
        const dLane = (pushWx * input.rightVec.x + pushWz * input.rightVec.z) * input.tripDirection;
        const dS = pushWx * input.tangentVec.x + pushWz * input.tangentVec.z;
        correctedLaneOffset += dLane;
        correctedS = THREE.MathUtils.clamp(correctedS + dS, 1, input.worldLength - 1);
      } else if (overlapX < overlapZ) {
        const pushSign = relAlongRight >= 0 ? 1 : -1;
        correctedLaneOffset += pushSign * (overlapX + 0.08) * input.tripDirection;
        speedAfterKmh *= 0.62;
      } else {
        const pushS = relAlongForward >= 0 ? 1 : -1;
        correctedS = THREE.MathUtils.clamp(
          correctedS + pushS * (overlapZ + 0.12),
          1,
          input.worldLength - 1
        );
        speedAfterKmh *= 0.25;
      }
    }
  }

  // 4. Dynamic AI traffic bounding-box collision resolution
  for (const car of input.traffic) {
    if (car.segmentId !== input.segmentId) continue;
    const ds = (correctedS - car.s) * input.tripDirection;
    if (Math.abs(ds) > 7.5) continue;

    // Convert AI world laneOffset to player's driver-relative lateral coordinate
    const aiDriverLaneOffset = car.laneOffset * input.tripDirection;
    const dLat = correctedLaneOffset - aiDriverLaneOffset;
    const dims = TRAFFIC_DIMENSIONS[car.kind] ?? TRAFFIC_DIMENSIONS.sedan;

    const minLatDist = dims.halfW + playerHalfW;
    const minLonDist = dims.halfL + playerHalfL;
    const overlapLat = minLatDist - Math.abs(dLat);
    const overlapLon = minLonDist - Math.abs(ds);

    if (overlapLat > 0 && overlapLon > 0) {
      collided = true;
      colliderKind = 'traffic';
      const relSpeed = Math.abs(speedAfterKmh - car.targetSpeedKmh * (car.direction === input.tripDirection ? 1 : -1));
      impactIntensity = Math.max(impactIntensity, Math.min(1, Math.max(0.25, relSpeed / 95)));

      if (overlapLat < overlapLon) {
        const pushLat = dLat >= 0 ? 1 : -1;
        correctedLaneOffset += pushLat * (overlapLat + 0.1);
        speedAfterKmh *= 0.72;
      } else {
        const pushLon = ds >= 0 ? 1 : -1;
        correctedS = THREE.MathUtils.clamp(
          correctedS + pushLon * input.tripDirection * (overlapLon + 0.15),
          1,
          input.worldLength - 1
        );
        if (car.direction === input.tripDirection && ds < 0) {
          speedAfterKmh = Math.min(speedAfterKmh, car.targetSpeedKmh * 0.7);
        } else {
          speedAfterKmh *= 0.22;
        }
      }
    }
  }

  return {
    collided,
    impactIntensity: Number(impactIntensity.toFixed(2)),
    colliderKind,
    correctedLaneOffset: THREE.MathUtils.clamp(
      correctedLaneOffset,
      -input.roadWidth * 0.45,
      input.roadWidth * 0.45
    ),
    correctedS,
    speedAfterKmh,
  };
}
