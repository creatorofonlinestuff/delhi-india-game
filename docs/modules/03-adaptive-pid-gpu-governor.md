# 03 · Adaptive PID GPU Governor

> Source: `src/graphics/adaptiveGovernor.ts` · Test: `adaptiveGovernor.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

The game targets everything from a software-WebGL laptop to an Ultra-tier
desktop and a mid-range phone, in both flat screen and XR. A fixed render scale
either melts the potato or wastes the discrete GPU. The governor solves both
ends of that:

- **At boot** it probes the unmasked WebGL renderer, logical cores and device
  memory, classifies the device into one of three tiers and picks a starting
  render scale, terrain detail, shader octave count and foliage budget.
- **During play** an EMA-smoothed frame time feeds a damped PID controller with
  a dead-band. Below 12 ms it raises resolution; above 18 ms it lowers it.
  Inside the healthy band it does nothing, so a solid 60 fps session never
  oscillates.

The result is stable frame pacing without a quality menu: the same build looks
like a showcase on Ultra and still runs on Featherweight.

## 2. Architecture & Data Flow Diagram

```
 boot probe (browser)                         per frame (game loop)
 ┌───────────────────────────────┐            ┌──────────────────────────────┐
 │ WEBGL_debug_renderer_info     │            │ frame delta ms               │
 │ navigator.hardwareConcurrency│            │        │                     │
 │ navigator.deviceMemory       │            │        ▼                     │
 └──────────────┬───────────────┘            │ EMA α = 0.12                 │
                ▼                            │        │                     │
 ┌───────────────────────────────┐            │ dead-band [12, 18] ms       │
 │ classifyHardware()           │            │        │ error               │
 │ score → tier 1/2/3           │──TierBudget►│ PID kp,ki,kd + anti-windup   │
 └──────────────┬───────────────┘            │        │                     │
                │                            │        ▼                     │
                ▼                            │ pixelRatio ∈ [min,max]       │
 ┌───────────────────────────────┐            │ detailScale = f(pixelRatio)  │
 │ Featherweight / Balanced /   │◄───────────│        │                     │
 │ Ultra budgets                │            │        ▼                     │
 └───────────────────────────────┘            │ renderer.setPixelRatio(...)  │
                                              │ terrain LOD / octaves / trees│
                                              └──────────────────────────────┘
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export type QualityTier = 1 | 2 | 3;
export type QualityMode = 'auto' | 'tier1' | 'tier2' | 'tier3';

export interface HardwareSignals {
  renderer?: string; vendor?: string;
  hardwareConcurrency?: number; deviceMemoryGb?: number;
  isSoftwareGl?: boolean;
}

export interface HardwareProbe extends Required<Omit<HardwareSignals, 'isSoftwareGl'>> {
  isSoftwareGl: boolean;
  tier: QualityTier;
  score: number;
  reasons: string[];
  label: string;
}

export interface TierBudget {
  tier: QualityTier;
  label: string; shortLabel: string;
  pixelRatioMin: number; pixelRatioMax: number; preferredPixelRatio: number;
  terrainDetail: number; shaderOctaves: number; foliageDensity: number;
  shadowMapSize: number; rainParticles: number;
  targetFrameMs: number; upscaleFrameMs: number; downscaleFrameMs: number;
}

export interface GovernorPidConfig {
  kp: number; ki: number; kd: number;
  emaAlpha: number; integralLimit: number; derivativeSmoothing: number;
}

export interface GovernorSnapshot {
  tier: QualityTier; mode: QualityMode; budget: TierBudget;
  fps: number; emaFrameMs: number; lastFrameMs: number;
  pixelRatio: number; detailScale: number;
  integral: number; derivative: number; pidOutput: number;
  frameCount: number; upscaling: boolean; downscaling: boolean;
}

