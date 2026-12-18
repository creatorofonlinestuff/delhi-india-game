import * as THREE from 'three';
import { MINIMAP_JUNCTION_CONFIG } from '../config';
import {
  CHANDIGARH_CROSS_AVENUES,
  RoadSegmentRuntime,
  RouteNetwork,
} from '../world/routeGraph';

export const UPCOMING_MINIMAP_SIZE = MINIMAP_JUNCTION_CONFIG.minimapSizePx;
export const UPCOMING_MINIMAP_WIDTH = MINIMAP_JUNCTION_CONFIG.minimapWidthPx;
export const UPCOMING_MINIMAP_HEIGHT = MINIMAP_JUNCTION_CONFIG.minimapHeightPx;

export interface MinimapZoomProfile {
  lookaheadMeters: number;
  googleZoom: number;
  zoomTag: string;
}

export interface UpcomingJunctionFeature {
  title: string;
  kindLabel: string;
  distanceM: number;
  hint: string;
  arrowGlyph: string;
  isCloverleaf: boolean;
}

export function computeMinimapZoomProfile(
  speedKmh: number,
  segmentId: string,
  hasJunctionOrRoundabout: boolean
): MinimapZoomProfile {
  const absSpeed = Math.abs(speedKmh);
  const isComplexZone =
    hasJunctionOrRoundabout ||
    segmentId.startsWith('chandigarh') ||
    segmentId.includes('cloverleaf') ||
    segmentId === 'uer_ii' ||
    segmentId === 'pinjore_nh5' ||
    segmentId === 'zirakpur_chd_border';

  if (isComplexZone || absSpeed < MINIMAP_JUNCTION_CONFIG.complexZoneSpeedThresholdKmh) {
    return {
      lookaheadMeters: MINIMAP_JUNCTION_CONFIG.lookaheadJunctionM,
      googleZoom: MINIMAP_JUNCTION_CONFIG.googleZoomJunction,
      zoomTag: 'JUNCTION ZOOM',
    };
  }
  if (absSpeed >= MINIMAP_JUNCTION_CONFIG.highwayCruiseSpeedThresholdKmh) {
    return {
      lookaheadMeters: MINIMAP_JUNCTION_CONFIG.lookaheadHighwayM,
      googleZoom: MINIMAP_JUNCTION_CONFIG.googleZoomHighway,
      zoomTag: 'HIGHWAY CRUISE',
    };
  }
  return {
    lookaheadMeters: MINIMAP_JUNCTION_CONFIG.lookaheadCorridorM,
    googleZoom: MINIMAP_JUNCTION_CONFIG.googleZoomCorridor,
    zoomTag: 'CORRIDOR NAV',
  };
}

export function detectComplexFeatureAhead(
  network: RouteNetwork,
  segmentId: string,
  s: number,
  tripDirection: 1 | -1,
  rangeMeters = MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM
): boolean {
  const seg = network.getSegment(segmentId);
  const remaining = tripDirection === 1 ? seg.worldLength - s : s;
  const options = tripDirection === 1 ? seg.nextOptions : seg.prevOptions;
  if (remaining <= rangeMeters && options.length > 1) {
    return true;
  }
  if (seg.roundabouts) {
    for (const rb of seg.roundabouts) {
      const rbS = rb.t * seg.worldLength;
      const ahead = (rbS - s) * tripDirection;
      if (ahead >= -35 && ahead <= rangeMeters) return true;
    }
  }
  if (seg.flyoverCrossings) {
    for (const fc of seg.flyoverCrossings) {
      const fcS = fc.t * seg.worldLength;
      const ahead = (fcS - s) * tripDirection;
      if (ahead >= -35 && ahead <= rangeMeters) return true;
    }
  }
  return false;
}

/**
 * Returns the nearest junction/interchange/roundabout within strictly `rangeMeters` (default 400 m),
 * or `null` when none lies within range.
 */
