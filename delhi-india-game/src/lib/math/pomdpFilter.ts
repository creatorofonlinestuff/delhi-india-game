/**
 * POMDP belief tracking by sequential Monte Carlo for mountain fog-of-war.
 *
 * Belief recursion:  b'(s') ∝ O(o | s', a) · Σ_s T(s' | s, a) b(s)
 *
 * The belief is represented by 128 weighted particles. Systematic resampling
 * fires when the effective sample size N_eff = 1/Σwᵢ² drops below N/2, followed
 * by roughening so the cloud cannot collapse onto one state. All randomness is
 * a seeded PRNG, so a replay with the same scouting log reconstructs the exact
 * belief.
 *
 * Scouting actions (truckers at a dhaba, a tyre kick, a fuel gauge reading) are
 * ranked by expected information gain: the expected entropy of the posterior
 * predictive target minus the current entropy.
 */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function gaussian(rng: Rng): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface HiddenRoadState {
  /** Tyre tread wear, 0 (new) … 1 (bald). */
  tireWear: number;
  /** Remote pump fuel stock, litres. */
  pumpFuelL: number;
  /** Landslide/rockfall hazard, 0 … 1. */
  landslideRisk: number;
  /** Optical fog density, 0 (clear) … 1 (white-out). */
  fogDensity: number;
}

export type ScoutingAction =
  | 'drive'
  | 'ask_truckers'
  | 'visit_dhaba'
  | 'inspect_tires'
  | 'refuel';

export type ScoutingTarget = 'tireWear' | 'pumpFuelL' | 'landslideRisk' | 'fogDensity';

export interface RoadObservation {
  vibration: number;
  fuelGaugeL: number;
  chatter: number;
  visibilityM: number;
  debris: number;
}

export interface RoadBeliefOptions {
  seed?: number;
  particleCount?: number;
  altitudeM?: number;
  rainIntensity?: number;
  ambientFog?: number;
  tankL?: number;
}

export interface WeightedStat {
  mean: number;
  std: number;
  ci95: [number, number];
}

export interface RoadIntelSummary {
  particleCount: number;
  ess: number;
  uniqueStates: number;
  tireWear: WeightedStat;
  pumpFuelL: WeightedStat;
  landslideRisk: WeightedStat;
  fogDensity: WeightedStat;
  visibilityM: WeightedStat;
  recommendedSpeedKmh: number;
  entropyBits: Record<ScoutingTarget, number>;
}

const FIELDS: ScoutingTarget[] = ['tireWear', 'pumpFuelL', 'landslideRisk', 'fogDensity'];
const PACKET_MAGIC = 0x504f; // "PO"
const PACKET_VERSION = 1;
const PACKET_SCALES: Record<ScoutingTarget, number> = {
  tireWear: 1,
  pumpFuelL: 60,
  landslideRisk: 1,
  fogDensity: 1,
};

function fieldOf(state: HiddenRoadState, field: ScoutingTarget): number {
  return state[field];
}

function observationSigma(action: ScoutingAction, field: ScoutingTarget): number {
  const sharp =
    (field === 'tireWear' && action === 'inspect_tires') ||
    (field === 'pumpFuelL' && (action === 'visit_dhaba' || action === 'refuel')) ||
    (field === 'landslideRisk' && action === 'ask_truckers') ||
    (field === 'fogDensity' && action === 'ask_truckers');
  return sharp ? 0.055 : 0.24;
}

function gaussPdf(x: number, mu: number, sigma: number): number {
  const s = Math.max(1e-6, sigma);
  const z = (x - mu) / s;
  return Math.exp(-0.5 * z * z) / (s * Math.sqrt(2 * Math.PI));
}

/**
 * Observation likelihood. Scouting makes the corresponding hidden field sharply
 * observable; ordinary driving only gives noisy indirect evidence.
 */
export function roadObservationLikelihood(
  observation: RoadObservation,
  state: HiddenRoadState,
  action: ScoutingAction
): number {
  const tireSigma = observationSigma(action, 'tireWear');
  const fuelSigma = observationSigma(action, 'pumpFuelL');
  const riskSigma = observationSigma(action, 'landslideRisk');
  const fogSigma = observationSigma(action, 'fogDensity');
  const expectedVisibility = 1400 * Math.exp(-3.2 * state.fogDensity) + 40;
  const expectedDebris = state.landslideRisk > 0.62 ? 0.8 : 0.15;
  const p =
    gaussPdf(observation.vibration, state.tireWear, tireSigma) *
    gaussPdf(observation.fuelGaugeL, state.pumpFuelL, 4 + fuelSigma * 40) *
    gaussPdf(observation.chatter, state.landslideRisk * 0.6 + state.fogDensity * 0.4, riskSigma + fogSigma) *
    gaussPdf(observation.visibilityM, expectedVisibility, 60 + fogSigma * 400) *
    gaussPdf(observation.debris, expectedDebris, 0.18);
  return Math.max(1e-300, p);
}