export interface GovernorSample extends GovernorSnapshot { changed: boolean }
```

### Governing equations

**EMA frame time** (`α = 0.12` ≈ 8-frame time constant):

```
emaₖ = emaₖ₋₁ + α (Δtₖ − emaₖ₋₁)
```

**Dead-band error.** For upscale `U` and downscale `D` thresholds:

```
e = D − ema   if ema > D
e = U − ema   if ema < U
e = 0         otherwise
```

**Damped PID** with clamped integral (anti-windup) and derivative-on-measurement:

```
Iₖ = clamp(Iₖ₋₁ + eₖ Δt, −I_max, +I_max)
dₖ = (1 − β) dₖ₋₁ + β · (−(emaₖ − emaₖ₋₁)/Δt)
uₖ = eₖ = 0 ? 0 : kp eₖ + ki Iₖ + kd dₖ
```

**Render scale and LOD** (clamped to the tier box):

```
pₖ = clamp(pₖ₋₁ + uₖ Δt, p_min, p_max)
detail = clamp(0.35 + 0.65 (pₖ − p_min)/(p_max − p_min), 0.35, 1)
fps    = 1000 / ema
```

## 4. Core Reference Implementation Code

### 4.1 Boot hardware probe and classifier

```ts
export function classifyHardware(signals: HardwareSignals = {}): HardwareProbe {
  const renderer = signals.renderer ?? 'unknown renderer';
  const vendor = signals.vendor ?? 'unknown vendor';
  const hardwareConcurrency = Math.max(1, signals.hardwareConcurrency ?? 4);
  const deviceMemoryGb = Math.max(0.25, signals.deviceMemoryGb ?? 4);
  const isSoftwareGl =
    signals.isSoftwareGl ?? /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
  const reasons: string[] = [];
  let score = 50;

  if (isSoftwareGl) {
    reasons.push('software WebGL renderer');
    score = 0;
  } else {
    if (/rtx|radeon rx|arc a|apple m[1-9]|adreno 7|mali-g7|mali-g8|xclipse|immortalis/i.test(renderer)) {
      score += 32; reasons.push('dedicated-class GPU');
    } else if (/intel.*(hd|uhd) graphics|iris|mali-g[3-6]|adreno 6|powervr/i.test(renderer)) {
      score += 6; reasons.push('integrated/mobile GPU');
    } else {
      reasons.push('unknown GPU class');
    }
    if (hardwareConcurrency >= 12) { score += 16; reasons.push(`${hardwareConcurrency} logical cores`); }
    else if (hardwareConcurrency >= 8) { score += 10; reasons.push(`${hardwareConcurrency} logical cores`); }
    else if (hardwareConcurrency >= 4) { score += 3; reasons.push(`${hardwareConcurrency} logical cores`); }
    else { score -= 14; reasons.push('very few logical cores'); }
    if (deviceMemoryGb >= 8) { score += 14; reasons.push(`${deviceMemoryGb} GB device memory`); }
    else if (deviceMemoryGb >= 4) { score += 4; reasons.push(`${deviceMemoryGb} GB device memory`); }
    else { score -= 12; reasons.push('low device memory'); }
  }

  const tier: QualityTier = score >= 95 ? 3 : score >= 55 ? 2 : 1;
  return { renderer, vendor, hardwareConcurrency, deviceMemoryGb, isSoftwareGl,
           tier, score, reasons, label: TIER_LABELS[tier] };
}

