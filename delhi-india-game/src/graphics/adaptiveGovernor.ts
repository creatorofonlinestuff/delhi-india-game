/**
 * Adaptive frame-rate governor with a 3-tier low-GPU scaler.
 *
 * Boot probe: reads the unmasked WebGL renderer, logical cores and device
 * memory, then classifies the device into
 *   Tier 1 Featherweight (software GL / potato / low-end phone)
 *   Tier 2 Balanced      (integrated GPU / modern phone)
 *   Tier 3 Ultra         (discrete GPU / Apple silicon)
 *
 * Closed loop: frame time Δt is smoothed with an EMA and fed to a damped PID
 * controller. The controller has a dead-band (12–18 ms) so a healthy 60 fps
 * session does not oscillate: below 12 ms it raises render scale, above 18 ms it
 * lowers it. The integral term is clamped (anti-windup) and the derivative uses
 * the measurement (not the setpoint) to avoid kick on tier changes.
 *
 * Everything is deterministic and DOM-free except the optional browser probe.
 */

export type QualityTier = 1 | 2 | 3;
export type QualityMode = 'auto' | 'tier1' | 'tier2' | 'tier3';

export interface HardwareSignals {
  renderer?: string;
  vendor?: string;
  hardwareConcurrency?: number;
  deviceMemoryGb?: number;
  isSoftwareGl?: boolean;
}

export interface HardwareProbe extends Required<Omit<HardwareSignals, 'isSoftwareGl'>> {
  isSoftwareGl: boolean;
  tier: QualityTier;
  score: number;
  reasons: string[];
  label: string;
}

export const TIER_LABELS: Record<QualityTier, string> = {
  1: 'Featherweight',
  2: 'Balanced',
  3: 'Ultra',
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Pure hardware classification, used by the browser probe and tests. */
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
      score += 32;
      reasons.push('dedicated-class GPU');
    } else if (/intel.*(hd|uhd) graphics|iris|mali-g[3-6]|adreno 6|powervr/i.test(renderer)) {
      score += 6;
      reasons.push('integrated/mobile GPU');
    } else {
      reasons.push('unknown GPU class');
    }
    if (hardwareConcurrency >= 12) {
      score += 16;
      reasons.push(`${hardwareConcurrency} logical cores`);
    } else if (hardwareConcurrency >= 8) {
      score += 10;
      reasons.push(`${hardwareConcurrency} logical cores`);
    } else if (hardwareConcurrency >= 4) {
      score += 3;
      reasons.push(`${hardwareConcurrency} logical cores`);
    } else {
      score -= 14;
      reasons.push('very few logical cores');
    }
    if (deviceMemoryGb >= 8) {
      score += 14;
      reasons.push(`${deviceMemoryGb} GB device memory`);
    } else if (deviceMemoryGb >= 4) {
      score += 4;
      reasons.push(`${deviceMemoryGb} GB device memory`);
    } else {
      score -= 12;
      reasons.push('low device memory');
    }
  }

  const tier: QualityTier = score >= 95 ? 3 : score >= 55 ? 2 : 1;
  return {
    renderer,
    vendor,
    hardwareConcurrency,
    deviceMemoryGb,
    isSoftwareGl,
    tier,
    score,
    reasons,
    label: TIER_LABELS[tier],
  };
}

/**
 * Browser probe. Safe in Node (returns the classifier on empty signals) and in
 * privacy-restricted contexts where WebGL or navigator fields are unavailable.
 */
export function probeHardwareCapabilities(canvas?: HTMLCanvasElement): HardwareProbe {
  if (typeof document === 'undefined') return classifyHardware();
  let renderer = 'unknown renderer';
  let vendor = 'unknown vendor';
  try {
    const target = canvas ?? document.createElement('canvas');
    const gl =
      target.getContext('webgl2') ??
      target.getContext('webgl') ??
      (target.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR));
    }
  } catch {
    // Privacy mode or a lost context: fall through with unknown renderer.
  }
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const deviceMemoryGb = Number(
    (nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory ?? 4
  );
  return classifyHardware({
    renderer,
    vendor,
    hardwareConcurrency: nav?.hardwareConcurrency ?? 4,
    deviceMemoryGb,
  });
}

