/**
 * C² junction transitions for the Pan-North mesh.
 *
 * Each shared city node carries one canonical tangent line (doubled-angle
 * circular mean of its incident links) and zero curvature. Edges leaving the
 * node use a quintic Hermite in arc length, so position, tangent and curvature
 * all match across the node: the transition is a pair of Euler-spiral-like
 * curvature ramps (clothoid in, clothoid out) rather than a hard kink.
 */

export type Vec2 = readonly [number, number];

export interface JunctionFrame {
  /** Unit tangent line at the node (orientation is chosen per edge). */
  tangent: Vec2;
  /** Signed curvature in 1/world-unit; zero keeps both sides C² matched. */
  curvature: number;
}

export const JUNCTION_TANGENT_SCALE = 0.62;

/** Dominant tangent line through a node from its incident link directions. */
export function junctionTangentLine(node: Vec2, neighbors: readonly Vec2[]): Vec2 {
  let sumCos = 0;
  let sumSin = 0;
  for (const neighbor of neighbors) {
    const dx = neighbor[0] - node[0];
    const dz = neighbor[1] - node[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) continue;
    const ux = dx / len;
    const uz = dz / len;
    sumCos += ux * ux - uz * uz;
    sumSin += 2 * ux * uz;
  }
  if (Math.hypot(sumCos, sumSin) < 1e-9) {
    const unit = (p: Vec2): Vec2 => {
      const dx = p[0] - node[0];
      const dz = p[1] - node[1];
      const len = Math.hypot(dx, dz) || 1;
      return [dx / len, dz / len];
    };
    const u1 = neighbors[0] ? unit(neighbors[0]) : ([0, -1] as Vec2);
    const u2 = neighbors[1] ? unit(neighbors[1]) : null;
    if (u2) {
      const dx = u2[0] - u1[0];
      const dz = u2[1] - u1[1];
      const len = Math.hypot(dx, dz);
      if (len > 1e-9) return [dx / len, dz / len];
    }
    return u1;
  }
  const angle = 0.5 * Math.atan2(sumSin, sumCos);
  return [Math.cos(angle), Math.sin(angle)];
}

/** Per-edge orientation of the shared tangent line, following travel direction. */
export function orientJunctionTangent(tangent: Vec2, p0: Vec2, p1: Vec2): Vec2 {
  const chordX = p1[0] - p0[0];
  const chordZ = p1[1] - p0[1];
  const dot = tangent[0] * chordX + tangent[1] * chordZ;
  const sign = dot < 0 ? -1 : 1;
  return [tangent[0] * sign * JUNCTION_TANGENT_SCALE, tangent[1] * sign * JUNCTION_TANGENT_SCALE];
}

export interface QuinticHermiteInput {
  p0: Vec2;
  p1: Vec2;
  /** dP/ds at the start (arc-length parameter). */
  t0: Vec2;
  /** dP/ds at the end. */
  t1: Vec2;
  /** d²P/ds² at the start. */
  k0: Vec2;
  /** d²P/ds² at the end. */
  k1: Vec2;
  /** Chord length used to scale the arc-length parameter. */
  length: number;
  /** Normalised parameter in [0, 1]. */
  u: number;
}

export function quinticHermitePoint(input: QuinticHermiteInput): [number, number] {
  const { p0, p1, t0, t1, k0, k1, u } = input;
  const l = Math.max(1e-9, input.length);
  const u2 = u * u;
  const u3 = u2 * u;
  const u4 = u3 * u;
  const u5 = u4 * u;
  const h0 = 1 - 10 * u3 + 15 * u4 - 6 * u5;
  const h1 = u - 6 * u3 + 8 * u4 - 3 * u5;
  const h2 = 0.5 * u2 - 1.5 * u3 + 1.5 * u4 - 0.5 * u5;
  const h3 = 0.5 * u3 - u4 + 0.5 * u5;
  const h4 = -4 * u3 + 7 * u4 - 3 * u5;
  const h5 = 10 * u3 - 15 * u4 + 6 * u5;
  return [
    h0 * p0[0] + h1 * l * t0[0] + h2 * l * l * k0[0] + h3 * l * l * k1[0] + h4 * l * t1[0] + h5 * p1[0],
    h0 * p0[1] + h1 * l * t0[1] + h2 * l * l * k0[1] + h3 * l * l * k1[1] + h4 * l * t1[1] + h5 * p1[1],
  ];
}

/** First derivative with respect to the normalised parameter u. */
export function quinticHermiteDerivative(input: QuinticHermiteInput): [number, number] {
  const { p0, p1, t0, t1, k0, k1, u } = input;
  const l = Math.max(1e-9, input.length);
  const u2 = u * u;
  const u3 = u2 * u;
  const u4 = u3 * u;
  const d0 = -30 * u2 + 60 * u3 - 30 * u4;
  const d1 = 1 - 18 * u2 + 32 * u3 - 15 * u4;
  const d2 = u - 4.5 * u2 + 6 * u3 - 2.5 * u4;
  const d3 = 1.5 * u2 - 4 * u3 + 2.5 * u4;
  const d4 = -12 * u2 + 28 * u3 - 15 * u4;
  const d5 = 30 * u2 - 60 * u3 + 30 * u4;
  return [
    d0 * p0[0] + d1 * l * t0[0] + d2 * l * l * k0[0] + d3 * l * l * k1[0] + d4 * l * t1[0] + d5 * p1[0],
    d0 * p0[1] + d1 * l * t0[1] + d2 * l * l * k0[1] + d3 * l * l * k1[1] + d4 * l * t1[1] + d5 * p1[1],
  ];
}

/** Second derivative with respect to the normalised parameter u. */
export function quinticHermiteSecondDerivative(input: QuinticHermiteInput): [number, number] {
  const { p0, p1, t0, t1, k0, k1, u } = input;
  const l = Math.max(1e-9, input.length);
  const u2 = u * u;
  const u3 = u2 * u;
  const s0 = -60 * u + 180 * u2 - 120 * u3;
  const s1 = -36 * u + 96 * u2 - 60 * u3;
  const s2 = 1 - 9 * u + 18 * u2 - 10 * u3;
  const s3 = 3 * u - 12 * u2 + 10 * u3;
  const s4 = -24 * u + 84 * u2 - 60 * u3;
  const s5 = 60 * u - 180 * u2 + 120 * u3;
  return [
    s0 * p0[0] + s1 * l * t0[0] + s2 * l * l * k0[0] + s3 * l * l * k1[0] + s4 * l * t1[0] + s5 * p1[0],
    s0 * p0[1] + s1 * l * t0[1] + s2 * l * l * k0[1] + s3 * l * l * k1[1] + s4 * l * t1[1] + s5 * p1[1],
  ];
}

/** Heading (radians, atan2(dz, dx)) of a 2D polyline near one of its ends. */
export function polylineEndHeading(points: readonly Vec2[], atStart: boolean, span = 3): number {
  if (points.length < 2) return 0;
  const count = Math.min(span, points.length - 1);
  if (atStart) {
    const a = points[0];
    const b = points[count];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
  const a = points[points.length - 1 - count];
  const b = points[points.length - 1];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

export function angleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