export class RoadBeliefFilter {
  readonly particleCount: number;
  private readonly rng: Rng;
  private readonly altitudeM: number;
  private readonly rainIntensity: number;
  private readonly tankL: number;
  private readonly states: Float64Array; // 4 fields per particle
  private readonly weights: Float64Array;
  private lastResampled = 0;
  private updates = 0;

  constructor(options: RoadBeliefOptions = {}) {
    this.particleCount = Math.max(16, Math.floor(options.particleCount ?? 128));
    this.rng = mulberry32(options.seed ?? 2026);
    this.altitudeM = options.altitudeM ?? 1200;
    this.rainIntensity = clamp(options.rainIntensity ?? 0.3, 0, 1);
    this.tankL = Math.max(5, options.tankL ?? 45);
    this.states = new Float64Array(this.particleCount * FIELDS.length);
    this.weights = new Float64Array(this.particleCount).fill(1 / this.particleCount);
    const fogBase = clamp((options.ambientFog ?? 0.2) + this.altitudeM / 6000 + this.rainIntensity * 0.25, 0, 1);
    for (let i = 0; i < this.particleCount; i++) {
      this.setState(i, {
        tireWear: this.rng() * 0.6,
        pumpFuelL: 8 + this.rng() * 34,
        landslideRisk: clamp(this.rainIntensity * 0.55 + (this.rng() - 0.5) * 0.25, 0, 1),
        fogDensity: clamp(fogBase + (this.rng() - 0.5) * 0.2, 0, 1),
      });
    }
  }

  private getState(i: number): HiddenRoadState {
    const base = i * 4;
    return {
      tireWear: this.states[base],
      pumpFuelL: this.states[base + 1],
      landslideRisk: this.states[base + 2],
      fogDensity: this.states[base + 3],
    };
  }

  private setState(i: number, state: HiddenRoadState): void {
    const base = i * 4;
    this.states[base] = clamp(state.tireWear, 0, 1);
    this.states[base + 1] = clamp(state.pumpFuelL, 0, 80);
    this.states[base + 2] = clamp(state.landslideRisk, 0, 1);
    this.states[base + 3] = clamp(state.fogDensity, 0, 1);
  }

  get ess(): number {
    let sum = 0;
    for (let i = 0; i < this.particleCount; i++) sum += this.weights[i] * this.weights[i];
    return sum > 0 ? 1 / sum : 0;
  }

  get uniqueStates(): number {
    const seen = new Set<string>();
    for (let i = 0; i < this.particleCount; i++) {
      const s = this.getState(i);
      seen.add(`${s.tireWear.toFixed(3)}:${s.pumpFuelL.toFixed(2)}:${s.landslideRisk.toFixed(3)}:${s.fogDensity.toFixed(3)}`);
    }
    return seen.size;
  }

  /** Samples s' ~ T(s' | s, a) for one particle. */
  private transition(particle: number, action: ScoutingAction): HiddenRoadState {
    const s = this.getState(particle);
    const noise = (scale: number) => gaussian(this.rng) * scale;
    switch (action) {
      case 'drive':
        return {
          tireWear: s.tireWear + 0.0025 + Math.abs(noise(0.001)),
          pumpFuelL: s.pumpFuelL - 0.35,
          landslideRisk: s.landslideRisk + this.rainIntensity * 0.008 + noise(0.004),
          fogDensity: s.fogDensity + noise(0.006),
        };
      case 'visit_dhaba':
        return { ...s, pumpFuelL: s.pumpFuelL + 2.5 + noise(0.2) };
      case 'refuel':
        return { ...s, pumpFuelL: Math.max(0, s.pumpFuelL - this.tankL * 0.55) };
      case 'ask_truckers':
        return { ...s, landslideRisk: s.landslideRisk + noise(0.003) };
      case 'inspect_tires':
      default:
        return { ...s, tireWear: s.tireWear + Math.abs(noise(0.0005)) };
    }
  }