export function findUpcomingJunctionFeature(
  network: RouteNetwork,
  segmentId: string,
  s: number,
  tripDirection: 1 | -1,
  rangeMeters = MINIMAP_JUNCTION_CONFIG.junctionCardThresholdM
): UpcomingJunctionFeature | null {
  const seg = network.getSegment(segmentId);
  const remaining = tripDirection === 1 ? seg.worldLength - s : s;
  const options = tripDirection === 1 ? seg.nextOptions : seg.prevOptions;

  let best: UpcomingJunctionFeature | null = null;
  let bestDist = Infinity;

  if (seg.flyoverCrossings) {
    for (const fc of seg.flyoverCrossings) {
      const fcS = fc.t * seg.worldLength;
      const ahead = (fcS - s) * tripDirection;
      if (ahead >= 0 && ahead <= rangeMeters && ahead < bestDist) {
        bestDist = ahead;
        const style = fc.interchangeStyle;
        const isCloverleaf =
          style === 'cloverleaf' ||
          style === 'cd_cloverleaf' ||
          style === 'parclo' ||
          style === 'trumpet';
        const kindLabel =
          style === 'cd_cloverleaf'
            ? 'C-D Cloverleaf'
            : style === 'cloverleaf'
              ? 'Cloverleaf'
              : style === 'parclo'
                ? 'Parclo'
                : style === 'spui'
                  ? 'SPUI'
                  : style === 'diamond'
                    ? 'Diamond'
                    : style === 'trumpet'
                      ? 'Trumpet'
                      : style === 'directional_t'
                        ? 'Directional-T'
                        : style === 'roundabout_interchange'
                          ? 'Rotary'
                          : 'Interchange';
        best = {
          title: fc.label.replace(/\s*Overpass$/i, '').trim(),
          kindLabel,
          distanceM: Math.max(4, Math.round(ahead)),
          hint: isCloverleaf ? 'Cloverleaf ahead' : `${kindLabel} ahead`,
          arrowGlyph: '↑',
          isCloverleaf,
        };
      }
    }
  }

  if (seg.roundabouts) {
    for (const rb of seg.roundabouts) {
      const rbS = rb.t * seg.worldLength;
      const ahead = (rbS - s) * tripDirection;
      if (ahead >= 0 && ahead <= rangeMeters && ahead < bestDist) {
        bestDist = ahead;
        best = {
          title: rb.name,
          kindLabel: 'Chowk',
          distanceM: Math.max(4, Math.round(ahead)),
          hint: 'Roundabout ahead',
          arrowGlyph: '↻',
          isCloverleaf: false,
        };
      }
    }
  }

  const hasExplicitBranch =
    options.length > 1 ||
    (options.length === 1 &&
      (options[0].direction !== 'straight' ||
        options[0].targetSegmentId.includes('cloverleaf') ||
        seg.id.includes('cloverleaf')));

  if (hasExplicitBranch && remaining >= 0 && remaining <= rangeMeters && remaining < bestDist) {
    const chosen = options.find((o) => o.recommended) ?? options[0];
    if (chosen) {
      const arrowGlyph =
        chosen.direction === 'left' ? '↰' : chosen.direction === 'right' ? '↱' : '↑';
      const isClover =
        chosen.targetSegmentId.includes('cloverleaf') || seg.id.includes('cloverleaf');
      best = {
        title: chosen.label.replace(/^South:\s*/i, '').trim(),
        kindLabel: isClover ? 'Cloverleaf' : 'Junction',
        distanceM: Math.max(4, Math.round(remaining)),
        hint:
          chosen.direction === 'left'
            ? 'Keep left [A]'
            : chosen.direction === 'right'
              ? 'Keep right [D]'
              : 'Continue straight',
        arrowGlyph,
        isCloverleaf: isClover,
      };
    }
  }

  return best;
}

export interface SvgPolylinePath {
  d: string;
  kind: 'main' | 'branch' | 'cloverleaf' | 'crossbar';
}

export interface SvgCircleMarker {
  cx: number;
  cy: number;
  r: number;
  kind: 'roundabout' | 'cloverleaf_hub';
}

export interface UpcomingRoutePreview {
  badgeLabel: string;
  subLabel: string;
  paths: SvgPolylinePath[];
  markers: SvgCircleMarker[];
  hasCloverleaf: boolean;
  hasBranchFork: boolean;
  lookaheadMeters: number;
}

