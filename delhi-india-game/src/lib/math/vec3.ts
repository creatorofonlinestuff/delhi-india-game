/**
 * Minimal 3-vector algebra shared by the world, graphics and simulation
 * modules. Pure functions over immutable plain objects: no classes, no Three.js
 * dependency, so it is safe to import from both CPU math and shader builders.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function v3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function addV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.x + b.x, a.y + b.y, a.z + b.z);
}

export function subV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function scaleV3(a: Vec3, k: number): Vec3 {
  return v3(a.x * k, a.y * k, a.z * k);
}

export function dotV3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

export function lengthV3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalizeV3(a: Vec3): Vec3 {
  const len = lengthV3(a);
  return len > 1e-12 ? scaleV3(a, 1 / len) : v3(0, 1, 0);
}

export function lerpV3(a: Vec3, b: Vec3, t: number): Vec3 {
  return v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