  /** Predict step: propagate every particle through the action's dynamics. */
  predict(action: ScoutingAction): void {
    for (let i = 0; i < this.particleCount; i++) {
      this.setState(i, this.transition(i, action));
    }
  }

  /** Samples an observation from the current belief (weighted particle + sensor noise). */
  sampleObservation(action: ScoutingAction): RoadObservation {
    const index = this.sampleWeighted();
    const s = this.getState(index);
    const sharp = (field: ScoutingTarget) => observationSigma(action, field);
    return {
      vibration: clamp(s.tireWear + gaussian(this.rng) * sharp('tireWear'), 0, 1.5),
      fuelGaugeL: Math.max(0, s.pumpFuelL + gaussian(this.rng) * (4 + sharp('pumpFuelL') * 40)),
      chatter: clamp(
        s.landslideRisk * 0.6 + s.fogDensity * 0.4 + gaussian(this.rng) * (sharp('landslideRisk') + sharp('fogDensity')),
        0,
        1.5
      ),
      visibilityM: Math.max(
        5,
        1400 * Math.exp(-3.2 * s.fogDensity) + 40 + gaussian(this.rng) * (60 + sharp('fogDensity') * 400)
      ),
      debris: clamp((s.landslideRisk > 0.62 ? 0.8 : 0.15) + gaussian(this.rng) * 0.18, 0, 1),
    };
  }

  private sampleWeighted(): number {
    return this.sampleWeightedWith(this.rng);
  }

  private sampleWeightedWith(rng: Rng): number {
    const u = rng();
    let cumulative = 0;
    for (let i = 0; i < this.particleCount; i++) {
      cumulative += this.weights[i];
      if (u <= cumulative) return i;
    }
    return this.particleCount - 1;
  }

  /** Bayesian update with the observation likelihood. */
  update(observation: RoadObservation, action: ScoutingAction): void {
    let sum = 0;
    for (let i = 0; i < this.particleCount; i++) {
      const likelihood = roadObservationLikelihood(observation, this.getState(i), action);
      this.weights[i] *= likelihood;
      sum += this.weights[i];
    }
    if (!(sum > 0) || !Number.isFinite(sum)) {
      this.weights.fill(1 / this.particleCount);
    } else {
      for (let i = 0; i < this.particleCount; i++) this.weights[i] /= sum;
    }
    this.updates += 1;
    if (this.ess < this.particleCount / 2) this.resample();
  }

  /** Systematic resampling (one uniform draw, N evenly spaced targets) + roughening. */
  resample(): void {
    const n = this.particleCount;
    const step = 1 / n;
    const u = this.rng() * step;
    const next = new Float64Array(n * 4);
    let cumulative = this.weights[0];
    let source = 0;
    for (let j = 0; j < n; j++) {
      const target = u + j * step;
      while (target > cumulative && source < n - 1) {
        source += 1;
        cumulative += this.weights[source];
      }
      for (let f = 0; f < 4; f++) {
        next[j * 4 + f] = this.states[source * 4 + f] + gaussian(this.rng) * 0.004;
      }
    }
    this.states.set(next);
    this.weights.fill(step);
    this.lastResampled = this.updates;
  }

  /** Convenience: predict, sample an observation (or accept one), update. */
  step(action: ScoutingAction, observation?: RoadObservation): RoadObservation {
    this.predict(action);
    const obs = observation ?? this.sampleObservation(action);
    this.update(obs, action);
    return obs;
  }

  private statistic(field: ScoutingTarget): WeightedStat {
    let mean = 0;
    for (let i = 0; i < this.particleCount; i++) mean += fieldOf(this.getState(i), field) * this.weights[i];
    let variance = 0;
    for (let i = 0; i < this.particleCount; i++) {
      variance += this.weights[i] * (fieldOf(this.getState(i), field) - mean) ** 2;
    }
    const std = Math.sqrt(Math.max(0, variance));
    return { mean, std, ci95: this.quantileInterval(field, 0.025, 0.975) };
  }

  private quantileInterval(field: ScoutingTarget, lo: number, hi: number): [number, number] {
    const order = Array.from({ length: this.particleCount }, (_, i) => i).sort(
      (a, b) => fieldOf(this.getState(a), field) - fieldOf(this.getState(b), field)
    );
    const at = (q: number): number => {
      let cumulative = 0;
      for (const index of order) {
        cumulative += this.weights[index];
        if (cumulative >= q) return fieldOf(this.getState(index), field);
      }
      return fieldOf(this.getState(order[order.length - 1]), field);
    };
    return [at(lo), at(hi)];
  }

