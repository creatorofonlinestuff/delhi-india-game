import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(new URL('../../python/analytics.py', import.meta.url));
export const ANALYTICS_BRIDGE_TIMEOUT_MS = 245;

export interface DrivingAnalyticsInput {
  distanceKm?: number;
  totalDistanceKm?: number;
  clashes?: Array<{ kind?: string; severity?: number }>;
  reasoningClaims?: Array<{ fallacyTags?: string[] }>;
  telemetry?: {
    collisionCount?: number;
    nearMissCount?: number;
    speedingSeconds?: number;
  };
}

export interface DrivingAnalyticsSummary {
  progress: {
    distanceKm: number;
    totalDistanceKm: number;
    percent: number | null;
    milestonesReachedPct: number[];
    nextMilestonePct: number | null;
  };
  clashes: { count: number; weightedSeverity: number; byType: Record<string, number> };
  fallacies: { claimsEvaluated: number; taggedClaims: number; ratePct: number | null; byType: Record<string, number> };
  driving: { collisionCount: number | null; nearMissCount: number | null; speedingSeconds: number | null; riskScore: number };
  source: 'python' | 'fallback';
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function fallbackAnalytics(input: DrivingAnalyticsInput = {}): DrivingAnalyticsSummary {
  const distanceKm = safeNumber(input.distanceKm);
  const totalDistanceKm = safeNumber(input.totalDistanceKm);
  const percent = totalDistanceKm > 0 ? Math.min(100, distanceKm / totalDistanceKm * 100) : null;
  const milestones = [10, 25, 50, 75, 90, 100];
  const claims = Array.isArray(input.reasoningClaims) ? input.reasoningClaims : [];
  const tagged = claims.filter((claim) => Array.isArray(claim?.fallacyTags) && claim.fallacyTags.length > 0).length;
  const collisions = typeof input.telemetry?.collisionCount === 'number' && Number.isFinite(input.telemetry.collisionCount)
    ? Math.max(0, Math.round(input.telemetry.collisionCount)) : null;
  const nearMisses = typeof input.telemetry?.nearMissCount === 'number' && Number.isFinite(input.telemetry.nearMissCount)
    ? Math.max(0, Math.round(input.telemetry.nearMissCount)) : null;
  const speedingSeconds = typeof input.telemetry?.speedingSeconds === 'number' && Number.isFinite(input.telemetry.speedingSeconds)
    ? Math.max(0, input.telemetry.speedingSeconds) : null;
  const clashes = Array.isArray(input.clashes) ? input.clashes : [];
  return {
    progress: {
      distanceKm: Number(distanceKm.toFixed(2)),
      totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
      percent: percent === null ? null : Number(percent.toFixed(1)),
      milestonesReachedPct: milestones.filter((point) => percent !== null && percent >= point),
      nextMilestonePct: milestones.find((point) => percent === null || percent < point) ?? null,
    },
    clashes: { count: clashes.length, weightedSeverity: clashes.reduce((sum, item) => sum + Math.min(1, safeNumber(item?.severity)), 0), byType: {} },
    fallacies: { claimsEvaluated: claims.length, taggedClaims: tagged, ratePct: claims.length ? Number((tagged / claims.length * 100).toFixed(1)) : null, byType: {} },
    driving: {
      collisionCount: collisions,
      nearMissCount: nearMisses,
      speedingSeconds: speedingSeconds === null ? null : Number(speedingSeconds.toFixed(1)),
      riskScore: Math.min(100, (collisions ?? 0) * 28 + (nearMisses ?? 0) * 12 + Math.min(40, (speedingSeconds ?? 0) * 0.4)),
    },
    source: 'fallback',
  };
}

function sanitizeInput(input: DrivingAnalyticsInput): DrivingAnalyticsInput {
  const rawClashes = Array.isArray(input.clashes) ? input.clashes : [];
  const rawClaims = Array.isArray(input.reasoningClaims) ? input.reasoningClaims : [];
  return {
    distanceKm: safeNumber(input.distanceKm),
    totalDistanceKm: safeNumber(input.totalDistanceKm),
    clashes: rawClashes.slice(-64).map((item) => {
      const clash = item && typeof item === 'object' ? item : {};
      return { kind: String(clash.kind ?? 'traffic_conflict').slice(0, 40), severity: Math.min(1, safeNumber(clash.severity)) };
    }),
    reasoningClaims: rawClaims.slice(-64).map((claim) => {
      const record = claim && typeof claim === 'object' ? claim : {};
      const tags = Array.isArray(record.fallacyTags) ? record.fallacyTags : [];
      return { fallacyTags: tags.slice(0, 12).map((tag) => String(tag).slice(0, 40)) };
    }),
    telemetry: {
      ...(input.telemetry?.collisionCount !== undefined ? { collisionCount: safeNumber(input.telemetry.collisionCount) } : {}),
      ...(input.telemetry?.nearMissCount !== undefined ? { nearMissCount: safeNumber(input.telemetry.nearMissCount) } : {}),
      ...(input.telemetry?.speedingSeconds !== undefined ? { speedingSeconds: safeNumber(input.telemetry.speedingSeconds) } : {}),
    },
  };
}

/** One-shot stdlib worker. Its hard deadline is below 300ms; failures return local metrics. */
export function analyzeDrivingSession(input: DrivingAnalyticsInput): Promise<DrivingAnalyticsSummary> {
  const clean = sanitizeInput(input);
  return new Promise((resolve) => {
    let settled = false;
    let output = '';
    const fallback = () => finish({ ...fallbackAnalytics(clean), source: 'fallback' });
    const finish = (value: DrivingAnalyticsSummary) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const executable = process.env.PYTHON_EXECUTABLE?.trim() || (process.platform === 'win32' ? 'python' : 'python3');
    const child = spawn(executable, [path.resolve(SCRIPT_PATH)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      fallback();
    }, ANALYTICS_BRIDGE_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.length > 32_768) {
        child.kill();
        fallback();
      }
    });
    child.once('error', fallback);
    child.stdin.once('error', fallback);
    child.once('close', (code) => {
      if (code !== 0 || settled) return fallback();
      try {
        const parsed = JSON.parse(output) as Omit<DrivingAnalyticsSummary, 'source'>;
        if (!parsed.progress || !parsed.clashes || !parsed.fallacies || !parsed.driving) {
          return fallback();
        }
        finish({ ...parsed, source: 'python' });
      } catch {
        fallback();
      }
    });
    child.stdin.end(JSON.stringify(clean));
  });
}
