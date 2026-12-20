/**
 * Ghost-car time trial and telemetry replay comparator.
 *
 * A ghost lap is a distance-indexed trace of speed, braking, lateral g and tire
 * slip. The trace digest is committed with a Ristretto255 Pedersen commitment
 * (see telemetryCommitments.ts), so a shared ghost can be verified before it is
 * raced against. The comparator aligns player and ghost frames by distance and
 * reports cornering-speed, braking-point and tire-slip deltas.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import {
  bytesToHex,
  commitReplayDigest,
  verifyReplayCommitment,
} from './telemetryCommitments';

export type GhostSectorId =
  | 'parwanoo_dharampur_climb'
  | 'shimla_narkanda_summit'
  | 'solan_barog_descent';

export interface GhostSector {
  id: GhostSectorId;
  label: string;
  startLabel: string;
  endLabel: string;
  lengthM: number;
  averageGradePct: number;
}

export const GHOST_SECTORS: readonly GhostSector[] = [
  {
    id: 'parwanoo_dharampur_climb',
    label: 'Parwanoo → Dharampur Climb',
    startLabel: 'Timber Trail Gorge',
    endLabel: 'Dharampur NH-5 fork',
    lengthM: 4200,
    averageGradePct: 5.6,
  },
  {
    id: 'shimla_narkanda_summit',
    label: 'Shimla → Narkanda Summit',
    startLabel: 'Shimla Ridge',
    endLabel: 'Hatu foothill orchards',
    lengthM: 5200,
    averageGradePct: 4.2,
  },
  {
    id: 'solan_barog_descent',
    label: 'Solan → Barog Descent',
    startLabel: 'Solan brewery ridge',
    endLabel: 'Barog tunnel portal',
    lengthM: 3600,
    averageGradePct: -6.1,
  },
];

export function getGhostSector(id: GhostSectorId): GhostSector {
  const sector = GHOST_SECTORS.find((s) => s.id === id);
  if (!sector) throw new Error(`unknown ghost sector: ${id}`);
  return sector;
}

/** Maps the active road segment onto the closest benchmarked ghost sector. */
export function resolveGhostSectorForSegment(segmentId: string): GhostSectorId {
  if (/narkanda|shimla|solan|barog|kufri|theog/.test(segmentId)) {
    return 'shimla_narkanda_summit';
  }
  if (/rampur_bushahr|bushahr|sutlej|kinnaur/.test(segmentId)) {
    return 'solan_barog_descent';
  }
  return 'parwanoo_dharampur_climb';
}

export interface GhostFrame {
  tS: number;
  distanceM: number;
  speedKmh: number;
  /** 0..1 brake application. */
  brake: number;
  /** Signed lateral acceleration in g. */
  lateralG: number;
  /** 0..1 normalized tire slip. */
  tireSlip: number;
}

