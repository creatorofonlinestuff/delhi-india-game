import * as THREE from 'three';
import { ROUTE_DEBUG_VIEW_CONFIG } from '../config';
import {
  NormalizedCarriageway,
  NormalizedRouteData,
  NormalizedRoutePoint,
} from './routeSchema';

export interface RouteDebugStats {
  loaded: boolean;
  source: string | null;
  format: string | null;
  carriagewayCount: number;
  rampCount: number;
  pointCount: number;
  computedTotalM: number;
  geodesicTotalM: number;
  minLanes: number;
  maxLanes: number;
  bridgeCount: number;
  tunnelCount: number;
  tollCount: number;
  signCount: number;
  maxHeadingStepDeg: number;
  visible: boolean;
  labelCount: number;
  chevronCount: number;
}

function createDebugLabelSprite(
  primaryText: string,
  secondaryText: string,
  accentHex: string
): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 176;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // High-contrast dark pill badge with crisp accent border
    ctx.fillStyle = 'rgba(9, 14, 23, 0.96)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 8;
    const r = 24;
    const x = 8;
    const y = 8;
    const w = canvas.width - 16;
    const h = canvas.height - 16;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(primaryText, canvas.width / 2, 62, canvas.width - 44);

    ctx.fillStyle = accentHex;
    ctx.font = '700 34px Inter, system-ui, sans-serif';
    ctx.fillText(secondaryText, canvas.width / 2, 124, canvas.width - 44);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(
    ROUTE_DEBUG_VIEW_CONFIG.labelSpriteScaleX,
    ROUTE_DEBUG_VIEW_CONFIG.labelSpriteScaleY,
    1
  );
  sprite.renderOrder = 25;
  return { sprite, texture, material };
}

function computeTangentXZ(
  points: NormalizedRoutePoint[],
  idx: number
): { tx: number; tz: number } {
  const prev = points[Math.max(0, idx - 1)];
  const next = points[Math.min(points.length - 1, idx + 1)];
  const dx = next.x - prev.x;
  const dz = next.z - prev.z;
  const len = Math.hypot(dx, dz);
  if (len > 1e-5) {
    return { tx: dx / len, tz: dz / len };
  }
  const rad = (points[idx].headingDeg * Math.PI) / 180;
  return { tx: Math.sin(rad), tz: -Math.cos(rad) };
}

function colorForPoint(pt: NormalizedRoutePoint, isRamp: boolean): number {
  if (isRamp) return ROUTE_DEBUG_VIEW_CONFIG.colors.rampCenterlineHex;
  if (pt.tunnel) return ROUTE_DEBUG_VIEW_CONFIG.colors.tunnelCenterlineHex;
  if (pt.bridge) return ROUTE_DEBUG_VIEW_CONFIG.colors.bridgeCenterlineHex;
  return ROUTE_DEBUG_VIEW_CONFIG.colors.standardCenterlineHex;
}

function hexIntToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Low-draw-call Three.js debug visualizer rendering the validated OSM route
 * centreline, bridge/tunnel color coding, lane-width bounds, lane-count ticks,
 * directional chevrons, and floating lane-count labels.
 */
export class OsmRouteDebugView {
  readonly group = new THREE.Group();
  private routeData: NormalizedRouteData | null = null;
  private disposables: Array<{ dispose: () => void }> = [];
  private labelCount = 0;
  private chevronCount = 0;