export function probeHardwareCapabilities(canvas?: HTMLCanvasElement): HardwareProbe {
  if (typeof document === 'undefined') return classifyHardware();
  let renderer = 'unknown renderer';
  let vendor = 'unknown vendor';
  try {
    const target = canvas ?? document.createElement('canvas');
    const gl = target.getContext('webgl2') ?? target.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR));
    }
  } catch {
    // Privacy mode or lost context: keep the unknown-renderer fallback.
  }
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const deviceMemoryGb = Number((nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory ?? 4);
  return classifyHardware({ renderer, vendor,
    hardwareConcurrency: nav?.hardwareConcurrency ?? 4, deviceMemoryGb });
}
```

### 4.2 Tier budgets

```ts
export const TIER_BUDGETS: Record<QualityTier, TierBudget> = {
  1: { tier: 1, label: 'Featherweight', shortLabel: 'T1',
       pixelRatioMin: 0.75, pixelRatioMax: 1.0, preferredPixelRatio: 0.85,
       terrainDetail: 0.5, shaderOctaves: 3, foliageDensity: 0.35,
       shadowMapSize: 0, rainParticles: 450,
       targetFrameMs: 20, upscaleFrameMs: 12, downscaleFrameMs: 20 },
  2: { tier: 2, label: 'Balanced', shortLabel: 'T2',
       pixelRatioMin: 0.9, pixelRatioMax: 1.5, preferredPixelRatio: 1.1,
       terrainDetail: 0.8, shaderOctaves: 4, foliageDensity: 0.7,
       shadowMapSize: 1024, rainParticles: 1100,
       targetFrameMs: 16.7, upscaleFrameMs: 12, downscaleFrameMs: 18 },
  3: { tier: 3, label: 'Ultra', shortLabel: 'T3',
       pixelRatioMin: 1.0, pixelRatioMax: 2.0, preferredPixelRatio: 1.4,
       terrainDetail: 1, shaderOctaves: 5, foliageDensity: 1,
       shadowMapSize: 2048, rainParticles: 1800,
       targetFrameMs: 16.7, upscaleFrameMs: 12, downscaleFrameMs: 18 },
};
```

### 4.3 The closed loop

```ts
export class AdaptiveFrameGovernor {
  sample(frameMs: number): GovernorSample {
    const frame = Number.isFinite(frameMs) ? clamp(frameMs, 0.5, 500) : 16.7;
    this.lastFrameMs = frame;
    this.emaFrameMs = this.hasSample
      ? this.emaFrameMs + this.pid.emaAlpha * (frame - this.emaFrameMs)
      : frame;
    this.hasSample = true;
    this.frameCount += 1;
    const budget = this.budget;
    const dtS = Math.max(1e-3, frame / 1000);

    // Dead-band: only error outside [upscale, downscale] moves the controller.
    const error =
      this.emaFrameMs > budget.downscaleFrameMs
        ? budget.downscaleFrameMs - this.emaFrameMs
        : this.emaFrameMs < budget.upscaleFrameMs
          ? budget.upscaleFrameMs - this.emaFrameMs
          : 0;

    this.integral = clamp(this.integral + error * dtS, -this.pid.integralLimit, this.pid.integralLimit);
    const rawDerivative = (this.emaFrameMs - this.previousEma) / dtS;
    this.derivative = this.derivative * (1 - this.pid.derivativeSmoothing)
                    - rawDerivative * this.pid.derivativeSmoothing;
    this.previousEma = this.emaFrameMs;

    const pidOutput = error === 0
      ? 0
      : this.pid.kp * error + this.pid.ki * this.integral + this.pid.kd * this.derivative;
    this.lastPidOutput = pidOutput;
    this.pixelRatio = clamp(this.pixelRatio + pidOutput * dtS, budget.pixelRatioMin, budget.pixelRatioMax);
    const span = Math.max(1e-6, budget.pixelRatioMax - budget.pixelRatioMin);
    this.detailScale = clamp(0.35 + 0.65 * ((this.pixelRatio - budget.pixelRatioMin) / span), 0.35, 1);
    const changed = Math.abs(this.pixelRatio - this.appliedPixelRatio) > 0.01;
    this.appliedPixelRatio = this.pixelRatio;
    return { ...this.snapshot(), changed };
  }
}
```

The game loop applies the sample:

```ts
const sample = governor.sample(rawDt * 1000);
if (sample.changed) {
  renderer.setPixelRatio(sample.pixelRatio);
  terrainMaterial.uniforms.uDetail.value = sample.detailScale * sample.budget.terrainDetail;
  foliageMesh.count = Math.floor(maxInstances * sample.budget.foliageDensity);
}
fpsPill.textContent = formatFpsPill(sample); // "60 FPS · PID"
```

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Software WebGL (SwiftShader) | unusable FPS | score forced to 0 → Tier 1, shadows off, 0.75–1.0 DPR |
| Privacy mode hides renderer | unknown GPU class | neutral score (50) → Tier 2 Balanced |
| `deviceMemory` unsupported | `undefined` | defaults to 4 GB |
| Tab switch / debugger pause | one 5 s frame drags the EMA down forever | `frameMs` clamped to `[0.5, 500]` before the EMA |
| Healthy 60 fps | oscillation between scales | dead-band `[12, 18] ms` yields zero error and zero output |
| Sustained overload | integral winds up, overshoots after recovery | integral clamped to `±integralLimit` |
| Tier switch | derivative kick | derivative uses the measurement, not the setpoint; `setMode` resets integral/derivative |
| NaN frame delta | poison in the controller | `Number.isFinite` guard substitutes 16.7 ms |

```ts
// Vitest contract (mirrors adaptiveGovernor.test.ts)
import { describe, expect, it } from 'vitest';
import { AdaptiveFrameGovernor, TIER_BUDGETS, classifyHardware, formatFpsPill }
  from '../src/graphics/adaptiveGovernor';

