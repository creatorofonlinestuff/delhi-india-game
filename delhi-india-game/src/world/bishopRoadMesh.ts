/**
 * Bishop (rotation-minimizing) framing for highway ribbons, tunnels and
 * terrain clearance.
 *
 * A Frenet-Serret frame flips its normal by 180° wherever curvature crosses
 * zero (a hairpin inflection, a straight between two S-bends), which tears
 * extruded road and tunnel meshes. A Bishop frame transports the normal by the
 * minimal rotation between consecutive tangents instead:
 *
 *   U1' = -(U1 · T') T,   U2 = T × U1
 *
 * Superelevation is applied afterwards as a roll φ(s) = atan(v²κ/g) around the
 * tangent, clamped to the road's maximum bank. The module is pure geometry:
 * typed-array meshes ready for a BufferGeometry, and an analytical corridor
 * clearance used to carve terrain and tunnel portals.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BishopFrame {
  tangent: Vec3;
  /** Cross-section "right" axis after banking. */
  right: Vec3;
  /** Cross-section "up" axis after banking. */
  up: Vec3;
  /** Applied superelevation roll, radians (positive raises the right edge). */
  bankRad: number;
}

export interface BishopFrameOptions {
  designSpeedKmh?: number;
  maxBankRad?: number;
  /** Optional first normal; defaults to horizontal right of the first tangent. */
  initialRight?: Vec3;
}

export interface RoadSectionSpec {
  laneWidthM: number;
  lanesPerDirection: number;
  medianWidthM: number;
  shoulderWidthM: number;
  rumbleWidthM: number;
  guardrailHeightM: number;
}

export const DEFAULT_ROAD_SECTION: RoadSectionSpec = {
  laneWidthM: 3.5,
  lanesPerDirection: 2,
  medianWidthM: 1.2,
  shoulderWidthM: 1.6,
  rumbleWidthM: 0.4,
  guardrailHeightM: 0.75,
};

const GRAVITY = 9.81;

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function addScaled(a: Vec3, b: Vec3, s: number): Vec3 {
  return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s };
}

function scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function length(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function normalize(a: Vec3): Vec3 {
  const len = length(a);
  return len > 1e-12 ? scale(a, 1 / len) : { x: 0, y: 1, z: 0 };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Arc-length of a 3D polyline. */
export function polylineLength(points: readonly Vec3[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += length(sub(points[i], points[i - 1]));
  return total;
}

/**
 * Rotation-minimizing frames along a centerline. `curvatures[i]` is the signed
 * planar curvature at sample i (positive = left turn in the XZ heading sense).
 * Banking uses the local radius R = 1/|κ| and the design speed.
 */
export function bishopFrames(
  centerline: readonly Vec3[],
  curvatures: readonly number[],
  options: BishopFrameOptions = {}
): BishopFrame[] {
  const n = centerline.length;
  if (n === 0) return [];
  const designSpeedMs = Math.max(2, (options.designSpeedKmh ?? 80) / 3.6);
  const maxBank = Math.max(0, options.maxBankRad ?? (8 * Math.PI) / 180);

  const tangents: Vec3[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = centerline[Math.max(0, i - 1)];
    const next = centerline[Math.min(n - 1, i + 1)];
    let t = sub(next, prev);
    if (length(t) < 1e-9) t = { x: 0, y: 0, z: -1 };
    tangents[i] = normalize(t);
  }

  const frames: BishopFrame[] = new Array(n);
  let right =
    options.initialRight !== undefined
      ? normalize(options.initialRight)
      : normalize(cross(tangents[0], { x: 0, y: 1, z: 0 }));
  if (length(right) < 1e-9) right = { x: 1, y: 0, z: 0 };

  for (let i = 0; i < n; i++) {
    const tangent = tangents[i];
    if (i > 0) {
      const previous = tangents[i - 1];
      const axisRaw = cross(previous, tangent);
      const sin = length(axisRaw);
      const cos = clamp(dot(previous, tangent), -1, 1);
      if (sin > 1e-12) {
        const axis = scale(axisRaw, 1 / sin);
        const angle = Math.atan2(sin, cos);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const axisDotRight = dot(axis, right);
        right = {
          x: right.x * cosA + (axis.y * right.z - axis.z * right.y) * sinA + axis.x * axisDotRight * (1 - cosA),
          y: right.y * cosA + (axis.z * right.x - axis.x * right.z) * sinA + axis.y * axisDotRight * (1 - cosA),
          z: right.z * cosA + (axis.x * right.y - axis.y * right.x) * sinA + axis.z * axisDotRight * (1 - cosA),
        };
      }
    }
    // Re-orthogonalise against the tangent (guards accumulated drift).
    right = normalize(addScaled(right, tangent, -dot(right, tangent)));
    let up = normalize(cross(right, tangent));

    const curvature = curvatures[i] ?? 0;
    const bankTarget =
      Math.abs(curvature) > 1e-6
        ? Math.atan((designSpeedMs * designSpeedMs * curvature) / GRAVITY)
        : 0;
    const bankRad = clamp(bankTarget, -maxBank, maxBank);
    if (Math.abs(bankRad) > 1e-9) {
      const cosB = Math.cos(bankRad);
      const sinB = Math.sin(bankRad);
      // Rodrigues around the tangent: right rises toward up, up tilts toward -right.
      const rightRot = {
        x: right.x * cosB + up.x * sinB,
        y: right.y * cosB + up.y * sinB,
        z: right.z * cosB + up.z * sinB,
      };
      const upRot = {
        x: up.x * cosB - right.x * sinB,
        y: up.y * cosB - right.y * sinB,
        z: up.z * cosB - right.z * sinB,
      };
      right = rightRot;
      up = upRot;
    }
    frames[i] = { tangent, right, up, bankRad };
  }
  return frames;
}

/**
 * Clothoid (Euler spiral) centerline: curvature ramps linearly with arc length,
 * κ(s) = κ0 + σs, heading integrates exactly, position by midpoint rule.
 */
export function clothoidCenterline(options: {
  start?: Vec3;
  headingRad?: number;
  kappa0?: number;
  sigma: number;
  lengthM: number;
  stepM?: number;
  gradePct?: number;
}): { points: Vec3[]; curvatures: number[]; headings: number[] } {
  const start = options.start ?? { x: 0, y: 0, z: 0 };
  const heading0 = options.headingRad ?? 0;
  const kappa0 = options.kappa0 ?? 0;
  const sigma = options.sigma;
  const lengthM = Math.max(0, options.lengthM);
  const step = Math.max(0.5, options.stepM ?? 5);
  const grade = (options.gradePct ?? 0) / 100;
  const count = Math.max(1, Math.ceil(lengthM / step));
  const ds = lengthM / count;
  const points: Vec3[] = [start];
  const curvatures: number[] = [kappa0];
  const headings: number[] = [heading0];
  let x = start.x;
  let y = start.y;
  let z = start.z;
  for (let i = 0; i < count; i++) {
    const sMid = (i + 0.5) * ds;
    const heading = heading0 + kappa0 * sMid + 0.5 * sigma * sMid * sMid;
    x += Math.cos(heading) * ds;
    z += Math.sin(heading) * ds;
    y += grade * ds;
    points.push({ x, y, z });
    curvatures.push(kappa0 + sigma * (i + 1) * ds);
    headings.push(heading0 + kappa0 * (i + 1) * ds + 0.5 * sigma * ((i + 1) * ds) ** 2);
  }
  return { points, curvatures, headings };
}

export interface MeshGroup {
  start: number;
  count: number;
}

export interface RoadMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** Per-vertex tunnel exposure 0..1, used for portal AO transitions. */
  exposure: Float32Array;
  indices: Uint32Array;
  groups: {
    surface: MeshGroup;
    laneMarkings: MeshGroup;
    rumble: MeshGroup;
    guardrail: MeshGroup;
    tunnel: MeshGroup;
    tunnelLights: MeshGroup;
  };
  vertexCount: number;
  triangleCount: number;
}

export interface TunnelPortal {
  startM: number;
  endM: number;
  /** Entrance/exit ambient-occlusion ramp length. */
  fadeM?: number;
}

interface MeshBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  exposure: number[];
  indices: number[];
}

function newBuilder(): MeshBuilder {
  return { positions: [], normals: [], uvs: [], exposure: [], indices: [] };
}

function builderVertexCount(b: MeshBuilder): number {
  return b.positions.length / 3;
}

/**
 * Smooth tunnel exposure: 0 outside the portal, 1 fully inside, with a
 * smoothstep AO ramp across the fade band at both ends.
 */
export function tunnelExposureAt(sM: number, portals: readonly TunnelPortal[]): number {
  let best = 0;
  for (const portal of portals) {
    const fade = Math.max(1, portal.fadeM ?? 28);
    const start = Math.min(portal.startM, portal.endM);
    const end = Math.max(portal.startM, portal.endM);
    let value = 0;
    if (sM >= start && sM <= end) value = 1;
    else if (sM > start - fade && sM < start) {
      const u = (sM - (start - fade)) / fade;
      value = u * u * (3 - 2 * u);
    } else if (sM > end && sM < end + fade) {
      const u = 1 - (sM - end) / fade;
      value = u * u * (3 - 2 * u);
    }
    best = Math.max(best, value);
  }
  return best;
}

/**
 * Signed clearance to a road corridor in the XZ plane: negative inside the
 * corridor (terrain must be cut), positive outside (terrain may stand).
 */
export function getRoadCorridorClearance(
  x: number,
  z: number,
  centerline: readonly Vec3[],
  corridorHalfWidthM: number
): number {
  if (centerline.length === 0) return Number.POSITIVE_INFINITY;
  if (centerline.length === 1) {
    return Math.hypot(x - centerline[0].x, z - centerline[0].z) - corridorHalfWidthM;
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < centerline.length; i++) {
    const a = centerline[i - 1];
    const b = centerline[i];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq > 1e-12 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lengthSq, 0, 1) : 0;
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    best = Math.min(best, Math.hypot(x - px, z - pz));
  }
  return best - corridorHalfWidthM;
}

