/**
 * 64-bit procedural seeds and the compact route packet.
 *
 * Every world layer (terrain, spline, sky, asphalt, foliage) is a pure function
 * of the 64-bit seed carried here, so a whole expedition route travels as a
 * sub-2 KB binary blob instead of baked geometry. Coordinates are quantised to
 * 0.25 m and delta-encoded as zigzag varints; the payload ends with a FNV-1a
 * checksum so a truncated packet is rejected instead of silently reshaping the
 * world.
 */

const PACKET_MAGIC = 0x4952; // "IR"
const PACKET_VERSION = 1;
const PACKET_HEADER_BYTES = 2 + 1 + 8 + 1 + 1 + 2 + 4; // magic, ver, seed, biome, weather, count, checksum
const QUANTUM_M = 0.25;
const MAX_POINTS = 240;
const MASK64 = 0xffffffffffffffffn;

export interface RouteSeedPoint {
  x: number;
  y: number;
  z: number;
}

export interface RouteSeedPacket {
  seed: bigint;
  biome: number;
  weather: number;
  points: RouteSeedPoint[];
}

export interface SplitMix64 {
  /** Next raw 64-bit word. */
  next(): bigint;
  /** Uniform float in [0, 1) built from the top 53 bits. */
  nextFloat(): number;
  /** Uniform integer in [0, bound). */
  nextInt(bound: number): number;
  /** Fork a child stream that cannot collide with the parent. */
  fork(): SplitMix64;
}

/** SplitMix64: the standard 64-bit counter-based generator. */
export function splitmix64(seed: bigint): SplitMix64 {
  let state = seed & MASK64;
  const next = (): bigint => {
    state = (state + 0x9e3779b97f4a7c15n) & MASK64;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return (z ^ (z >> 31n)) & MASK64;
  };
  return {
    next,
    nextFloat() {
      return Number(next() >> 11n) / 9007199254740992; // 2^53
    },
    nextInt(bound: number) {
      const b = Math.max(1, Math.floor(bound));
      return Math.floor(this.nextFloat() * b);
    },
    fork() {
      return splitmix64(next());
    },
  };
}

/** Stable FNV-1a 64-bit hash for names, route ids and save keys. */
export function hash64(text: string): bigint {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & MASK64;
  }
  return hash;
}

export function seedToHex(seed: bigint): string {
  return (seed & MASK64).toString(16).padStart(16, '0');
}

export function seedFromHex(hex: string): bigint {
  const parsed = BigInt(`0x${hex.replace(/[^0-9a-f]/gi, '') || '0'}`);
  return parsed & MASK64;
}

function fnv1a32(bytes: Uint8Array, end = bytes.length): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < end; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

class ByteWriter {
  private readonly bytes: number[] = [];
  byte(value: number): void {
    this.bytes.push(value & 0xff);
  }
  u16(value: number): void {
    this.byte(value);
    this.byte(value >>> 8);
  }
  u32(value: number): void {
    this.byte(value);
    this.byte(value >>> 8);
    this.byte(value >>> 16);
    this.byte(value >>> 24);
  }
  u64(value: bigint): void {
    let v = value & MASK64;
    for (let i = 0; i < 8; i++) {
      this.byte(Number(v & 0xffn));
      v >>= 8n;
    }
  }
  varint(value: number): void {
    let v = value >>> 0;
    while (v >= 0x80) {
      this.byte((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    this.byte(v);
  }
  take(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

class ByteReader {
  private offset = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get remaining(): number {
    return this.bytes.length - this.offset;
  }
  byte(): number {
    if (this.offset >= this.bytes.length) throw new RangeError('Truncated route packet');
    return this.bytes[this.offset++];
  }
  u16(): number {
    return this.byte() | (this.byte() << 8);
  }
  u32(): number {
    return (
      (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0
    );
  }
  u64(): bigint {
    let value = 0n;
    for (let i = 0; i < 8; i++) value |= BigInt(this.byte()) << BigInt(i * 8);
    return value;
  }
  varint(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
      if (shift > 35) throw new RangeError('Varint too long');
    }
  }
}

export function zigzag32(value: number): number {
  return value >= 0 ? value * 2 : -value * 2 - 1;
}

export function unzigzag32(value: number): number {
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

/** Serialises a route as seed + quantised polyline. Always < 2 KB for ≤ 240 points. */
export function packRouteSeedPacket(packet: RouteSeedPacket): Uint8Array {
  const points = packet.points.slice(0, MAX_POINTS);
  const body = new ByteWriter();
  body.u64(packet.seed);
  body.byte(packet.biome);
  body.byte(packet.weather);
  body.u16(points.length);
  let px = 0;
  let py = 0;
  let pz = 0;
  for (const point of points) {
    const qx = Math.round(point.x / QUANTUM_M);
    const qy = Math.round(point.y / QUANTUM_M);
    const qz = Math.round(point.z / QUANTUM_M);
    body.varint(zigzag32(qx - px));
    body.varint(zigzag32(qy - py));
    body.varint(zigzag32(qz - pz));
    px = qx;
    py = qy;
    pz = qz;
  }
  const payload = body.take();
  const out = new Uint8Array(PACKET_HEADER_BYTES + payload.length);
  const view = new DataView(out.buffer);
  out[0] = PACKET_MAGIC & 0xff;
  out[1] = PACKET_MAGIC >>> 8;
  out[2] = PACKET_VERSION;
  // checksum is written last; seed & body start after magic+version
  out.set(payload, 3);
  view.setUint32(out.length - 4, fnv1a32(out, out.length - 4), true);
  return out;
}

export function unpackRouteSeedPacket(bytes: Uint8Array): RouteSeedPacket {
  if (bytes.length < PACKET_HEADER_BYTES) throw new RangeError('Route packet too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = bytes[0] | (bytes[1] << 8);
  if (magic !== PACKET_MAGIC) throw new RangeError('Bad route packet magic');
  if (bytes[2] !== PACKET_VERSION) throw new RangeError(`Unsupported route packet version ${bytes[2]}`);
  const expected = view.getUint32(bytes.length - 4, true);
  if (fnv1a32(bytes, bytes.length - 4) !== expected) {
    throw new RangeError('Route packet checksum mismatch');
  }
  const reader = new ByteReader(bytes.subarray(3, bytes.length - 4));
  const seed = reader.u64();
  const biome = reader.byte();
  const weather = reader.byte();
  const count = reader.u16();
  const points: RouteSeedPoint[] = [];
  let px = 0;
  let py = 0;
  let pz = 0;
  for (let i = 0; i < count; i++) {
    px += unzigzag32(reader.varint());
    py += unzigzag32(reader.varint());
    pz += unzigzag32(reader.varint());
    points.push({ x: px * QUANTUM_M, y: py * QUANTUM_M, z: pz * QUANTUM_M });
  }
  return { seed, biome, weather, points };
}

export const ROUTE_PACKET_LIMIT_BYTES = 2048;
export const ROUTE_PACKET_MAX_POINTS = MAX_POINTS;