  /** Differential entropy of the weighted marginal, in bits. */
  entropyBits(field: ScoutingTarget): number {
    const stat = this.statistic(field);
    const variance = Math.max(1e-9, stat.std * stat.std);
    return 0.5 * Math.log2(2 * Math.PI * Math.E * variance);
  }

  summary(): RoadIntelSummary {
    const fog = this.statistic('fogDensity');
    const risk = this.statistic('landslideRisk');
    const wear = this.statistic('tireWear');
    const visibilityM: WeightedStat = {
      mean: 1400 * Math.exp(-3.2 * fog.mean) + 40,
      std: 0,
      ci95: [1400 * Math.exp(-3.2 * fog.ci95[1]) + 40, 1400 * Math.exp(-3.2 * fog.ci95[0]) + 40],
    };
    visibilityM.std = (visibilityM.ci95[1] - visibilityM.ci95[0]) / 4;
    const entropyBits = {} as Record<ScoutingTarget, number>;
    for (const field of FIELDS) entropyBits[field] = this.entropyBits(field);
    return {
      particleCount: this.particleCount,
      ess: this.ess,
      uniqueStates: this.uniqueStates,
      tireWear: wear,
      pumpFuelL: this.statistic('pumpFuelL'),
      landslideRisk: risk,
      fogDensity: fog,
      visibilityM,
      recommendedSpeedKmh: clamp(
        88 - risk.mean * 42 - fog.mean * 46 - wear.mean * 18,
        18,
        92
      ),
      entropyBits,
    };
  }

  get updateCount(): number {
    return this.updates;
  }

  get resampleCount(): number {
    return this.lastResampled;
  }