  constructor() {
    this.group.name = 'OSMRouteDebugView';
    this.group.visible = false;
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  isVisible(): boolean {
    return this.group.visible;
  }

  getRouteData(): NormalizedRouteData | null {
    return this.routeData;
  }

  setRoute(route: NormalizedRouteData | null, visible = true): void {
    this.clear();
    this.routeData = route;
    if (!route) {
      this.group.visible = false;
      return;
    }

    const linePositions: number[] = [];
    const lineColors: number[] = [];
    const tickPositions: number[] = [];
    const tickColors: number[] = [];
    const chevronTransforms: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
    }> = [];

    const tmpColor = new THREE.Color();
    const tickColor = new THREE.Color(ROUTE_DEBUG_VIEW_CONFIG.colors.laneTickHex);
    const edgeColor = new THREE.Color(ROUTE_DEBUG_VIEW_CONFIG.colors.edgeBoundHex);

    const appendPath = (
      points: NormalizedRoutePoint[],
      laneWidthM: number,
      isRamp: boolean,
      emitLabels: boolean
    ) => {
      if (points.length < 2) return;

      let lastTickSm = -Infinity;
      let lastChevronSm = -Infinity;
      let lastLabelSm = -Infinity;
      let prevLanes = -1;
      let prevBridge = false;
      let prevTunnel = false;

      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        const { tx, tz } = computeTangentXZ(points, i);
        // Right-hand perpendicular in XZ (+X East, -Z North): right = (-tz, tx)
        const rx = -tz;
        const rz = tx;
        const halfW = (pt.lanes * laneWidthM) / 2;

        if (i < points.length - 1) {
          const next = points[i + 1];
          // Centreline segment
          linePositions.push(
            pt.x,
            pt.y + ROUTE_DEBUG_VIEW_CONFIG.centerlineOffsetYM,
            pt.z,
            next.x,
            next.y + ROUTE_DEBUG_VIEW_CONFIG.centerlineOffsetYM,
            next.z
          );
          tmpColor.setHex(colorForPoint(pt, isRamp));
          lineColors.push(
            tmpColor.r,
            tmpColor.g,
            tmpColor.b,
            tmpColor.r,
            tmpColor.g,
            tmpColor.b
          );

          // Left and right carriageway width rails
          const nextTan = computeTangentXZ(points, i + 1);
          const nRx = -nextTan.tz;
          const nRz = nextTan.tx;
          const nextHalfW = (next.lanes * laneWidthM) / 2;
          for (const side of [-1, 1]) {
            tickPositions.push(
              pt.x + rx * halfW * side,
              pt.y + ROUTE_DEBUG_VIEW_CONFIG.tickOffsetYM,
              pt.z + rz * halfW * side,
              next.x + nRx * nextHalfW * side,
              next.y + ROUTE_DEBUG_VIEW_CONFIG.tickOffsetYM,
              next.z + nRz * nextHalfW * side
            );
            tickColors.push(
              edgeColor.r,
              edgeColor.g,
              edgeColor.b,
              edgeColor.r,
              edgeColor.g,
              edgeColor.b
            );
          }
        }

        const isEndpoint = i === 0 || i === points.length - 1;
        const laneChanged = pt.lanes !== prevLanes;
        const structureChanged = pt.bridge !== prevBridge || pt.tunnel !== prevTunnel;

        // Transverse lane-count tick bar + individual lane dividers
        if (
          isEndpoint ||
          laneChanged ||
          pt.sM - lastTickSm >= ROUTE_DEBUG_VIEW_CONFIG.tickIntervalM
        ) {
          lastTickSm = pt.sM;
          const tickY = pt.y + ROUTE_DEBUG_VIEW_CONFIG.tickOffsetYM;
          tickPositions.push(
            pt.x - rx * halfW,
            tickY,
            pt.z - rz * halfW,
            pt.x + rx * halfW,
            tickY,
            pt.z + rz * halfW
          );
          tickColors.push(
            tickColor.r,
            tickColor.g,
            tickColor.b,
            tickColor.r,
            tickColor.g,
            tickColor.b
          );

          // Individual vertical ticks for each lane center & divider
          for (let laneIdx = 0; laneIdx <= pt.lanes; laneIdx++) {
            const offset = -halfW + laneIdx * laneWidthM;
            const px = pt.x + rx * offset;
            const pz = pt.z + rz * offset;
            const isOuter = laneIdx === 0 || laneIdx === pt.lanes;
            const tickH = isOuter ? 1.15 : 0.65;
            tickPositions.push(px, tickY, pz, px, tickY + tickH, pz);
            tickColors.push(
              tickColor.r,
              tickColor.g,
              tickColor.b,
              tickColor.r,
              tickColor.g,
              tickColor.b
            );
          }
        }

        if (
          i < points.length - 1 &&
          (i === 0 ||
            pt.sM - lastChevronSm >= ROUTE_DEBUG_VIEW_CONFIG.chevronIntervalM)
        ) {
          lastChevronSm = pt.sM;
          chevronTransforms.push({
            x: pt.x,
            y: pt.y + ROUTE_DEBUG_VIEW_CONFIG.chevronOffsetYM,
            z: pt.z,
            tx,
            tz,
          });
        }

        if (
          emitLabels &&
          (isEndpoint ||
            laneChanged ||
            structureChanged ||
            pt.sM - lastLabelSm >= ROUTE_DEBUG_VIEW_CONFIG.labelMinIntervalM)
        ) {
          lastLabelSm = pt.sM;
          const tagHex = hexIntToCss(colorForPoint(pt, isRamp));
          const structTag = pt.tunnel
            ? 'TUNNEL · '
            : pt.bridge
              ? 'BRIDGE · '
              : '';
          const roadTag = pt.ref ?? pt.highway.toUpperCase();
          const primary = `${structTag}${pt.lanes}L · ${roadTag}`;
          const secondary = `s ${(pt.sM / 1000).toFixed(2)} km · ${pt.maxspeedKmh} km/h`;
          const { sprite, texture, material } = createDebugLabelSprite(
            primary,
            secondary,
            tagHex
          );
          sprite.position.set(
            pt.x,
            pt.y + ROUTE_DEBUG_VIEW_CONFIG.labelOffsetYM,
            pt.z
          );
          this.group.add(sprite);
          this.disposables.push(texture, material);
          this.labelCount++;
        }

        prevLanes = pt.lanes;
        prevBridge = pt.bridge;
        prevTunnel = pt.tunnel;
      }
    };