export interface TierBudget {
  tier: QualityTier;
  label: string;
  shortLabel: string;
  pixelRatioMin: number;
  pixelRatioMax: number;
  preferredPixelRatio: number;
  /** Multiplier for terrain mesh subdivisions. */
  terrainDetail: number;
  /** fBm octaves in procedural shaders. */
  shaderOctaves: number;
  /** Multiplier for instanced foliage counts. */
  foliageDensity: number;
  shadowMapSize: number;
  rainParticles: number;
  targetFrameMs: number;
  upscaleFrameMs: number;
  downscaleFrameMs: number;
}

export const TIER_BUDGETS: Record<QualityTier, TierBudget> = {
  1: {
    tier: 1,
    label: 'Featherweight',
    shortLabel: 'T1',
    pixelRatioMin: 0.75,
    pixelRatioMax: 1.0,
    preferredPixelRatio: 0.85,
    terrainDetail: 0.5,
    shaderOctaves: 3,
    foliageDensity: 0.35,
    shadowMapSize: 0,
    rainParticles: 450,
    targetFrameMs: 20,
    upscaleFrameMs: 12,
    downscaleFrameMs: 20,
  },
  2: {
    tier: 2,
    label: 'Balanced',
    shortLabel: 'T2',
    pixelRatioMin: 0.9,
    pixelRatioMax: 1.5,
    preferredPixelRatio: 1.1,
    terrainDetail: 0.8,
    shaderOctaves: 4,
    foliageDensity: 0.7,
    shadowMapSize: 1024,
    rainParticles: 1100,
    targetFrameMs: 16.7,
    upscaleFrameMs: 12,
    downscaleFrameMs: 18,
  },
  3: {
    tier: 3,
    label: 'Ultra',
    shortLabel: 'T3',
    pixelRatioMin: 1.0,
    pixelRatioMax: 2.0,
    preferredPixelRatio: 1.4,
    terrainDetail: 1,
    shaderOctaves: 5,
    foliageDensity: 1,
    shadowMapSize: 2048,
    rainParticles: 1800,
    targetFrameMs: 16.7,
    upscaleFrameMs: 12,
    downscaleFrameMs: 18,
  },
};

export interface GovernorPidConfig {
  kp: number;
  ki: number;
  kd: number;
  emaAlpha: number;
  integralLimit: number;
  derivativeSmoothing: number;
}

export const DEFAULT_GOVERNOR_PID: GovernorPidConfig = {
  kp: 0.045,
  ki: 0.0005,
  kd: 0.0012,
  emaAlpha: 0.12,
  integralLimit: 30,
  derivativeSmoothing: 0.35,
};

export interface GovernorSnapshot {
  tier: QualityTier;
  mode: QualityMode;
  budget: TierBudget;
  fps: number;
  emaFrameMs: number;
  lastFrameMs: number;
  pixelRatio: number;
  detailScale: number;
  integral: number;
  derivative: number;
  pidOutput: number;
  frameCount: number;
  upscaling: boolean;
  downscaling: boolean;
}

export interface GovernorSample extends GovernorSnapshot {
  /** True when the applied pixel ratio moved by more than 1 %. */
  changed: boolean;
}

export interface AdaptiveGovernorOptions {
  signals?: HardwareSignals;
  probe?: HardwareProbe;
  mode?: QualityMode;
  pid?: Partial<GovernorPidConfig>;
  basePixelRatio?: number;
}

export const QUALITY_MODE_OPTIONS: Array<{ id: QualityMode; label: string }> = [
  { id: 'auto', label: 'Auto PID' },
  { id: 'tier1', label: 'Tier 1 · Featherweight' },
  { id: 'tier2', label: 'Tier 2 · Balanced' },
  { id: 'tier3', label: 'Tier 3 · Ultra' },
];

export function modeToTier(mode: QualityMode): QualityTier | null {
  if (mode === 'tier1') return 1;
  if (mode === 'tier2') return 2;
  if (mode === 'tier3') return 3;
  return null;
}

export function formatFpsPill(snapshot: Pick<GovernorSnapshot, 'fps' | 'mode' | 'tier'>): string {
  const fps = Math.max(0, Math.round(snapshot.fps));
  const tag = snapshot.mode === 'auto' ? 'PID' : `T${snapshot.tier}`;
  return `${fps} FPS · ${tag}`;
}

/**
 * EMA + damped PID render-scale governor. Feed it real frame deltas in ms; apply
 * `pixelRatio` to the renderer and `detailScale` to LOD budgets.
 */