export interface GhostTrace {
  sectorId: GhostSectorId;
  frames: GhostFrame[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, dp = 3): number {
  const f = 10 ** dp;
  return Math.round(value * f) / f;
}

export function createEmptyGhostTrace(sectorId: GhostSectorId): GhostTrace {
  return { sectorId, frames: [] };
}

/** Immutable append that rejects non-monotonic distance/time and caps memory. */
export function appendGhostFrame(
  trace: GhostTrace,
  frame: GhostFrame,
  maxFrames = 8192
): GhostTrace {
  const last = trace.frames[trace.frames.length - 1];
  if (last && (frame.distanceM <= last.distanceM || frame.tS < last.tS)) return trace;
  const clean: GhostFrame = {
    tS: round(Math.max(0, frame.tS), 2),
    distanceM: round(Math.max(0, frame.distanceM), 2),
    speedKmh: round(clamp(frame.speedKmh, 0, 240), 2),
    brake: round(clamp(frame.brake, 0, 1), 3),
    lateralG: round(clamp(frame.lateralG, -3, 3), 3),
    tireSlip: round(clamp(frame.tireSlip, 0, 1), 3),
  };
  const frames = [...trace.frames, clean];
  if (frames.length > maxFrames) frames.splice(0, frames.length - maxFrames);
  return { ...trace, frames };
}

export function serializeGhostTrace(trace: GhostTrace): string {
  const body = trace.frames
    .map(
      (f) =>
        `${f.distanceM.toFixed(2)},${f.tS.toFixed(2)},${f.speedKmh.toFixed(2)},${f.brake.toFixed(3)},${f.lateralG.toFixed(3)},${f.tireSlip.toFixed(3)}`
    )
    .join(';');
  return `ghost-v1|${trace.sectorId}|${body}`;
}

export function digestGhostTrace(trace: GhostTrace): string {
  return bytesToHex(sha256(new TextEncoder().encode(serializeGhostTrace(trace))));
}

export interface GhostCommitmentRecord {
  sectorId: GhostSectorId;
  digestHex: string;
  commitmentHex: string;
  valueHex: string;
  blindingHex: string;
  frameCount: number;
}

/** Commit the canonical trace digest with a Ristretto255 Pedersen opening. */
export function createGhostCommitment(
  trace: GhostTrace,
  blindingHex?: string
): GhostCommitmentRecord {
  const digestHex = digestGhostTrace(trace);
  const commitment = commitReplayDigest(digestHex, blindingHex);
  return {
    sectorId: trace.sectorId,
    digestHex,
    commitmentHex: commitment.commitmentHex,
    valueHex: commitment.valueHex,
    blindingHex: commitment.blindingHex,
    frameCount: trace.frames.length,
  };
}

/** Verify digest integrity and the Ristretto255 commitment opening. */
export function verifyGhostTrace(
  trace: GhostTrace,
  record: GhostCommitmentRecord
): boolean {
  if (record.sectorId !== trace.sectorId) return false;
  if (record.frameCount !== trace.frames.length) return false;
  if (record.digestHex !== digestGhostTrace(trace)) return false;
  return verifyReplayCommitment({
    valueHex: record.valueHex,
    blindingHex: record.blindingHex,
    commitmentHex: record.commitmentHex,
  });
}

function sampleFrames(frames: readonly GhostFrame[], distanceM: number): GhostFrame | null {
  if (frames.length === 0) return null;
  if (distanceM <= frames[0].distanceM) return frames[0];
  const last = frames[frames.length - 1];
  if (distanceM >= last.distanceM) return last;
  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].distanceM <= distanceM) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1e-6, b.distanceM - a.distanceM);
  const t = (distanceM - a.distanceM) / span;
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    tS: mix(a.tS, b.tS),
    distanceM,
    speedKmh: mix(a.speedKmh, b.speedKmh),
    brake: mix(a.brake, b.brake),
    lateralG: mix(a.lateralG, b.lateralG),
    tireSlip: mix(a.tireSlip, b.tireSlip),
  };
}

export function sampleGhostTrace(trace: GhostTrace, distanceM: number): GhostFrame | null {
  return sampleFrames(trace.frames, distanceM);
}

export interface GhostSampleDelta {
  distanceM: number;
  playerSpeedKmh: number;
  ghostSpeedKmh: number;
  speedDeltaKmh: number;
  playerBrake: number;
  ghostBrake: number;
  brakeDelta: number;
  tireSlipDelta: number;
  lateralGDelta: number;
}

export interface GhostComparison {
  samples: GhostSampleDelta[];
  averageSpeedDeltaKmh: number;
  corneringSpeedDeltaKmh: number;
  /** Positive = player brakes later than the ghost. Null when either never brakes. */
  brakingPointDeltaM: number | null;
  tireSlipDelta: number;
  verdict: 'ahead' | 'behind' | 'even';
}

function firstBrakingDistance(frames: readonly GhostFrame[], threshold = 0.35): number | null {
  const hit = frames.find((f) => f.brake >= threshold);
  return hit ? hit.distanceM : null;
}

/**
 * Aligns player and ghost traces by distance and computes the telemetry deltas
 * shown in the side-by-side replay overlay.
 */
