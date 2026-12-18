import test from 'node:test';
import assert from 'node:assert/strict';
import { ANALYTICS_BRIDGE_TIMEOUT_MS, analyzeDrivingSession, fallbackAnalytics } from './analyticsBridge';

test('Python JSON bridge returns trip progress, clashes, and fallacy metrics under its 300ms timeout contract', async () => {
  assert.ok(ANALYTICS_BRIDGE_TIMEOUT_MS < 300);
  const result = await analyzeDrivingSession({
    distanceKm: 50,
    totalDistanceKm: 200,
    clashes: [{ kind: 'traffic', severity: 0.5 }],
    reasoningClaims: [{ fallacyTags: ['false_dilemma'] }],
  });
  assert.equal(result.progress.percent, 25);
  assert.equal(result.clashes.count, 1);
  assert.equal(result.fallacies.taggedClaims, 1);
});

test('fallback analytics still tracks progress when Python is unavailable', () => {
  const result = fallbackAnalytics({ distanceKm: 30, totalDistanceKm: 60 });
  assert.equal(result.progress.percent, 50);
  assert.equal(result.source, 'fallback');
});