export class AdaptiveFrameGovernor {
  readonly probe: HardwareProbe;
  private readonly pid: GovernorPidConfig;
  private mode: QualityMode;
  private emaFrameMs = 16.7;
  private lastFrameMs = 16.7;
  private hasSample = false;
  private integral = 0;
  private derivative = 0;
  private previousEma = 16.7;
  private pixelRatio: number;
  private appliedPixelRatio: number;
  private detailScale = 1;
  private frameCount = 0;
  private lastPidOutput = 0;
  private readonly basePixelRatio: number;

  constructor(options: AdaptiveGovernorOptions = {}) {
    this.probe = options.probe ?? classifyHardware(options.signals);
    this.pid = { ...DEFAULT_GOVERNOR_PID, ...options.pid };
    this.mode = options.mode ?? 'auto';
    const budget = TIER_BUDGETS[this.tier];
    this.basePixelRatio = options.basePixelRatio ?? budget.preferredPixelRatio;
    this.pixelRatio = clamp(this.basePixelRatio, budget.pixelRatioMin, budget.pixelRatioMax);
    this.appliedPixelRatio = this.pixelRatio;
    const span = Math.max(1e-6, budget.pixelRatioMax - budget.pixelRatioMin);
    this.detailScale = clamp(
      0.35 + 0.65 * ((this.pixelRatio - budget.pixelRatioMin) / span),
      0.35,
      1
    );
  }

  get tier(): QualityTier {
    return modeToTier(this.mode) ?? this.probe.tier;
  }

  get currentMode(): QualityMode {
    return this.mode;
  }

  get budget(): TierBudget {
    return TIER_BUDGETS[this.tier];
  }

  setMode(mode: QualityMode): GovernorSnapshot {
    this.mode = mode;
    this.integral = 0;
    this.derivative = 0;
    const budget = this.budget;
    this.pixelRatio = clamp(this.pixelRatio, budget.pixelRatioMin, budget.pixelRatioMax);
    this.appliedPixelRatio = this.pixelRatio;
    return this.snapshot();
  }

  reset(): void {
    this.emaFrameMs = 16.7;
    this.lastFrameMs = 16.7;
    this.previousEma = 16.7;
    this.hasSample = false;
    this.integral = 0;
    this.derivative = 0;
    this.frameCount = 0;
    const budget = this.budget;
    this.pixelRatio = clamp(this.basePixelRatio, budget.pixelRatioMin, budget.pixelRatioMax);
    this.appliedPixelRatio = this.pixelRatio;
  }

  /** Feeds one frame delta (ms) and returns the new render budget. */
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

    this.integral = clamp(
      this.integral + error * dtS,
      -this.pid.integralLimit,
      this.pid.integralLimit
    );
    const rawDerivative = (this.emaFrameMs - this.previousEma) / dtS;
    this.derivative =
      this.derivative * (1 - this.pid.derivativeSmoothing) +
      -rawDerivative * this.pid.derivativeSmoothing;
    this.previousEma = this.emaFrameMs;

    // Dead-band: completely quiet inside the healthy window, so the renderer
    // does not oscillate at 60 fps.
    const pidOutput =
      error === 0
        ? 0
        : this.pid.kp * error + this.pid.ki * this.integral + this.pid.kd * this.derivative;
    this.lastPidOutput = pidOutput;
    this.pixelRatio = clamp(
      this.pixelRatio + pidOutput * dtS,
      budget.pixelRatioMin,
      budget.pixelRatioMax
    );
    const span = Math.max(1e-6, budget.pixelRatioMax - budget.pixelRatioMin);
    this.detailScale = clamp(
      0.35 + 0.65 * ((this.pixelRatio - budget.pixelRatioMin) / span),
      0.35,
      1
    );
    const changed = Math.abs(this.pixelRatio - this.appliedPixelRatio) > 0.01;
    this.appliedPixelRatio = this.pixelRatio;
    return { ...this.snapshot(), changed };
  }

  snapshot(): GovernorSnapshot {
    return {
      tier: this.tier,
      mode: this.mode,
      budget: this.budget,
      fps: this.emaFrameMs > 0 ? 1000 / this.emaFrameMs : 0,
      emaFrameMs: this.emaFrameMs,
      lastFrameMs: this.lastFrameMs,
      pixelRatio: this.pixelRatio,
      detailScale: this.detailScale,
      integral: this.integral,
      derivative: this.derivative,
      pidOutput: this.lastPidOutput,
      frameCount: this.frameCount,
      upscaling: this.emaFrameMs < this.budget.upscaleFrameMs,
      downscaling: this.emaFrameMs > this.budget.downscaleFrameMs,
    };
  }
}