export function compareGhostTelemetry(
  playerFrames: readonly GhostFrame[],
  ghostTrace: GhostTrace,
  sampleStepM = 25
): GhostComparison {
  const ghostFrames = ghostTrace.frames;
  if (playerFrames.length < 2 || ghostFrames.length < 2) {
    return {
      samples: [],
      averageSpeedDeltaKmh: 0,
      corneringSpeedDeltaKmh: 0,
      brakingPointDeltaM: null,
      tireSlipDelta: 0,
      verdict: 'even',
    };
  }
  const endM = Math.min(
    playerFrames[playerFrames.length - 1].distanceM,
    ghostFrames[ghostFrames.length - 1].distanceM
  );
  const samples: GhostSampleDelta[] = [];
  for (let d = 0; d <= endM; d += Math.max(5, sampleStepM)) {
    const p = sampleFrames(playerFrames, d);
    const g = sampleFrames(ghostFrames, d);
    if (!p || !g) continue;
    samples.push({
      distanceM: d,
      playerSpeedKmh: round(p.speedKmh, 2),
      ghostSpeedKmh: round(g.speedKmh, 2),
      speedDeltaKmh: round(p.speedKmh - g.speedKmh, 2),
      playerBrake: round(p.brake, 3),
      ghostBrake: round(g.brake, 3),
      brakeDelta: round(p.brake - g.brake, 3),
      tireSlipDelta: round(p.tireSlip - g.tireSlip, 3),
      lateralGDelta: round(p.lateralG - g.lateralG, 3),
    });
  }
  if (samples.length === 0) {
    return {
      samples,
      averageSpeedDeltaKmh: 0,
      corneringSpeedDeltaKmh: 0,
      brakingPointDeltaM: null,
      tireSlipDelta: 0,
      verdict: 'even',
    };
  }
  const averageSpeedDeltaKmh = round(
    samples.reduce((sum, s) => sum + s.speedDeltaKmh, 0) / samples.length,
    2
  );
  const cornerSamples = samples.filter(
    (s) => Math.abs(s.lateralGDelta) > 0.05 || Math.abs(s.playerSpeedKmh - s.ghostSpeedKmh) > 0
  );
  const corneringSpeedDeltaKmh = round(
    cornerSamples.length
      ? cornerSamples.reduce((sum, s) => sum + s.speedDeltaKmh, 0) / cornerSamples.length
      : 0,
    2
  );
  const playerBrake = firstBrakingDistance(playerFrames);
  const ghostBrake = firstBrakingDistance(ghostFrames);
  const brakingPointDeltaM =
    playerBrake !== null && ghostBrake !== null ? round(playerBrake - ghostBrake, 1) : null;
  const tireSlipDelta = round(
    samples.reduce((sum, s) => sum + s.tireSlipDelta, 0) / samples.length,
    3
  );
  const verdict =
    averageSpeedDeltaKmh > 0.5 ? 'ahead' : averageSpeedDeltaKmh < -0.5 ? 'behind' : 'even';
  return {
    samples,
    averageSpeedDeltaKmh,
    corneringSpeedDeltaKmh,
    brakingPointDeltaM,
    tireSlipDelta,
    verdict,
  };
}

/**
 * Deterministic reference ghost used when no recorded lap is loaded: a smooth
 * speed profile driven by pseudo-curvature, grade and braking envelopes.
 */
export function buildReferenceGhostTrace(
  sector: GhostSector,
  stepM = 20
): GhostTrace {
  let trace = createEmptyGhostTrace(sector.id);
  const gradePenalty = Math.max(-8, Math.min(9, sector.averageGradePct)) * -0.55;
  const baseSpeed = 62 + gradePenalty;
  let t = 0;
  for (let d = 0; d <= sector.lengthM; d += Math.max(5, stepM)) {
    const curve = Math.abs(Math.sin(d / 137) * 0.65 + Math.sin(d / 61) * 0.35);
    const speed = clamp(
      baseSpeed - curve * 21 + Math.sin(d / 320) * 5,
      26,
      92
    );
    const brake = clamp((66 - speed) / 30, 0, 0.85);
    const lateralG = curve * (speed / 90) * 1.15 - brake * 0.4;
    const tireSlip = clamp(0.08 + curve * 0.22 + brake * 0.28, 0, 0.9);
    t += Math.max(5, stepM) / Math.max(5, speed / 3.6);
    trace = appendGhostFrame(trace, {
      tS: t,
      distanceM: d,
      speedKmh: speed,
      brake,
      lateralG,
      tireSlip,
    });
  }
  return trace;
}