function pushVertex(
  builder: MeshBuilder,
  position: Vec3,
  normal: Vec3,
  u: number,
  v: number,
  exposure: number
): number {
  const index = builderVertexCount(builder);
  builder.positions.push(position.x, position.y, position.z);
  builder.normals.push(normal.x, normal.y, normal.z);
  builder.uvs.push(u, v);
  builder.exposure.push(exposure);
  return index;
}

function pushQuad(builder: MeshBuilder, a: number, b: number, c: number, d: number): void {
  builder.indices.push(a, b, c, b, d, c);
}

export interface RoadMeshOptions {
  section?: Partial<RoadSectionSpec>;
  designSpeedKmh?: number;
  maxBankRad?: number;
  tunnels?: readonly TunnelPortal[];
  /** Lateral half-width of the drivable surface used for clearance. */
  corridorHalfWidthM?: number;
}

/**
 * Extrudes a multi-layer highway ribbon from a centerline: asphalt surface,
 * dashed lane markings, rumble strips, cliff-edge guardrails, and vaulted
 * tunnel interiors with crown light strips and portal exposure ramps.
 */
export function buildRoadMesh(
  centerline: readonly Vec3[],
  curvatures: readonly number[],
  options: RoadMeshOptions = {}
): RoadMesh {
  const section: RoadSectionSpec = { ...DEFAULT_ROAD_SECTION, ...options.section };
  const frames = bishopFrames(centerline, curvatures, {
    designSpeedKmh: options.designSpeedKmh,
    maxBankRad: options.maxBankRad,
  });
  const n = centerline.length;
  const surface = newBuilder();
  const markings = newBuilder();
  const rumble = newBuilder();
  const guardrail = newBuilder();
  const tunnel = newBuilder();
  const tunnelLights = newBuilder();
  const tunnels = options.tunnels ?? [];
  const halfRoad =
    (section.medianWidthM / 2 + section.lanesPerDirection * section.laneWidthM + section.shoulderWidthM) ;
  const halfSurface = halfRoad;

  const cumulative: number[] = [0];
  for (let i = 1; i < n; i++) {
    cumulative.push(cumulative[i - 1] + length(sub(centerline[i], centerline[i - 1])));
  }

  const pointAt = (i: number, lateral: number, vertical = 0): Vec3 => {
    const frame = frames[i];
    return {
      x: centerline[i].x + frame.right.x * lateral + frame.up.x * vertical,
      y: centerline[i].y + frame.right.y * lateral + frame.up.y * vertical,
      z: centerline[i].z + frame.right.z * lateral + frame.up.z * vertical,
    };
  };

  // --- Asphalt surface ------------------------------------------------------
  for (let i = 0; i < n; i++) {
    pushVertex(surface, pointAt(i, -halfSurface), frames[i].up, 0, cumulative[i] / 10, 1);
    pushVertex(surface, pointAt(i, halfSurface), frames[i].up, 1, cumulative[i] / 10, 1);
  }
  for (let i = 0; i < n - 1; i++) {
    pushQuad(surface, i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }

  // --- Lane markings (dashed) ----------------------------------------------
  const markingOffsets: number[] = [];
  for (let lane = 1; lane <= section.lanesPerDirection; lane++) {
    const offset = section.medianWidthM / 2 + lane * section.laneWidthM;
    markingOffsets.push(offset, -offset);
  }
  for (const offset of markingOffsets) {
    const width = 0.12;
    const base = builderVertexCount(markings);
    let emitted = 0;
    for (let i = 0; i < n - 1; i++) {
      const dash = (cumulative[i] % 9) < 5;
      if (!dash) continue;
      const v0 = cumulative[i] / 10;
      const v1 = cumulative[i + 1] / 10;
      pushVertex(markings, pointAt(i, offset - width, 0.02), frames[i].up, 0, v0, 1);
      pushVertex(markings, pointAt(i, offset + width, 0.02), frames[i].up, 1, v0, 1);
      pushVertex(markings, pointAt(i + 1, offset - width, 0.02), frames[i + 1].up, 0, v1, 1);
      pushVertex(markings, pointAt(i + 1, offset + width, 0.02), frames[i + 1].up, 1, v1, 1);
      pushQuad(markings, base + emitted * 4, base + emitted * 4 + 1, base + emitted * 4 + 2, base + emitted * 4 + 3);
      emitted += 1;
    }
  }

  // --- Rumble strips on both edges -----------------------------------------
  for (const side of [-1, 1]) {
    const inner = side * (halfSurface - section.rumbleWidthM);
    const outer = side * halfSurface;
    const base = builderVertexCount(rumble);
    for (let i = 0; i < n; i++) {
      pushVertex(rumble, pointAt(i, inner, 0.01), frames[i].up, 0, cumulative[i] / 4, 1);
      pushVertex(rumble, pointAt(i, outer, 0.01), frames[i].up, 1, cumulative[i] / 4, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      pushQuad(rumble, a, a + 1, a + 2, a + 3);
    }
  }

  // --- Guardrails at the cliff edges ---------------------------------------
  for (const side of [-1, 1]) {
    const lateral = side * (halfSurface + 0.35);
    const base = builderVertexCount(guardrail);
    for (let i = 0; i < n; i++) {
      pushVertex(guardrail, pointAt(i, lateral, 0), frames[i].up, 0, cumulative[i] / 6, 1);
      pushVertex(
        guardrail,
        pointAt(i, lateral, section.guardrailHeightM),
        frames[i].right,
        1,
        cumulative[i] / 6,
        1
      );
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      pushQuad(guardrail, a, a + 2, a + 1, a + 3);
    }
  }

  // --- Tunnel vault + crown light strip ------------------------------------
  const ARCH_SEGMENTS = 12;
  const archRadius = halfRoad + 0.6;
  const archHeight = 5.4;
  for (const portal of tunnels) {
    const start = Math.min(portal.startM, portal.endM);
    const end = Math.max(portal.startM, portal.endM);
    const indices: number[] = [];
    for (let i = 0; i < n; i++) if (cumulative[i] >= start && cumulative[i] <= end) indices.push(i);
    if (indices.length < 2) continue;
    const ringBase = builderVertexCount(tunnel);
    for (const i of indices) {
      const exposure = tunnelExposureAt(cumulative[i], tunnels);
      for (let k = 0; k <= ARCH_SEGMENTS; k++) {
        const u = k / ARCH_SEGMENTS;
        const angle = Math.PI * (1 - u); // left base -> crown -> right base
        const lateral = Math.cos(angle) * archRadius;
        const vertical = Math.sin(angle) * archHeight;
        const position = pointAt(i, lateral, Math.max(0, vertical));
        const radial = normalize({
          x: frames[i].right.x * Math.cos(angle) + frames[i].up.x * Math.sin(angle),
          y: frames[i].right.y * Math.cos(angle) + frames[i].up.y * Math.sin(angle),
          z: frames[i].right.z * Math.cos(angle) + frames[i].up.z * Math.sin(angle),
        });
        const inward = scale(radial, -1);
        pushVertex(tunnel, position, inward, u, cumulative[i] / 8, exposure);
      }
    }
    const ringSize = ARCH_SEGMENTS + 1;
    for (let r = 0; r < indices.length - 1; r++) {
      for (let k = 0; k < ARCH_SEGMENTS; k++) {
        const a = ringBase + r * ringSize + k;
        const b = a + 1;
        const c = a + ringSize;
        const d = c + 1;
        tunnel.indices.push(a, b, c, b, d, c);
      }
    }
    // Sodium-vapour crown light strip, emissive band facing down the road.
    const lightBase = builderVertexCount(tunnelLights);
    for (const i of indices) {
      const exposure = tunnelExposureAt(cumulative[i], tunnels);
      pushVertex(tunnelLights, pointAt(i, -0.22, archHeight - 0.15), { x: 0, y: -1, z: 0 }, 0, cumulative[i] / 6, exposure);
      pushVertex(tunnelLights, pointAt(i, 0.22, archHeight - 0.15), { x: 0, y: -1, z: 0 }, 1, cumulative[i] / 6, exposure);
    }
    for (let r = 0; r < indices.length - 1; r++) {
      const a = lightBase + r * 2;
      pushQuad(tunnelLights, a, a + 1, a + 2, a + 3);
    }
  }

  // Concatenate sub-meshes, offsetting indices.
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const exposure: number[] = [];
  const indicesOut: number[] = [];
  const append = (builder: MeshBuilder): MeshGroup => {
    const vertexOffset = positions.length / 3;
    const indexStart = indicesOut.length;
    positions.push(...builder.positions);
    normals.push(...builder.normals);
    uvs.push(...builder.uvs);
    exposure.push(...builder.exposure);
    for (const index of builder.indices) indicesOut.push(index + vertexOffset);
    return { start: indexStart, count: builder.indices.length };
  };
  const gSurface = append(surface);
  const gMarkings = append(markings);
  const gRumble = append(rumble);
  const gGuardrail = append(guardrail);
  const gTunnel = append(tunnel);
  const gTunnelLights = append(tunnelLights);

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    exposure: Float32Array.from(exposure),
    indices: Uint32Array.from(indicesOut),
    groups: {
      surface: gSurface,
      laneMarkings: gMarkings,
      rumble: gRumble,
      guardrail: gGuardrail,
      tunnel: gTunnel,
      tunnelLights: gTunnelLights,
    },
    vertexCount: positions.length / 3,
    triangleCount: indicesOut.length / 3,
  };
}
