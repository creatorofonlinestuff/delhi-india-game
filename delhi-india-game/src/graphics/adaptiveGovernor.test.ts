import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AdaptiveFrameGovernor,
  classifyHardware,
  formatFpsPill,
  modeToTier,
  probeHardwareCapabilities,
  QUALITY_MODE_OPTIONS,
  TIER_BUDGETS,
  TIER_LABELS,
  type QualityTier,
} from './adaptiveGovernor';

function feed(governor: AdaptiveFrameGovernor, frameMs: number, frames: number) {
  let last = governor.snapshot();
  for (let i = 0; i < frames; i++) last = governor.sample(frameMs);
  return last;
}

describe('adaptive PID frame-rate governor', () => {
  it('classifies software GL as Featherweight', () => {
    const probe = classifyHardware({
      renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
      hardwareConcurrency: 16,
      deviceMemoryGb: 16,
    });
    assert.equal(probe.tier, 1);
    assert.equal(probe.label, 'Featherweight');
    assert.ok(probe.isSoftwareGl);
    assert.ok(probe.reasons.includes('software WebGL renderer'));
  });

  it('classifies a dedicated GPU as Ultra and an iGPU as Balanced', () => {
    const ultra = classifyHardware({
      renderer: 'ANGLE (NVIDIA GeForce RTX 4070 Direct3D11)',
      hardwareConcurrency: 16,
      deviceMemoryGb: 16,
    });
    assert.equal(ultra.tier, 3);
    const balanced = classifyHardware({
      renderer: 'ANGLE (Intel(R) UHD Graphics 620 Direct3D11)',
      hardwareConcurrency: 8,
      deviceMemoryGb: 8,
    });
    assert.equal(balanced.tier, 2);
  });

  it('keeps tier budgets monotone', () => {
    const tiers: QualityTier[] = [1, 2, 3];
    for (let i = 1; i < tiers.length; i++) {
      const low = TIER_BUDGETS[tiers[i - 1]];
      const high = TIER_BUDGETS[tiers[i]];
      assert.ok(high.terrainDetail >= low.terrainDetail);
      assert.ok(high.foliageDensity >= low.foliageDensity);
      assert.ok(high.shaderOctaves >= low.shaderOctaves);
      assert.ok(high.rainParticles >= low.rainParticles);
      assert.ok(high.pixelRatioMax >= low.pixelRatioMax);
      assert.equal(TIER_LABELS[high.tier], high.label);
    }
  });

  it('never leaves the tier pixel-ratio bounds under adversarial frames', () => {
    const governor = new AdaptiveFrameGovernor({
      signals: { renderer: 'ANGLE (NVIDIA RTX 4090)', hardwareConcurrency: 32, deviceMemoryGb: 32 },
    });
    const frames = [5, 300, 12, 45, 8, 120, 16.7, 19, 6, 400];
    for (let i = 0; i < 300; i++) {
      const snapshot = governor.sample(frames[i % frames.length]);
      assert.ok(snapshot.pixelRatio >= TIER_BUDGETS[snapshot.tier].pixelRatioMin - 1e-9);
      assert.ok(snapshot.pixelRatio <= TIER_BUDGETS[snapshot.tier].pixelRatioMax + 1e-9);
      assert.ok(snapshot.detailScale >= 0.35 && snapshot.detailScale <= 1);
      assert.ok(Number.isFinite(snapshot.fps) && snapshot.fps > 0);
    }
  });

  it('scales down under sustained slow frames and back up when fast', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU', hardwareConcurrency: 8 } });
    const initial = governor.snapshot().pixelRatio;
    const slow = feed(governor, 30, 160);
    assert.ok(slow.pixelRatio < initial, `${slow.pixelRatio} should drop below ${initial}`);
    assert.equal(slow.downscaling, true);
    const fast = feed(governor, 7, 320);
    assert.ok(fast.pixelRatio > slow.pixelRatio, `${fast.pixelRatio} should recover from ${slow.pixelRatio}`);
    assert.equal(fast.upscaling, true);
  });

  it('stays quiet inside the 12-18 ms dead-band', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    feed(governor, 30, 80);
    const settled = governor.snapshot().pixelRatio;
    const steady = feed(governor, 15, 120);
    assert.ok(Math.abs(steady.pixelRatio - settled) < 0.02, `${settled} → ${steady.pixelRatio}`);
  });

  it('smooths frame time with an EMA', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    let snapshot = governor.snapshot();
    for (let i = 0; i < 120; i++) snapshot = governor.sample(40);
    assert.ok(Math.abs(snapshot.emaFrameMs - 40) < 0.5, `ema ${snapshot.emaFrameMs}`);
    assert.ok(Math.abs(snapshot.fps - 25) < 0.5);
  });

  it('forces a tier in manual mode and resets the integral', () => {
    const governor = new AdaptiveFrameGovernor({
      signals: { renderer: 'ANGLE (NVIDIA RTX 4090)', hardwareConcurrency: 32, deviceMemoryGb: 32 },
    });
    assert.equal(governor.snapshot().tier, 3);
    const forced = governor.setMode('tier1');
    assert.equal(forced.tier, 1);
    assert.equal(governor.budget.label, 'Featherweight');
    assert.equal(forced.integral, 0);
    assert.equal(modeToTier('auto'), null);
    assert.equal(modeToTier('tier2'), 2);
    assert.equal(QUALITY_MODE_OPTIONS.length, 4);
    governor.setMode('auto');
    assert.equal(governor.snapshot().tier, 3);
  });

  it('recovers from a long slow streak without integral windup', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    feed(governor, 60, 400);
    assert.ok(Math.abs(governor.snapshot().integral) <= 30 + 1e-9);
    const recovered = feed(governor, 5, 500);
    assert.ok(recovered.pixelRatio > 0.95, `pixel ratio ${recovered.pixelRatio}`);
  });

  it('is deterministic and flags meaningful pixel-ratio changes', () => {
    const a = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU', hardwareConcurrency: 8 } });
    const b = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU', hardwareConcurrency: 8 } });
    let changes = 0;
    for (let i = 0; i < 200; i++) {
      const frame = 10 + (i % 30);
      const sa = a.sample(frame);
      const sb = b.sample(frame);
      if (sa.changed) changes += 1;
      assert.equal(sa.pixelRatio, sb.pixelRatio);
      assert.equal(sa.emaFrameMs, sb.emaFrameMs);
    }
    assert.ok(changes > 0);
    a.reset();
    assert.equal(a.snapshot().frameCount, 0);
  });

  it('formats the live FPS pill for the HUD', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    const snapshot = governor.snapshot();
    assert.match(formatFpsPill(snapshot), /^\d+ FPS · PID$/);
    governor.setMode('tier2');
    assert.match(formatFpsPill(governor.snapshot()), /^\d+ FPS · T2$/);
  });

  it('probes hardware safely outside the browser', () => {
    const probe = probeHardwareCapabilities();
    assert.ok(probe.tier >= 1 && probe.tier <= 3);
    assert.ok(probe.reasons.length > 0);
    assert.equal(typeof probe.renderer, 'string');
  });

  it('ignores non-finite frame deltas instead of poisoning the EMA', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -50, 0]) {
      const snapshot = governor.sample(bad);
      assert.ok(Number.isFinite(snapshot.emaFrameMs));
      assert.ok(Number.isFinite(snapshot.pixelRatio));
      assert.ok(Number.isFinite(snapshot.fps));
    }
  });

  it('never exceeds the Featherweight pixel-ratio ceiling', () => {
    const governor = new AdaptiveFrameGovernor({
      signals: { renderer: 'ANGLE (NVIDIA RTX 4090)', hardwareConcurrency: 32, deviceMemoryGb: 32 },
      mode: 'tier1',
    });
    for (let i = 0; i < 400; i++) {
      const snapshot = governor.sample(3);
      assert.ok(snapshot.pixelRatio <= 1.0 + 1e-9, `DPR ${snapshot.pixelRatio}`);
    }
    assert.equal(governor.budget.pixelRatioMax, 1.0);
  });

  it('raises detail scale as pixel ratio rises', () => {
    const governor = new AdaptiveFrameGovernor({ signals: { renderer: 'Test GPU' } });
    const low = feed(governor, 40, 200).detailScale;
    const high = feed(governor, 4, 500).detailScale;
    assert.ok(high > low, `${high} > ${low}`);
    assert.ok(high <= 1 && low >= 0.35);
  });
});