    for (const cw of route.carriageways) {
      appendPath(cw.points, cw.laneWidthM, false, true);
    }
    for (const ramp of route.ramps) {
      appendPath(ramp.points, route.carriageways[0]?.laneWidthM ?? 3.5, true, false);
    }

    if (linePositions.length > 0) {
      const lineGeom = new THREE.BufferGeometry();
      lineGeom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(linePositions, 3)
      );
      lineGeom.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(lineColors, 3)
      );
      const lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        depthTest: false,
      });
      const lines = new THREE.LineSegments(lineGeom, lineMat);
      lines.name = 'OSMDebugCenterlines';
      lines.renderOrder = 22;
      lines.frustumCulled = false;
      this.group.add(lines);
      this.disposables.push(lineGeom, lineMat);
    }

    if (tickPositions.length > 0) {
      const tickGeom = new THREE.BufferGeometry();
      tickGeom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(tickPositions, 3)
      );
      tickGeom.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(tickColors, 3)
      );
      const tickMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      const ticks = new THREE.LineSegments(tickGeom, tickMat);
      ticks.name = 'OSMDebugLaneTicks';
      ticks.renderOrder = 21;
      ticks.frustumCulled = false;
      this.group.add(ticks);
      this.disposables.push(tickGeom, tickMat);
    }

    if (chevronTransforms.length > 0) {
      const coneGeom = new THREE.ConeGeometry(
        ROUTE_DEBUG_VIEW_CONFIG.chevronRadiusM,
        ROUTE_DEBUG_VIEW_CONFIG.chevronLengthM,
        3
      );
      coneGeom.rotateX(Math.PI / 2); // Cone tip points along +Z before yaw rotation
      const coneMat = new THREE.MeshBasicMaterial({
        color: ROUTE_DEBUG_VIEW_CONFIG.colors.chevronHex,
        depthTest: false,
      });
      const inst = new THREE.InstancedMesh(
        coneGeom,
        coneMat,
        chevronTransforms.length
      );
      inst.name = 'OSMDebugDirectionChevrons';
      inst.renderOrder = 23;
      inst.frustumCulled = false;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < chevronTransforms.length; i++) {
        const c = chevronTransforms[i];
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(0, Math.atan2(c.tx, c.tz), 0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.disposables.push(coneGeom, coneMat);
      this.chevronCount = chevronTransforms.length;
    }

    this.group.visible = visible;
  }

  /**
   * Computes a camera pose looking along the loaded route's start corridor so the
   * centreline, lane ticks, and lane-count labels are framed cleanly.
   */
  getRecommendedCameraView(): {
    position: THREE.Vector3;
    lookAt: THREE.Vector3;
  } | null {
    const cw: NormalizedCarriageway | undefined = this.routeData?.carriageways[0];
    if (!cw || cw.points.length < 2) return null;

    const start = cw.points[0];
    const { tx, tz } = computeTangentXZ(cw.points, 0);
    const back = ROUTE_DEBUG_VIEW_CONFIG.cameraFocusBackM;
    const ahead = Math.min(
      ROUTE_DEBUG_VIEW_CONFIG.cameraFocusLookAheadM,
      Math.max(30, cw.totalLengthM * 0.4)
    );
    const height = ROUTE_DEBUG_VIEW_CONFIG.cameraFocusHeightM;

    return {
      position: new THREE.Vector3(
        start.x - tx * back,
        start.y + height,
        start.z - tz * back
      ),
      lookAt: new THREE.Vector3(
        start.x + tx * ahead,
        start.y + ROUTE_DEBUG_VIEW_CONFIG.centerlineOffsetYM,
        start.z + tz * ahead
      ),
    };
  }

  getStats(): RouteDebugStats {
    const r = this.routeData;
    const pointCount = r
      ? r.carriageways.reduce((sum, cw) => sum + cw.points.length, 0) +
        r.ramps.reduce((sum, rp) => sum + rp.points.length, 0)
      : 0;
    return {
      loaded: Boolean(r),
      source: r?.source ?? null,
      format: r?.format ?? null,
      carriagewayCount: r?.carriageways.length ?? 0,
      rampCount: r?.ramps.length ?? 0,
      pointCount,
      computedTotalM: r?.computedTotalM ?? 0,
      geodesicTotalM: r?.geodesicTotalM ?? 0,
      minLanes: r?.minLanes ?? 0,
      maxLanes: r?.maxLanes ?? 0,
      bridgeCount: r?.bridges.length ?? 0,
      tunnelCount: r?.tunnels.length ?? 0,
      tollCount: r?.tolls.length ?? 0,
      signCount: r?.signs.length ?? 0,
      maxHeadingStepDeg: r?.headingStats.maxStepDeltaDeg ?? 0,
      visible: this.group.visible,
      labelCount: this.labelCount,
      chevronCount: this.chevronCount,
    };
  }

  clear(): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables = [];
    this.labelCount = 0;
    this.chevronCount = 0;
  }

  dispose(): void {
    this.clear();
    this.routeData = null;
  }
}