export interface UpcomingPreviewInput {
  segmentId: string;
  s: number;
  tripDirection: 1 | -1;
  worldPosition: { x: number; z: number };
  forwardXZ: { x: number; z: number };
  lookaheadMeters?: number;
  width?: number;
  height?: number;
}

function toSvgCoords(
  wx: number,
  wz: number,
  originX: number,
  originZ: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
  width: number,
  height: number,
  lookaheadMeters: number
): [number, number] {
  const dx = wx - originX;
  const dz = wz - originZ;
  const along = dx * fwdX + dz * fwdZ;
  const lateral = dx * rightX + dz * rightZ;

  // Player sits near bottom-center (width/2, height - 18)
  const scale = (height - 26) / Math.max(320, lookaheadMeters);
  const sx = width * 0.5 + lateral * scale;
  const sy = height - 18 - along * scale;
  return [Math.round(sx * 10) / 10, Math.round(sy * 10) / 10];
}

function pointsToSvgPath(pts: Array<[number, number]>): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${pts[i][0]} ${pts[i][1]}`;
  }
  return d;
}

function sampleSegmentSlice(
  seg: RoadSegmentRuntime,
  startS: number,
  dir: 1 | -1,
  maxDist: number,
  step = 22
): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = [];
  let cursor = Math.max(0, Math.min(seg.worldLength, startS));
  let traveled = 0;
  while (traveled <= maxDist) {
    const u = cursor / Math.max(1, seg.worldLength);
    const idx = Math.min(
      seg.samples.length - 1,
      Math.max(0, Math.round(u * (seg.samples.length - 1)))
    );
    const pos = seg.samples[idx].position;
    out.push({ x: pos.x, z: pos.z });
    if ((dir === 1 && cursor >= seg.worldLength) || (dir === -1 && cursor <= 0)) {
      break;
    }
    const nextCursor = dir === 1 ? Math.min(seg.worldLength, cursor + step) : Math.max(0, cursor - step);
    const advance = Math.abs(nextCursor - cursor);
    if (advance < 0.01) break;
    cursor = nextCursor;
    traveled += advance;
  }
  return out;
}

export function extractUpcomingRoutePreview(
  network: RouteNetwork,
  input: UpcomingPreviewInput
): UpcomingRoutePreview {
  const lookahead = input.lookaheadMeters ?? 760;
  const width = input.width ?? UPCOMING_MINIMAP_WIDTH;
  const height = input.height ?? UPCOMING_MINIMAP_HEIGHT;

  const fwdLen = Math.hypot(input.forwardXZ.x, input.forwardXZ.z) || 1;
  const fwdX = input.forwardXZ.x / fwdLen;
  const fwdZ = input.forwardXZ.z / fwdLen;
  // Right vector in XZ plane: (fwd × up) = (-fwdZ, fwdX)
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const project = (wx: number, wz: number) =>
    toSvgCoords(
      wx,
      wz,
      input.worldPosition.x,
      input.worldPosition.z,
      fwdX,
      fwdZ,
      rightX,
      rightZ,
      width,
      height,
      lookahead
    );

  const seg = network.getSegment(input.segmentId);
  const paths: SvgPolylinePath[] = [];
  const markers: SvgCircleMarker[] = [];

  // 1. Main path slice along current segment
  const mainWorldPts = sampleSegmentSlice(seg, input.s, input.tripDirection, lookahead, 20);
  const distOnCurrent =
    input.tripDirection === 1 ? Math.max(0, seg.worldLength - input.s) : Math.max(0, input.s);

  const options = input.tripDirection === 1 ? seg.nextOptions : seg.prevOptions;
  const recommendedOpt = options.find((o) => o.recommended) ?? options[0] ?? null;

  if (distOnCurrent < lookahead && recommendedOpt) {
    const nextSeg = network.getSegment(recommendedOpt.targetSegmentId);
    const remaining = lookahead - distOnCurrent;
    // Determine whether we enter nextSeg from start or end
    const exitWorld =
      input.tripDirection === 1
        ? seg.samples[seg.samples.length - 1].position
        : seg.samples[0].position;
    const distStart = exitWorld.distanceTo(nextSeg.samples[0].position);
    const distEnd = exitWorld.distanceTo(nextSeg.samples[nextSeg.samples.length - 1].position);
    const nextDir: 1 | -1 = distStart <= distEnd ? 1 : -1;
    const nextStartS = nextDir === 1 ? 0 : nextSeg.worldLength;
    const contPts = sampleSegmentSlice(nextSeg, nextStartS, nextDir, remaining, 22);
    for (let i = 1; i < contPts.length; i++) {
      mainWorldPts.push(contPts[i]);
    }
  }

  const mainSvgPts = mainWorldPts.map((p) => project(p.x, p.z));
  const mainPathD = pointsToSvgPath(mainSvgPts);
  if (mainPathD) {
    paths.push({ d: mainPathD, kind: 'main' });
  }

  // 2. Alternative forks / branches ahead
  let hasBranchFork = false;
  if (distOnCurrent < lookahead && options.length > 0) {
    for (const opt of options) {
      if (recommendedOpt && opt.targetSegmentId === recommendedOpt.targetSegmentId && options.length > 1) {
        continue;
      }
      if (options.length === 1) continue;
      hasBranchFork = true;
      const altSeg = network.getSegment(opt.targetSegmentId);
      const exitWorld =
        input.tripDirection === 1
          ? seg.samples[seg.samples.length - 1].position
          : seg.samples[0].position;
      const distStart = exitWorld.distanceTo(altSeg.samples[0].position);
      const distEnd = exitWorld.distanceTo(altSeg.samples[altSeg.samples.length - 1].position);
      const altDir: 1 | -1 = distStart <= distEnd ? 1 : -1;
      const altSlice = sampleSegmentSlice(
        altSeg,
        altDir === 1 ? 0 : altSeg.worldLength,
        altDir,
        Math.max(180, lookahead - distOnCurrent),
        22
      );
      const branchSvg = [project(exitWorld.x, exitWorld.z), ...altSlice.map((p) => project(p.x, p.z))];
      const d = pointsToSvgPath(branchSvg);
      if (d) paths.push({ d, kind: 'branch' });
    }
  }

  // 3. Cloverleaf interchanges / flyovers on current (and next) segment within lookahead
  let hasCloverleaf = false;
  let nearestFeatureDist = Infinity;
  let badgeLabel = seg.name.split('(')[0].trim();
  let subLabel = `${Math.round(distOnCurrent)} m ahead`;

  const inspectFlyovers = (targetSeg: RoadSegmentRuntime, offsetDist: number, segDir: 1 | -1) => {
    if (!targetSeg.flyoverCrossings) return;
    for (const crossing of targetSeg.flyoverCrossings) {
      const crossingS = crossing.t * targetSeg.worldLength;
      const aheadDist =
        offsetDist > 0
          ? offsetDist + (segDir === 1 ? crossingS : targetSeg.worldLength - crossingS)
          : segDir === 1
            ? crossingS - input.s
            : input.s - crossingS;
      if (aheadDist < -45 || aheadDist > lookahead) continue;

      const sp = network.sampleAtS(targetSeg.id, crossingS);
      const angleRad = ((crossing.angleDeg ?? 86) * Math.PI) / 180;
      const crossDir = new THREE.Vector3()
        .copy(sp.tangent)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), angleRad)
        .normalize();

      // Crossbar line
      const barHalf = 115;
      const barStart = project(
        sp.position.x - crossDir.x * barHalf,
        sp.position.z - crossDir.z * barHalf
      );
      const barEnd = project(
        sp.position.x + crossDir.x * barHalf,
        sp.position.z + crossDir.z * barHalf
      );
      paths.push({
        d: `M ${barStart[0]} ${barStart[1]} L ${barEnd[0]} ${barEnd[1]}`,
        kind: 'crossbar',
      });

      const style = crossing.interchangeStyle;
      if (style === 'cloverleaf' || style === 'cd_cloverleaf' || style === 'parclo') {
        hasCloverleaf = true;
        const leafOffset = 42;
        const leafRadius = 26;
        const quadSigns: Array<[number, number, number]> = [
          [1, 1, 0],
          [1, -1, 1],
          [-1, -1, 2],
          [-1, 1, 3],
        ];
        const parcloSkip = style === 'parclo' ? [1, 3] : crossing.skipLoopQuadrants ?? [];
        for (const [sx, sz, qIdx] of quadSigns) {
          if (parcloSkip.includes(qIdx)) {
            if (style === 'parclo') {
              const r0 = project(
                sp.position.x + sp.right.x * sx * 12,
                sp.position.z + sp.right.z * sx * 12 + crossDir.z * sz * 76
              );
              const r1 = project(
                sp.position.x + sp.right.x * sx * 64 + crossDir.x * sz * 14,
                sp.position.z + sp.right.z * sx * 64 + crossDir.z * sz * 14
              );
              paths.push({ d: `M ${r0[0]} ${r0[1]} L ${r1[0]} ${r1[1]}`, kind: 'cloverleaf' });
            }
            continue;
          }
          const cx =
            sp.position.x + sp.right.x * sx * leafOffset + crossDir.x * sz * leafOffset;
          const cz =
            sp.position.z + sp.right.z * sx * leafOffset + crossDir.z * sz * leafOffset;
          const loopPts: Array<[number, number]> = [];
          for (let a = 0; a <= 12; a++) {
            const theta = (a / 12) * Math.PI * 2;
            const px = cx + Math.cos(theta) * leafRadius;
            const pz = cz + Math.sin(theta) * leafRadius;
            loopPts.push(project(px, pz));
          }
          paths.push({ d: pointsToSvgPath(loopPts), kind: 'cloverleaf' });
        }
        if (style === 'cd_cloverleaf') {
          for (const sx of [-1, 1]) {
            const pA = project(
              sp.position.x + sp.right.x * sx * 18 - sp.tangent.x * 78,
              sp.position.z + sp.right.z * sx * 18 - sp.tangent.z * 78
            );
            const pB = project(
              sp.position.x + sp.right.x * sx * 18 + sp.tangent.x * 78,
              sp.position.z + sp.right.z * sx * 18 + sp.tangent.z * 78
            );
            paths.push({ d: `M ${pA[0]} ${pA[1]} L ${pB[0]} ${pB[1]}`, kind: 'branch' });
          }
        }
        const centerSvg = project(sp.position.x, sp.position.z);
        markers.push({
          cx: centerSvg[0],
          cy: centerSvg[1],
          r: 4.5,
          kind: 'cloverleaf_hub',
        });
      } else if (style === 'spui' || style === 'diamond') {
        hasCloverleaf = true;
        const spread = style === 'spui' ? 28 : 54;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const a = project(
              sp.position.x + sp.right.x * sx * 10 + sp.tangent.x * sz * 88,
              sp.position.z + sp.right.z * sx * 10 + sp.tangent.z * sz * 88
            );
            const b = project(
              sp.position.x + sp.right.x * sx * spread + crossDir.x * sz * 12,
              sp.position.z + sp.right.z * sx * spread + crossDir.z * sz * 12
            );
            paths.push({ d: `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`, kind: 'cloverleaf' });
          }
        }
        const centerSvg = project(sp.position.x, sp.position.z);
        markers.push({
          cx: centerSvg[0],
          cy: centerSvg[1],
          r: style === 'spui' ? 5.2 : 3.5,
          kind: 'cloverleaf_hub',
        });
      } else if (style === 'trumpet') {
        hasCloverleaf = true;
        const cx = sp.position.x - sp.right.x * 46 - crossDir.x * 40;
        const cz = sp.position.z - sp.right.z * 46 - crossDir.z * 40;
        const loopPts: Array<[number, number]> = [];
        for (let a = 0; a <= 12; a++) {
          const theta = (a / 12) * Math.PI * 2;
          loopPts.push(project(cx + Math.cos(theta) * 26, cz + Math.sin(theta) * 26));
        }
        paths.push({ d: pointsToSvgPath(loopPts), kind: 'cloverleaf' });
        const sweepPts = [
          project(sp.position.x + sp.right.x * 12 + sp.tangent.x * 85, sp.position.z + sp.right.z * 12 + sp.tangent.z * 85),
          project(sp.position.x + sp.right.x * 44 + sp.tangent.x * 26, sp.position.z + sp.right.z * 44 + sp.tangent.z * 26),
          project(sp.position.x + sp.right.x * 78, sp.position.z + sp.right.z * 78),
        ];
        paths.push({ d: pointsToSvgPath(sweepPts), kind: 'cloverleaf' });
      } else if (style === 'directional_t') {
        hasCloverleaf = true;
        for (const sx of [-1, 1]) {
          const arcPts = [
            project(sp.position.x + sp.right.x * sx * 10 + sp.tangent.x * 95, sp.position.z + sp.right.z * sx * 10 + sp.tangent.z * 95),
            project(sp.position.x + sp.right.x * sx * 38 + sp.tangent.x * 36, sp.position.z + sp.right.z * sx * 38 + sp.tangent.z * 36),
            project(sp.position.x + sp.right.x * sx * 86, sp.position.z + sp.right.z * sx * 86),
          ];
          paths.push({ d: pointsToSvgPath(arcPts), kind: 'cloverleaf' });
        }
      } else if (style === 'roundabout_interchange') {
        hasCloverleaf = true;
        const centerSvg = project(sp.position.x, sp.position.z);
        markers.push({
          cx: centerSvg[0],
          cy: centerSvg[1],
          r: 8.5,
          kind: 'roundabout',
        });
      }

      if (aheadDist >= -10 && aheadDist < nearestFeatureDist) {
        nearestFeatureDist = aheadDist;
        badgeLabel = crossing.label.replace('Overpass', '').trim();
        const styleTagMap: Record<string, string> = {
          cd_cloverleaf: 'C-D Cloverleaf',
          cloverleaf: 'Cloverleaf',
          parclo: 'Parclo',
          spui: 'SPUI',
          diamond: 'Diamond',
          trumpet: 'Trumpet',
          directional_t: 'Directional-T',
          roundabout_interchange: 'Rotary Interchange',
        };
        const styleTag = (style && styleTagMap[style]) || 'Overpass';
        subLabel = `${styleTag} · ${Math.max(0, Math.round(aheadDist))} m`;
      }
    }
  };

  inspectFlyovers(seg, 0, input.tripDirection);
  if (distOnCurrent < lookahead && recommendedOpt) {
    const nextSeg = network.getSegment(recommendedOpt.targetSegmentId);
    const exitWorld =
      input.tripDirection === 1
        ? seg.samples[seg.samples.length - 1].position
        : seg.samples[0].position;
    const distStart = exitWorld.distanceTo(nextSeg.samples[0].position);
    const distEnd = exitWorld.distanceTo(nextSeg.samples[nextSeg.samples.length - 1].position);
    inspectFlyovers(nextSeg, distOnCurrent, distStart <= distEnd ? 1 : -1);
  }

  // 4. Chandigarh roundabouts & cross avenues within range
  if (seg.roundabouts) {
    for (const rb of seg.roundabouts) {
      const rbS = rb.t * seg.worldLength;
      const aheadDist = input.tripDirection === 1 ? rbS - input.s : input.s - rbS;
      if (aheadDist < -30 || aheadDist > lookahead) continue;
      const sp = network.sampleAtS(seg.id, rbS);
      const centerSvg = project(sp.position.x, sp.position.z);
      markers.push({
        cx: centerSvg[0],
        cy: centerSvg[1],
        r: Math.max(4, Math.min(9, rb.radius * 0.25)),
        kind: 'roundabout',
      });
      if (aheadDist >= 0 && aheadDist < nearestFeatureDist) {
        nearestFeatureDist = aheadDist;
        badgeLabel = rb.name;
        subLabel = `Chowk · ${Math.round(aheadDist)} m`;
      }
    }
  }

  if (seg.id.startsWith('chandigarh')) {
    for (const ave of CHANDIGARH_CROSS_AVENUES) {
      const midX = (ave.start[0] + ave.end[0]) * 0.5;
      const midZ = (ave.start[2] + ave.end[2]) * 0.5;
      if (
        Math.hypot(midX - input.worldPosition.x, midZ - input.worldPosition.z) <=
        lookahead + 380
      ) {
        const p0 = project(ave.start[0], ave.start[2]);
        const p1 = project(ave.end[0], ave.end[2]);
        paths.push({ d: `M ${p0[0]} ${p0[1]} L ${p1[0]} ${p1[1]}`, kind: 'crossbar' });
      }
    }
  }

  // Fallback sublabel for upcoming fork/transition
  if (nearestFeatureDist === Infinity && recommendedOpt && distOnCurrent < lookahead) {
    badgeLabel = recommendedOpt.label.replace(/^South:\s*/i, '').slice(0, 26);
    subLabel = `Next leg · ${Math.round(distOnCurrent)} m`;
  }

  return {
    badgeLabel: badgeLabel.slice(0, 26),
    subLabel,
    paths,
    markers,
    hasCloverleaf,
    hasBranchFork,
    lookaheadMeters: lookahead,
  };
}

export function renderUpcomingMinimapSvg(
  svg: SVGSVGElement,
  labelEl: HTMLElement | null,
  subLabelEl: HTMLElement | null,
  preview: UpcomingRoutePreview,
  width = UPCOMING_MINIMAP_WIDTH,
  height = UPCOMING_MINIMAP_HEIGHT
): void {
  const ns = 'http://www.w3.org/2000/svg';
  svg.replaceChildren();

  const cx = width * 0.5;
  const cy = height - 18;

  // Subtle concentric navigation rings
  for (const r of [42, 80]) {
    const ring = document.createElementNS(ns, 'circle');
    ring.setAttribute('cx', String(cx));
    ring.setAttribute('cy', String(cy));
    ring.setAttribute('r', String(r));
    ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', 'rgba(148,163,184,0.18)');
    ring.setAttribute('stroke-width', '1');
    ring.setAttribute('stroke-dasharray', '3 3');
    svg.appendChild(ring);
  }

  // Order layers: crossbars & cloverleafs first, branches next, main route on top
  const ordered = [
    ...preview.paths.filter((p) => p.kind === 'crossbar'),
    ...preview.paths.filter((p) => p.kind === 'cloverleaf'),
    ...preview.paths.filter((p) => p.kind === 'branch'),
    ...preview.paths.filter((p) => p.kind === 'main'),
  ];

  for (const p of ordered) {
    const pathEl = document.createElementNS(ns, 'path');
    pathEl.setAttribute('d', p.d);
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke-linecap', 'round');
    pathEl.setAttribute('stroke-linejoin', 'round');
    if (p.kind === 'main') {
      pathEl.setAttribute('stroke', '#38bdf8');
      pathEl.setAttribute('stroke-width', '5');
    } else if (p.kind === 'cloverleaf') {
      pathEl.setAttribute('stroke', '#fbbf24');
      pathEl.setAttribute('stroke-width', '2.5');
    } else if (p.kind === 'branch') {
      pathEl.setAttribute('stroke', '#a78bfa');
      pathEl.setAttribute('stroke-width', '3.5');
      pathEl.setAttribute('stroke-dasharray', '5 3');
    } else {
      pathEl.setAttribute('stroke', 'rgba(226,232,240,0.45)');
      pathEl.setAttribute('stroke-width', '2.5');
    }
    svg.appendChild(pathEl);
  }

  for (const m of preview.markers) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(m.cx));
    c.setAttribute('cy', String(m.cy));
    c.setAttribute('r', String(m.r));
    if (m.kind === 'roundabout') {
      c.setAttribute('fill', '#0f172a');
      c.setAttribute('stroke', '#fbbf24');
      c.setAttribute('stroke-width', '2.5');
    } else {
      c.setAttribute('fill', '#f59e0b');
      c.setAttribute('stroke', '#ffffff');
      c.setAttribute('stroke-width', '1.4');
    }
    svg.appendChild(c);
  }

  // Player heading chevron
  const carArrow = document.createElementNS(ns, 'polygon');
  carArrow.setAttribute(
    'points',
    `${cx},${cy - 8} ${cx + 6},${cy + 6} ${cx},${cy + 3} ${cx - 6},${cy + 6}`
  );
  carArrow.setAttribute('fill', '#facc15');
  carArrow.setAttribute('stroke', '#0f172a');
  carArrow.setAttribute('stroke-width', '1.4');
  svg.appendChild(carArrow);

  if (labelEl) labelEl.textContent = preview.badgeLabel;
  if (subLabelEl) subLabelEl.textContent = preview.subLabel;
}