  /**
   * Expected information gain of each scouting action about a target field,
   * estimated by Monte Carlo over hypothetical observations. Does not mutate
   * the filter.
   */
  rankScoutingActions(
    actions: readonly ScoutingAction[],
    target: ScoutingTarget = 'landslideRisk',
    samples = 24
  ): Array<{ action: ScoutingAction; expectedGainBits: number }> {
    const priorEntropy = this.entropyBits(target);
    // Local, deterministic stream: ranking must not perturb the belief RNG.
    const localRng = mulberry32(
      (this.updates * 0x9e3779b1) ^
        Math.round(this.ess * 1000) ^
        [...target].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7)
    );
    const results: Array<{ action: ScoutingAction; expectedGainBits: number }> = [];
    for (const action of actions) {
      let expectedEntropy = 0;
      for (let sample = 0; sample < samples; sample++) {
        const index = this.sampleWeightedWith(localRng);
        const state = this.getState(index);
        const observation = this.imagineObservation(state, action, localRng);
        let sum = 0;
        const posterior = new Float64Array(this.particleCount);
        for (let i = 0; i < this.particleCount; i++) {
          posterior[i] =
            this.weights[i] *
            roadObservationLikelihood(observation, this.getState(i), action);
          sum += posterior[i];
        }
        let mean = 0;
        if (sum > 0) {
          for (let i = 0; i < this.particleCount; i++) posterior[i] /= sum;
          for (let i = 0; i < this.particleCount; i++) mean += fieldOf(this.getState(i), target) * posterior[i];
        } else {
          mean = fieldOf(state, target);
        }
        let variance = 0;
        if (sum > 0) {
          for (let i = 0; i < this.particleCount; i++) {
            variance += posterior[i] * (fieldOf(this.getState(i), target) - mean) ** 2;
          }
        }
        expectedEntropy += 0.5 * Math.log2(2 * Math.PI * Math.E * Math.max(1e-9, variance));
      }
      expectedEntropy /= samples;
      results.push({ action, expectedGainBits: Math.max(0, priorEntropy - expectedEntropy) });
    }
    return results.sort((a, b) => b.expectedGainBits - a.expectedGainBits);
  }

  private imagineObservation(state: HiddenRoadState, action: ScoutingAction, rng: Rng): RoadObservation {
    const sharp = (field: ScoutingTarget) => observationSigma(action, field);
    return {
      vibration: clamp(state.tireWear + gaussian(rng) * sharp('tireWear'), 0, 1.5),
      fuelGaugeL: Math.max(0, state.pumpFuelL + gaussian(rng) * (4 + sharp('pumpFuelL') * 40)),
      chatter: clamp(
        state.landslideRisk * 0.6 + state.fogDensity * 0.4 + gaussian(rng) * (sharp('landslideRisk') + sharp('fogDensity')),
        0,
        1.5
      ),
      visibilityM: Math.max(
        5,
        1400 * Math.exp(-3.2 * state.fogDensity) + 40 + gaussian(rng) * (60 + sharp('fogDensity') * 400)
      ),
      debris: clamp((state.landslideRisk > 0.62 ? 0.8 : 0.15) + gaussian(rng) * 0.18, 0, 1),
    };
  }

  /**
   * 128 particles × 4 fields × 8 bits + 8-bit weights, base64. Well under 2 KB.
   */
  toPacket(): string {
    const header = 6;
    const bytes = new Uint8Array(header + this.particleCount * 5);
    bytes[0] = PACKET_MAGIC & 0xff;
    bytes[1] = PACKET_MAGIC >>> 8;
    bytes[2] = PACKET_VERSION;
    bytes[3] = this.particleCount;
    bytes[4] = Math.round(this.altitudeM / 50);
    bytes[5] = Math.round(this.rainIntensity * 255);
    for (let i = 0; i < this.particleCount; i++) {
      const base = header + i * 5;
      const s = this.getState(i);
      bytes[base] = Math.round(clamp(s.tireWear, 0, 1) * 255);
      bytes[base + 1] = Math.round(clamp(s.pumpFuelL / PACKET_SCALES.pumpFuelL, 0, 1) * 255);
      bytes[base + 2] = Math.round(clamp(s.landslideRisk, 0, 1) * 255);
      bytes[base + 3] = Math.round(clamp(s.fogDensity, 0, 1) * 255);
      bytes[base + 4] = Math.round(clamp(this.weights[i], 0, 1) * 255);
    }
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  }

  static fromPacket(packet: string, options: { seed?: number } = {}): RoadBeliefFilter {
    const binary = atob(packet);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    if (bytes.length < 6) throw new RangeError('Belief packet too short');
    if ((bytes[0] | (bytes[1] << 8)) !== PACKET_MAGIC) throw new RangeError('Bad belief packet magic');
    if (bytes[2] !== PACKET_VERSION) throw new RangeError('Unsupported belief packet version');
    const count = bytes[3];
    const altitudeM = bytes[4] * 50;
    const rainIntensity = bytes[5] / 255;
    const filter = new RoadBeliefFilter({
      seed: options.seed ?? 1,
      particleCount: count,
      altitudeM,
      rainIntensity,
    });
    let weightSum = 0;
    for (let i = 0; i < count; i++) {
      const base = 6 + i * 5;
      filter.setState(i, {
        tireWear: bytes[base] / 255,
        pumpFuelL: (bytes[base + 1] / 255) * PACKET_SCALES.pumpFuelL,
        landslideRisk: bytes[base + 2] / 255,
        fogDensity: bytes[base + 3] / 255,
      });
      filter.weights[i] = bytes[base + 4] / 255;
      weightSum += filter.weights[i];
    }
    if (weightSum > 0) {
      for (let i = 0; i < count; i++) filter.weights[i] /= weightSum;
    } else {
      filter.weights.fill(1 / count);
    }
    return filter;
  }
}

// ---------------------------------------------------------------------------
// Dhaba scouting session
// ---------------------------------------------------------------------------

export interface DhabaIntelReport {
  action: ScoutingAction;
  observation: RoadObservation;
  summary: RoadIntelSummary;
  bestNextAction: ScoutingAction;
}

/**
 * One stop at a trucker dhaba: ask the drivers, kick the tyres, check the pump
 * gauge, and recommend the next scouting action by expected information gain.
 */
export function runDhabaScoutingStop(
  filter: RoadBeliefFilter,
  options: { target?: ScoutingTarget; actions?: readonly ScoutingAction[] } = {}
): DhabaIntelReport {
  const target = options.target ?? 'landslideRisk';
  const actions = options.actions ?? (['ask_truckers', 'inspect_tires', 'visit_dhaba'] as const);
  const ranking = filter.rankScoutingActions(actions, target);
  const action = ranking[0]?.action ?? 'ask_truckers';
  const observation = filter.step(action);
  const nextRanking = filter.rankScoutingActions(actions, target);
  return {
    action,
    observation,
    summary: filter.summary(),
    bestNextAction: nextRanking[0]?.action ?? 'ask_truckers',
  };
}
