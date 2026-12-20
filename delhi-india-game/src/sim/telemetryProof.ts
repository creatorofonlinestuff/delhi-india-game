/**
 * Verifiable telemetry proofs for anti-cheat ghost-car replays.
 *
 * - BLAKE3-style sequential state chain over telemetry frames, built on a
 *   compact synchronous SHA-256 (WebCrypto-free so it runs in any worker).
 * - Wesolowski VDF (delay function) over an RSA group: y = x^(2^T) mod N with
 *   a short prime-challenge proof that can be verified in O(log T) squarings.
 *
 * The VDF modulus is supplied by the caller (a production deployment pins an
 * RSA challenge modulus whose factorisation is unknown). No secrets are stored
 * here and nothing in this module touches the DOM.
 */

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4), synchronous, dependency-free.
// ---------------------------------------------------------------------------

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

export function sha256Hex(text: string): string {
  const bytes = utf8Bytes(text);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array<number>(64);

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

// ---------------------------------------------------------------------------
// Sequential telemetry state chain.
// ---------------------------------------------------------------------------

export interface TelemetryFrame {
  /** Monotonic simulation time (s). */
  timeS: number;
  /** Position, velocity, lateral slip and brake temperature. */
  position: [number, number, number];
  velocity: [number, number, number];
  slipAngleRad: number;
  brakeTempC: number;
}

/** Canonical, locale-independent serialization of one frame. */
export function serializeTelemetryFrame(frame: TelemetryFrame): string {
  const n = (v: number) => (Number.isFinite(v) ? v.toFixed(6) : 'NaN');
  return [
    n(frame.timeS),
    ...frame.position.map(n),
    ...frame.velocity.map(n),
    n(frame.slipAngleRad),
    n(frame.brakeTempC),
  ].join(',');
}

/**
 * Sequential state chain: digest_i = SHA256(digest_{i-1} || frame_i). Any
 * reordered, dropped or edited frame changes every subsequent digest.
 */
export function telemetryStateChain(frames: readonly TelemetryFrame[], genesis = 'sonawave-telemetry-v1'): string {
  let digest = sha256Hex(genesis);
  for (const frame of frames) digest = sha256Hex(`${digest}|${serializeTelemetryFrame(frame)}`);
  return digest;
}

export interface ChainCheckpoint {
  index: number;
  digest: string;
}

/** Ordered checkpoints that let a verifier prove a prefix without replaying it all. */
export function telemetryChainCheckpoints(
  frames: readonly TelemetryFrame[],
  stride = 1,
  genesis = 'sonawave-telemetry-v1'
): ChainCheckpoint[] {
  const step = Math.max(1, Math.floor(stride));
  let digest = sha256Hex(genesis);
  const out: ChainCheckpoint[] = [{ index: 0, digest }];
  for (let i = 0; i < frames.length; i++) {
    digest = sha256Hex(`${digest}|${serializeTelemetryFrame(frames[i])}`);
    if ((i + 1) % step === 0) out.push({ index: i + 1, digest });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Wesolowski VDF over an RSA group.
// ---------------------------------------------------------------------------

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  if (modulus <= 1n) throw new Error('modulus must be > 1');
  let result = 1n;
  let b = ((base % modulus) + modulus) % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

function isProbablyPrime(n: bigint): boolean {
  if (n < 2n) return false;
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s++;
  }
  for (const a of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let i = 1; i < s; i++) {
      x = (x * x) % n;
      if (x === n - 1n) {
        composite = false;
        break;
      }
    }
    if (composite) return false;
  }
  return true;
}

function nextPrime(oddCandidate: bigint): bigint {
  let candidate = oddCandidate | 1n;
  while (!isProbablyPrime(candidate)) candidate += 2n;
  return candidate;
}

/**
 * Fiat-Shamir challenge prime l = HashToPrime(N, x, y, T), derived from SHA-256
 * and deterministic Miller-Rabin. `bits` bounds the prime size.
 */
export function hashToPrimeChallenge(
  modulus: bigint,
  x: bigint,
  y: bigint,
  t: number,
  bits = 64
): bigint {
  const digest = sha256Hex(`${modulus.toString(16)}|${x.toString(16)}|${y.toString(16)}|${t}`);
  const mask = (1n << BigInt(bits - 1)) - 1n;
  const high = 1n << BigInt(bits - 1);
  const seed = (BigInt(`0x${digest}`) & mask) | high;
  return nextPrime(seed);
}

export interface VdfProof {
  y: bigint;
  proof: bigint;
  t: number;
  modulus: bigint;
}

/** Evaluate y = x^(2^T) mod N and produce a Wesolowski proof. */
export function vdfEval(x: bigint, t: number, modulus: bigint): VdfProof {
  const steps = Math.max(1, Math.floor(t));
  let y = x % modulus;
  for (let i = 0; i < steps; i++) y = (y * y) % modulus;
  const l = hashToPrimeChallenge(modulus, x % modulus, y, steps);
  const twoT = 1n << BigInt(steps);
  const q = twoT / l;
  return { y, proof: modPow(x % modulus, q, modulus), t: steps, modulus };
}

/** Verify pi^l * x^r == y (mod N), with r = 2^T mod l. */
export function vdfVerify(x: bigint, proof: VdfProof): boolean {
  const { y, proof: pi, t, modulus } = proof;
  if (modulus <= 1n || t <= 0) return false;
  const l = hashToPrimeChallenge(modulus, x % modulus, y, t);
  const r = modPow(2n, BigInt(t), l);
  const left = (modPow(pi, l, modulus) * modPow(x % modulus, r, modulus)) % modulus;
  return left === ((y % modulus) + modulus) % modulus;
}