describe('hardware classification', () => {
  it('drops software GL to Featherweight', () => {
    const probe = classifyHardware({ renderer: 'Google SwiftShader', hardwareConcurrency: 4, deviceMemoryGb: 4 });
    expect(probe.tier).toBe(1);
    expect(probe.isSoftwareGl).toBe(true);
    expect(probe.label).toBe('Featherweight');
  });

  it('promotes a discrete GPU with many cores to Ultra', () => {
    const probe = classifyHardware({ renderer: 'NVIDIA GeForce RTX 4070', hardwareConcurrency: 16, deviceMemoryGb: 16 });
    expect(probe.tier).toBe(3);
    expect(probe.score).toBeGreaterThanOrEqual(95);
  });
});

describe('PID governor', () => {
  it('is quiet at a healthy 60 fps', () => {
    const governor = new AdaptiveFrameGovernor({ probe: classifyHardware({ renderer: 'RTX 4070', hardwareConcurrency: 16, deviceMemoryGb: 16 }) });
    const start = governor.snapshot().pixelRatio;
    for (let i = 0; i < 120; i++) governor.sample(16.7);
    expect(governor.snapshot().pixelRatio).toBeCloseTo(start, 6);
    expect(governor.snapshot().pidOutput).toBe(0);
  });

  it('lowers the render scale under sustained overload', () => {
    const governor = new AdaptiveFrameGovernor({ probe: classifyHardware({ renderer: 'RTX 4070', hardwareConcurrency: 16, deviceMemoryGb: 16 }) });
    const start = governor.snapshot().pixelRatio;
    for (let i = 0; i < 240; i++) governor.sample(34);
    expect(governor.snapshot().pixelRatio).toBeLessThan(start);
    expect(governor.snapshot().detailScale).toBeGreaterThanOrEqual(0.35);
  });

  it('raises the render scale when frames are cheap', () => {
    const governor = new AdaptiveFrameGovernor({ probe: classifyHardware({ renderer: 'RTX 4070', hardwareConcurrency: 16, deviceMemoryGb: 16 }) });
    const start = governor.snapshot().pixelRatio;
    for (let i = 0; i < 240; i++) governor.sample(5);
    expect(governor.snapshot().pixelRatio).toBeGreaterThan(start);
  });

  it('clamps to the tier box and formats the HUD pill', () => {
    const governor = new AdaptiveFrameGovernor({ probe: classifyHardware({ renderer: 'Intel HD Graphics', hardwareConcurrency: 4, deviceMemoryGb: 4 }) });
    for (let i = 0; i < 600; i++) governor.sample(80);
    const snapshot = governor.snapshot();
    expect(snapshot.pixelRatio).toBeGreaterThanOrEqual(TIER_BUDGETS[snapshot.tier].pixelRatioMin);
    expect(snapshot.pixelRatio).toBeLessThanOrEqual(TIER_BUDGETS[snapshot.tier].pixelRatioMax);
    expect(formatFpsPill(snapshot)).toMatch(/^\d+ FPS · (PID|T[123])$/);
  });
});
```
