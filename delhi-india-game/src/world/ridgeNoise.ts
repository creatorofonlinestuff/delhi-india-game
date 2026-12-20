/**
 * Deterministic ridged multifractal noise (1D for horizon silhouettes, 2D for
 * terrain detail). Ridges are built from `1 - |2n - 1|`, squared and weighted by
 * the previous octave so crests stay sharp while valleys remain smooth.
 */

function fract(v: number): number {
  return v - Math.floor(v);
}

function hash1D(i: number, seed: number): number {
  return fract(Math.sin(i * 127.1 + seed * 311.7) * 43758.5453123);
}

function hash2D(ix: number, iz: number, seed: number): number {
  return fract(Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123);
}

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise1D(t: number, seed = 0): number {
  const i = Math.floor(t);
  const f = t - i;
  const a = hash1D(i, seed);
  const b = hash1D(i + 1, seed);
  return a + (b - a) * smoothstep01(f);
}

export function valueNoise2D(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = smoothstep01(fx);
  const uz = smoothstep01(fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function ridgedMultifractal1D(t: number, octaves = 5, seed = 0): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  let weight = 1;
  for (let octave = 0; octave < octaves; octave++) {
    const n = valueNoise1D(t * frequency, seed + octave * 131);
    let ridge = 1 - Math.abs(n * 2 - 1);
    ridge *= ridge;
    ridge *= weight;
    weight = Math.min(1, Math.max(0.16, ridge * 1.8));
    sum += ridge * amplitude;
    norm += amplitude;
    frequency *= 2.07;
    amplitude *= 0.52;
  }
  return norm > 0 ? sum / norm : 0;
}

export function ridgedMultifractal2D(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  let weight = 1;
  for (let octave = 0; octave < octaves; octave++) {
    const n = valueNoise2D(x * frequency, z * frequency, seed + octave * 97);
    let ridge = 1 - Math.abs(n * 2 - 1);
    ridge *= ridge;
    ridge *= weight;
    weight = Math.min(1, Math.max(0.16, ridge * 1.8));
    sum += ridge * amplitude;
    norm += amplitude;
    frequency *= 2.04;
    amplitude *= 0.5;
  }
  return norm > 0 ? sum / norm : 0;
}
