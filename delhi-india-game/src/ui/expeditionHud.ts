/**
 * Expedition Command HUD.
 *
 * A shadcn-inspired dark interface built with the project's vanilla-TS DOM
 * conventions (the repository forbids React/.tsx). It surfaces the five math
 * engines as a Pareto route planner, a GNC/atmosphere instrument cluster, a
 * traffic hydrodynamics card, a POMDP scouting panel and a summit-stage list,
 * and mirrors progress through the offline Delta-CRDT expedition store.
 */

import {
  ATMOSPHERE_PRESETS,
  describeAtmosphere,
  type AtmospherePreset,
} from '../graphics/atmosphericSkyShader';
import {
  brakeFadeRisk,
  evaluateHjbControl,
  solveHjbControl,
  type HjbControlPolicy,
} from '../lib/math/hjbControl';
import {
  createCorridorDensity,
  decodeDensityVector,
  encodeDensityVector,
  meanFieldSlipstreamBonus,
  solveMeanFieldTollGame,
  type MeanFieldTollResult,
} from '../lib/math/lwrTraffic';
import {
  extractSummitStages,
  type SummitClimbStage,
} from '../lib/math/morseCompression';
import {
  RoadBeliefFilter,
  type RoadIntelSummary,
  type ScoutingAction,
} from '../lib/math/pomdpFilter';
import {
  bucketForTime,
  buildTdchHierarchy,
  createHimalayanCorridorGraph,
  encodeRoutePacket,
  queryTdch,
  type RouteWeights,
  type TdchHierarchy,
} from '../lib/math/tdchRouter';
import { ExpeditionStore, type ExpeditionSnapshot } from '../lib/sync/expeditionStore';
import {
  formatFpsPill,
  QUALITY_MODE_OPTIONS,
  type GovernorSnapshot,
  type QualityMode,
} from '../graphics/adaptiveGovernor';

export interface ParetoRouteOption {
  id: string;
  label: string;
  timeMin: number;
  costInr: number;
  hazard: number;
  nodeCount: number;
  packetBytes: number;
  nodePath: number[];
}

export interface GnCState {
  speedKmh: number;
  altitudeM: number;
  headingDeg: number;
  gradePct: number;
  brakeTempC: number;
  lateralG: number;
  brakeFade: number;
}

export interface ExpeditionScenarioInput {
  seed?: number;
  departureS?: number;
  altitudeM?: number;
  rainIntensity?: number;
  weatherMode?: string;
  timeOfDayHours?: number;
  gradeProfilePct?: number[];
  elevationSamplesM?: number[];
  spacingM?: number;
}

export interface ExpeditionHudScenario {
  routes: ParetoRouteOption[];
  selectedRouteId: string;
  weights: RouteWeights;
  hjb: HjbControlPolicy;
  hjbRecommendedSpeedKmh: number;
  hjbThermalEnvelopeC: [number, number];
  traffic: MeanFieldTollResult;
  belief: RoadIntelSummary;
  beliefFilter: RoadBeliefFilter;
  summitStages: SummitClimbStage[];
  atmosphere: { preset: AtmospherePreset; description: string };
  routeGraphStats: { nodes: number; edges: number; shortcutLabels: number; bucketCount: number };
  timingsMs: Record<'routerBuild' | 'routerQuery' | 'hjb' | 'traffic' | 'belief' | 'summits', number>;
}

export const DEFAULT_WEIGHTS: RouteWeights = { time: 1, cost: 0.35, hazard: 0.6 };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hillyGrades(steps: number): number[] {
  const grades: number[] = [];
  for (let i = 0; i < steps; i++) {
    const u = i / Math.max(1, steps);
    grades.push(3.2 * Math.sin(u * Math.PI * 5) + 1.8 * Math.sin(u * Math.PI * 13 + 0.6) + (u > 0.4 && u < 0.56 ? -5.5 : 0));
  }
  return grades;
}

export function gradeProfileFromElevations(
  elevationsM: readonly number[],
  spacingM: number,
  maxSteps = 72
): number[] {
  if (elevationsM.length < 2) return hillyGrades(48);
  const stride = Math.max(1, Math.floor((elevationsM.length - 1) / maxSteps));
  const grades: number[] = [];
  for (let i = 0; i + stride < elevationsM.length; i += stride) {
    const rise = elevationsM[i + stride] - elevationsM[i];
    const run = stride * Math.max(1, spacingM);
    grades.push(clamp((rise / run) * 100, -14, 14));
  }
  return grades.length > 0 ? grades : hillyGrades(48);
}

export function headingDegFromDirection(x: number, z: number): number {
  return ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360;
}

export function selectAtmospherePreset(input: {
  weatherMode?: string;
  timeOfDayHours?: number;
  altitudeM?: number;
}): AtmospherePreset {
  const hour = input.timeOfDayHours ?? 9;
  const weather = (input.weatherMode ?? 'auto').toLowerCase();
  const altitude = input.altitudeM ?? 1200;
  if (weather.includes('rain') || weather.includes('storm')) return ATMOSPHERE_PRESETS.monsoonStorm;
  if (hour < 6 || hour >= 20) return ATMOSPHERE_PRESETS.monsoonNight;
  if (weather.includes('fog') || weather.includes('mist')) return ATMOSPHERE_PRESETS.winterFog;
  if (altitude > 2600) return ATMOSPHERE_PRESETS.ladakhCobalt;
  if (hour < 8.5 || hour > 16.5) return ATMOSPHERE_PRESETS.himalayanAlpenglow;
  return ATMOSPHERE_PRESETS.ladakhCobalt;
}

function syntheticElevations(samples = 260): number[] {
  const out: number[] = [];
  for (let i = 0; i < samples; i++) {
    const u = i / samples;
    out.push(420 + 980 * u + 130 * Math.sin(u * Math.PI * 7) + 48 * Math.sin(u * Math.PI * 19 + 0.4));
  }
  return out;
}

function labelRoutes(options: ParetoRouteOption[]): ParetoRouteOption[] {
  if (options.length === 0) return [];
  const fastest = options.reduce((a, b) => (b.timeMin < a.timeMin ? b : a));
  const cheapest = options.reduce((a, b) => (b.costInr < a.costInr ? b : a));
  const safest = options.reduce((a, b) => (b.hazard < a.hazard ? b : a));
  const labels = new Map<string, string[]>();
  const push = (id: string, label: string) => {
    const list = labels.get(id) ?? [];
    list.push(label);
    labels.set(id, list);
  };
  push(fastest.id, 'Fastest');
  push(cheapest.id, 'Cheapest');
  push(safest.id, 'Safest');
  let balanced = 1;
  return options.map((option) => {
    const assigned = labels.get(option.id);
    return {
      ...option,
      label: assigned ? assigned.join(' / ') : `Balanced ${balanced++}`,
    };
  });
}

/** Scores routes by normalised weighted criteria; lower is better. */
export function rankRoutesByWeights(
  routes: readonly ParetoRouteOption[],
  weights: RouteWeights
): ParetoRouteOption[] {
  if (routes.length === 0) return [];
  const maxTime = Math.max(...routes.map((r) => r.timeMin), 1e-6);
  const maxCost = Math.max(...routes.map((r) => r.costInr), 1e-6);
  const maxHazard = Math.max(...routes.map((r) => r.hazard), 1e-6);
  const score = (r: ParetoRouteOption) =>
    weights.time * (r.timeMin / maxTime) +
    weights.cost * (r.costInr / maxCost) +
    weights.hazard * (r.hazard / maxHazard);
  return [...routes].sort((a, b) => score(a) - score(b) || a.id.localeCompare(b.id));
}

export function adjustWeights(weights: RouteWeights, key: keyof RouteWeights, value: number): RouteWeights {
  return { ...weights, [key]: clamp(Number.isFinite(value) ? value : 0, 0, 1) };
}

/**
 * Builds every engine panel from deterministic inputs. This is the single
 * place where the HUD touches the math layer.
 */
export function buildExpeditionScenario(input: ExpeditionScenarioInput = {}): ExpeditionHudScenario {
  const seed = input.seed ?? 2026;
  const altitudeM = input.altitudeM ?? 1250;
  const departureS = input.departureS ?? 7 * 3600 + 42 * 60;
  const timingsMs = { routerBuild: 0, routerQuery: 0, hjb: 0, traffic: 0, belief: 0, summits: 0 };

  let t = performance.now();
  const graph = createHimalayanCorridorGraph(seed);
  const hierarchy: TdchHierarchy = buildTdchHierarchy(graph);
  timingsMs.routerBuild = performance.now() - t;

  // Warm the JIT/caches, then take the best of 7 runs: the live game shares the
  // CPU with software WebGL, so a single sample measures preemption as much as
  // the router.
  queryTdch(hierarchy, 0, 33, departureS);
  let bestQueryMs = Number.POSITIVE_INFINITY;
  let routesRaw: ReturnType<typeof queryTdch> = [];
  for (let run = 0; run < 7; run++) {
    const started = performance.now();
    routesRaw = queryTdch(hierarchy, 0, 33, departureS);
    bestQueryMs = Math.min(bestQueryMs, performance.now() - started);
  }
  timingsMs.routerQuery = bestQueryMs;
  const routes = labelRoutes(
    routesRaw.map((route, index) => ({
      id: `route-${index}`,
      label: '',
      timeMin: route.metrics.timeS / 60,
      costInr: route.metrics.costInr,
      hazard: route.metrics.hazard,
      nodeCount: route.nodePath.length,
      packetBytes: encodeRoutePacket(route).length,
      nodePath: route.nodePath,
    }))
  );

  const elevations =
    input.elevationSamplesM && input.elevationSamplesM.length > 8
      ? input.elevationSamplesM
      : syntheticElevations();
  const spacingM = input.spacingM ?? 120;

  t = performance.now();
  const hjb = solveHjbControl({
    gradeProfilePct: input.gradeProfilePct ?? gradeProfileFromElevations(elevations, spacingM),
    distanceStepM: 45,
    energyLevels: 10,
    brakeTempLevels: 8,
    speedChoicesKmh: [38, 52, 66, 80, 94],
    startEnergy: 0.82,
    startBrakeTempC: 28,
    ambientTempC: altitudeM > 2000 ? 8 : 22,
  });
  timingsMs.hjb = performance.now() - t;
  const hjbEval = evaluateHjbControl(hjb, 0, 0.82, 28);

  t = performance.now();
  const traffic = solveMeanFieldTollGame();
  timingsMs.traffic = performance.now() - t;

  t = performance.now();
  const beliefFilter = new RoadBeliefFilter({ seed, altitudeM, rainIntensity: input.rainIntensity ?? 0.35 });
  for (const action of ['drive', 'ask_truckers', 'drive', 'visit_dhaba', 'inspect_tires'] as ScoutingAction[]) {
    beliefFilter.step(action);
  }
  const belief = beliefFilter.summary();
  timingsMs.belief = performance.now() - t;

  t = performance.now();
  const summitStages = extractSummitStages(elevations, spacingM, 10).slice(0, 6);
  timingsMs.summits = performance.now() - t;

  const preset = selectAtmospherePreset({
    weatherMode: input.weatherMode,
    timeOfDayHours: input.timeOfDayHours,
    altitudeM,
  });

  const weights = { ...DEFAULT_WEIGHTS };
  const selectedRouteId = rankRoutesByWeights(routes, weights)[0]?.id ?? routes[0]?.id ?? '';

  return {
    routes,
    selectedRouteId,
    weights,
    hjb,
    hjbRecommendedSpeedKmh: hjbEval.speedKmh,
    hjbThermalEnvelopeC: hjb.brakeThermalEnvelopeC[0] ?? [20, 120],
    traffic,
    belief,
    beliefFilter,
    summitStages,
    atmosphere: { preset, description: describeAtmosphere(preset, altitudeM) },
    routeGraphStats: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      shortcutLabels: hierarchy.stats.shortcutLabels,
      bucketCount: hierarchy.bucketCount,
    },
    timingsMs,
  };
}

// ---------------------------------------------------------------------------
// Formatting and SVG helpers
// ---------------------------------------------------------------------------

export function formatDurationMin(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

export function formatInr(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

export function formatSignedPct(value: number, digits = 1): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

export function densitySparklineSvg(
  density: ArrayLike<number>,
  jamDensityVehKm = 165,
  width = 320,
  height = 52
): string {
  const n = density.length;
  if (n === 0) return '<svg class="x-spark" viewBox="0 0 320 52" aria-hidden="true"></svg>';
  const pad = 4;
  const jam = Math.max(1, jamDensityVehKm);
  const points: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = pad + (i / Math.max(1, n - 1)) * (width - pad * 2);
    const y = height - pad - clamp(density[i] / jam, 0, 1) * (height - pad * 2);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const area = `M ${pad},${height - pad} L ${points.join(' L ')} L ${width - pad},${height - pad} Z`;
  return `<svg class="x-spark" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="x-spark-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="rgba(56,189,248,0.5)"/><stop offset="100%" stop-color="rgba(56,189,248,0.02)"/></linearGradient></defs>
    <path d="${area}" fill="url(#x-spark-fill)"/>
    <polyline points="${points.join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round"/>
    <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="rgba(148,163,184,0.25)" stroke-width="1"/>
  </svg>`;
}

export function compassSvg(headingDeg: number, size = 132): string {
  const c = size / 2;
  const r = c - 10;
  const heading = ((headingDeg % 360) + 360) % 360;
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const angle = (i / 12) * Math.PI * 2;
    const inner = i % 3 === 0 ? r - 10 : r - 5;
    return `<line x1="${(c + Math.sin(angle) * inner).toFixed(1)}" y1="${(c - Math.cos(angle) * inner).toFixed(1)}" x2="${(c + Math.sin(angle) * r).toFixed(1)}" y2="${(c - Math.cos(angle) * r).toFixed(1)}" stroke="rgba(148,163,184,0.45)" stroke-width="${i % 3 === 0 ? 2 : 1}"/>`;
  }).join('');
  return `<svg class="x-compass" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Heading ${heading.toFixed(0)} degrees">
    <circle cx="${c}" cy="${c}" r="${r}" fill="rgba(9,9,11,0.55)" stroke="rgba(148,163,184,0.28)" stroke-width="1.5"/>
    ${ticks}
    <text x="${c}" y="18" text-anchor="middle" fill="#94a3b8" font-size="9" font-weight="800">N</text>
    <text x="${size - 8}" y="${c + 3}" text-anchor="middle" fill="#94a3b8" font-size="9" font-weight="800">E</text>
    <text x="${c}" y="${size - 6}" text-anchor="middle" fill="#94a3b8" font-size="9" font-weight="800">S</text>
    <text x="8" y="${c + 3}" text-anchor="middle" fill="#94a3b8" font-size="9" font-weight="800">W</text>
    <g transform="rotate(${heading} ${c} ${c})">
      <path d="M ${c} ${c - r + 8} L ${c - 5} ${c + 6} L ${c} ${c + 2} L ${c + 5} ${c + 6} Z" fill="#f97316"/>
      <path d="M ${c} ${c + r - 8} L ${c - 4} ${c - 4} L ${c} ${c - 1} L ${c + 4} ${c - 4} Z" fill="rgba(148,163,184,0.6)"/>
    </g>
    <circle cx="${c}" cy="${c}" r="3.5" fill="#e2e8f0"/>
    <text x="${c}" y="${c + 24}" text-anchor="middle" fill="#e2e8f0" font-size="13" font-weight="800">${heading.toFixed(0)}°</text>
  </svg>`;
}

export function meterHtml(label: string, value: number, max: number, unit: string, warn = 0.8): string {
  const fraction = clamp(value / Math.max(1e-6, max), 0, 1);
  const tone = fraction >= warn ? 'is-warn' : fraction >= warn * 0.7 ? 'is-caution' : 'is-ok';
  return `<div class="x-meter ${tone}">
    <div class="x-meter-head"><span>${label}</span><strong>${value.toFixed(value < 10 ? 1 : 0)}${unit}</strong></div>
    <div class="x-meter-track"><span style="width:${(fraction * 100).toFixed(1)}%"></span></div>
  </div>`;
}

export interface ExpeditionHudCallbacks {
  onRouteSelect?: (id: string) => void;
  onScout?: (action: ScoutingAction) => void;
  onWeightsChange?: (weights: RouteWeights) => void;
  onQualityModeChange?: (mode: QualityMode) => void;
}

export interface ExpeditionHudOptions extends ExpeditionScenarioInput, ExpeditionHudCallbacks {
  store?: ExpeditionStore | null;
  autoCompute?: boolean;
  initialQuality?: GovernorSnapshot;
}

interface HudPlayerUpdate {
  speedKmh: number;
  altitudeM: number;
  headingDeg: number;
  gradePct: number;
  brakeTempC: number;
  lateralG: number;
}

/**
 * DOM HUD. Mounts a toggle pill immediately; the engine scenario is computed on
 * first open (or precomputed in the background) and then cached.
 */
export class ExpeditionCommandHud {
  private readonly root: HTMLDivElement;
  private readonly options: ExpeditionHudOptions;
  private readonly store: ExpeditionStore | null;
  private scenario: ExpeditionHudScenario | null = null;
  private open = false;
  private activeTab: 'route' | 'gnc' | 'traffic' | 'scout' | 'summits' | 'quality' = 'route';
  private quality: GovernorSnapshot | null;
  private player: HudPlayerUpdate = {
    speedKmh: 0,
    altitudeM: 1250,
    headingDeg: 0,
    gradePct: 0,
    brakeTempC: 28,
    lateralG: 0,
  };
  private lastGncRenderMs = 0;
  private selectedRouteId = '';
  private pinnedRoute = false;
  private saveStatus = 'MEMORY';
  private saveDetail = 'No mirror attached';
  private disposed = false;
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Backslash' && event.shiftKey) {
      event.preventDefault();
      this.toggle();
    }
  };

  constructor(host: HTMLElement, options: ExpeditionHudOptions = {}) {
    this.options = options;
    this.store = options.store ?? null;
    this.quality = options.initialQuality ?? null;
    this.root = document.createElement('div');
    this.root.className = 'x-hud';
    this.root.dataset.open = 'false';
    host.appendChild(this.root);
    this.renderSkeleton();
    this.bindEvents();
    window.addEventListener('keydown', this.onKeyDown);
    void this.loadSave();
    if (options.autoCompute !== false) {
      window.setTimeout(() => this.ensureScenario(), 1400);
    }
  }

  get isOpen(): boolean {
    return this.open;
  }

  get scenarioSnapshot(): ExpeditionHudScenario | null {
    return this.scenario;
  }

  private ensureScenario(): ExpeditionHudScenario {
    if (!this.scenario) {
      this.scenario = buildExpeditionScenario(this.options);
      this.selectedRouteId = this.scenario.selectedRouteId;
      this.renderAll();
      if (this.open) this.renderPanel();
    }
    return this.scenario;
  }

  private renderSkeleton(): void {
    this.root.innerHTML = `
      <button class="x-hud-toggle x-btn x-btn-primary" data-x-toggle type="button" aria-expanded="false">
        <span class="x-hud-toggle-dot"></span> Expedition <span class="x-fps-pill" data-x-fps-pill>-- FPS</span>
      </button>
      <section class="x-hud-panel" role="dialog" aria-label="Expedition command center" data-x-panel-root>
        <header class="x-hud-header">
          <div>
            <div class="x-hud-kicker">Offline command</div>
            <h2 class="x-hud-title">Expedition Console</h2>
          </div>
          <div class="x-hud-header-actions">
            <span class="x-badge" data-x-save>MEMORY</span>
            <button class="x-icon-btn" data-x-close type="button" aria-label="Close expedition console">✕</button>
          </div>
        </header>
        <nav class="x-tabs" role="tablist" aria-label="Expedition sections">
          <button class="x-tab is-active" role="tab" data-x-tab="route" type="button">Route</button>
          <button class="x-tab" role="tab" data-x-tab="gnc" type="button">GNC</button>
          <button class="x-tab" role="tab" data-x-tab="traffic" type="button">Traffic</button>
          <button class="x-tab" role="tab" data-x-tab="scout" type="button">Scout</button>
          <button class="x-tab" role="tab" data-x-tab="summits" type="button">Summits</button>
          <button class="x-tab" role="tab" data-x-tab="quality" type="button">Quality</button>
        </nav>
        <div class="x-hud-content">
          <div class="x-panel is-active" data-x-panel="route">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Pareto Route Planner</h3><span class="x-badge" data-x-route-count>0 routes</span></div>
              <div class="x-card-content">
                <div class="x-sliders" data-x-sliders>
                  <label class="x-slider-row">Time <output data-x-weight-out="time">1.00</output><input type="range" min="0" max="1" step="0.05" value="1" data-x-weight="time"></label>
                  <label class="x-slider-row">Toll / fuel <output data-x-weight-out="cost">0.35</output><input type="range" min="0" max="1" step="0.05" value="0.35" data-x-weight="cost"></label>
                  <label class="x-slider-row">Hazard <output data-x-weight-out="hazard">0.60</output><input type="range" min="0" max="1" step="0.05" value="0.6" data-x-weight="hazard"></label>
                </div>
                <div class="x-route-list" data-x-routes></div>
              </div>
            </div>
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Router Telemetry</h3><span class="x-badge x-badge-muted">TDCH</span></div>
              <div class="x-card-content x-metric-grid" data-x-router-stats></div>
            </div>
          </div>
          <div class="x-panel" data-x-panel="gnc">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Guidance · Navigation · Control</h3><span class="x-badge x-badge-muted" data-x-gnc-speed>0 km/h</span></div>
              <div class="x-card-content x-gnc-layout">
                <div data-x-compass></div>
                <div class="x-gnc-metrics" data-x-gnc-metrics></div>
              </div>
            </div>
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Brake Thermal &amp; HJB Envelope</h3><span class="x-badge" data-x-hjb-speed>--</span></div>
              <div class="x-card-content" data-x-gauges></div>
            </div>
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Atmosphere</h3><span class="x-badge x-badge-sky" data-x-atmosphere-badge>--</span></div>
              <div class="x-card-content" data-x-atmosphere></div>
            </div>
          </div>
          <div class="x-panel" data-x-panel="traffic">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Toll-Plaza Shockwave</h3><span class="x-badge x-badge-warn" data-x-queue>0 veh</span></div>
              <div class="x-card-content" data-x-traffic></div>
            </div>
          </div>
          <div class="x-panel" data-x-panel="scout">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Fog-of-War Belief</h3><span class="x-badge" data-x-ess>ESS --</span></div>
              <div class="x-card-content">
                <div class="x-belief-list" data-x-belief></div>
                <div class="x-scout-actions" data-x-scout-actions></div>
              </div>
            </div>
          </div>
          <div class="x-panel" data-x-panel="summits">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Summit Climb Stages</h3><span class="x-badge x-badge-muted">Morse-Smale</span></div>
              <div class="x-card-content x-summit-list" data-x-summits></div>
            </div>
          </div>
          <div class="x-panel" data-x-panel="quality">
            <div class="x-card">
              <div class="x-card-header"><h3 class="x-card-title">Adaptive Frame Governor</h3><span class="x-badge x-badge-active" data-x-fps>-- FPS</span></div>
              <div class="x-card-content">
                <div class="x-segmented" data-x-quality-modes></div>
                <div class="x-metric-grid" data-x-quality-metrics></div>
                <div class="x-hint" data-x-quality-hint>Hardware probe pending.</div>
              </div>
            </div>
          </div>
        </div>
        <footer class="x-hud-footer">
          <span data-x-footer>Offline · engines idle</span>
          <span class="x-hud-footer-dot"></span>
          <span data-x-footer-save>Memory only</span>
        </footer>
      </section>
    `;
  }

  private bindEvents(): void {
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-x-toggle]')) {
        this.toggle();
      } else if (target.closest('[data-x-close]')) {
        this.setOpen(false);
      } else if (target.closest('[data-x-tab]')) {
        const tab = target.closest<HTMLElement>('[data-x-tab]')!.dataset.xTab as typeof this.activeTab;
        this.activeTab = tab;
        this.renderTabs();
        this.renderPanel();
      } else if (target.closest('[data-x-route-id]')) {
        const id = target.closest<HTMLElement>('[data-x-route-id]')!.dataset.xRouteId!;
        this.selectedRouteId = id;
        this.pinnedRoute = true;
        this.renderRoutes();
        this.options.onRouteSelect?.(id);
        void this.persist({ selectedRoute: id });
      } else if (target.closest('[data-x-scout]')) {
        const action = target.closest<HTMLElement>('[data-x-scout]')!.dataset.xScout as ScoutingAction;
        this.runScout(action);
      } else if (target.closest('[data-x-quality-mode]')) {
        const mode = target.closest<HTMLElement>('[data-x-quality-mode]')!.dataset.xQualityMode as QualityMode;
        this.options.onQualityModeChange?.(mode);
        if (this.quality) {
          this.quality = { ...this.quality, mode };
          this.renderQuality();
        }
      }
    });
    this.root.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      const key = input.dataset.xWeight as keyof RouteWeights | undefined;
      if (!key) return;
      const scenario = this.ensureScenario();
      scenario.weights = adjustWeights(scenario.weights, key, Number(input.value));
      const out = this.root.querySelector<HTMLOutputElement>(`[data-x-weight-out="${key}"]`);
      if (out) out.textContent = scenario.weights[key].toFixed(2);
      if (!this.pinnedRoute) this.selectedRouteId = rankRoutesByWeights(scenario.routes, scenario.weights)[0]?.id ?? '';
      this.renderRoutes();
      this.options.onWeightsChange?.(scenario.weights);
    });
  }

  private renderTabs(): void {
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-x-tab]')) {
      button.classList.toggle('is-active', button.dataset.xTab === this.activeTab);
      button.setAttribute('aria-selected', button.dataset.xTab === this.activeTab ? 'true' : 'false');
    }
    for (const panel of this.root.querySelectorAll<HTMLElement>('[data-x-panel]')) {
      panel.classList.toggle('is-active', panel.dataset.xPanel === this.activeTab);
    }
  }

  private renderPanel(): void {
    if (this.activeTab === 'quality') {
      this.renderQuality();
      return;
    }
    if (!this.scenario) {
      const panel = this.root.querySelector<HTMLElement>(`[data-x-panel="${this.activeTab}"]`);
      if (panel) panel.querySelector('.x-loading')?.remove();
      if (panel && !panel.querySelector('.x-loading')) {
        const loading = document.createElement('div');
        loading.className = 'x-loading';
        loading.textContent = 'Computing engines…';
        panel.prepend(loading);
      }
      this.ensureScenario();
      return;
    }
    this.renderAll();
  }

  private renderAll(): void {
    this.renderRoutes();
    this.renderGnc();
    this.renderTraffic();
    this.renderScout();
    this.renderSummits();
    this.renderAtmosphere();
    this.renderRouterStats();
    this.renderQuality();
    this.renderFooter();
    this.renderSaveBadge();
  }

  private renderRoutes(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const list = this.root.querySelector<HTMLElement>('[data-x-routes]');
    const count = this.root.querySelector<HTMLElement>('[data-x-route-count]');
    if (count) count.textContent = `${scenario.routes.length} routes`;
    if (!list) return;
    const ranked = rankRoutesByWeights(scenario.routes, scenario.weights);
    list.innerHTML = ranked
      .map((route, index) => {
        const selected = route.id === this.selectedRouteId;
        return `<div class="x-route ${selected ? 'is-selected' : ''}" data-x-route-id="${route.id}">
          <div class="x-route-main">
            <div class="x-route-label"><span class="x-route-rank">${index + 1}</span>${route.label}</div>
            <div class="x-route-metrics">
              <span>${formatDurationMin(route.timeMin)}</span>
              <span>${formatInr(route.costInr)}</span>
              <span>hazard ${route.hazard.toFixed(2)}</span>
              <span>${route.packetBytes} B</span>
            </div>
          </div>
          <span class="x-badge ${selected ? 'x-badge-active' : 'x-badge-muted'}">${selected ? 'SELECTED' : 'SELECT'}</span>
        </div>`;
      })
      .join('');
    const save = this.root.querySelector<HTMLElement>('[data-x-save]');
    if (save) save.textContent = this.saveStatus;
  }

  private renderRouterStats(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const host = this.root.querySelector<HTMLElement>('[data-x-router-stats]');
    if (!host) return;
    const { routeGraphStats, timingsMs } = scenario;
    const fastestPacket = scenario.routes.length
      ? Math.min(...scenario.routes.map((r) => r.packetBytes))
      : 0;
    host.innerHTML = `
      <div class="x-metric"><span>Graph</span><strong>${routeGraphStats.nodes} nodes · ${routeGraphStats.edges} edges</strong></div>
      <div class="x-metric"><span>CH shortcuts</span><strong>${routeGraphStats.shortcutLabels}</strong></div>
      <div class="x-metric"><span>Time buckets</span><strong>${routeGraphStats.bucketCount}</strong></div>
      <div class="x-metric"><span>Query · best/7</span><strong>${timingsMs.routerQuery.toFixed(2)} ms</strong></div>
      <div class="x-metric"><span>Preprocess</span><strong>${timingsMs.routerBuild.toFixed(0)} ms</strong></div>
      <div class="x-metric"><span>Packet</span><strong>${fastestPacket} B / 2560</strong></div>
    `;
  }

  private renderGnc(): void {
    const scenario = this.scenario;
    const compass = this.root.querySelector<HTMLElement>('[data-x-compass]');
    if (compass) compass.innerHTML = compassSvg(this.player.headingDeg, 138);
    const metrics = this.root.querySelector<HTMLElement>('[data-x-gnc-metrics]');
    const speedBadge = this.root.querySelector<HTMLElement>('[data-x-gnc-speed]');
    if (speedBadge) speedBadge.textContent = `${this.player.speedKmh.toFixed(0)} km/h`;
    if (metrics) {
      metrics.innerHTML = `
        <div class="x-metric"><span>Altitude</span><strong>${this.player.altitudeM.toFixed(0)} m</strong></div>
        <div class="x-metric"><span>Grade</span><strong>${formatSignedPct(this.player.gradePct)}</strong></div>
        <div class="x-metric"><span>Lateral</span><strong>${this.player.lateralG.toFixed(2)} g</strong></div>
        <div class="x-metric"><span>Brake rotor</span><strong>${this.player.brakeTempC.toFixed(0)} °C</strong></div>
        <div class="x-metric"><span>Brake fade</span><strong>${(brakeFadeRisk(this.player.brakeTempC) * 100).toFixed(0)}%</strong></div>
        <div class="x-metric"><span>Heading</span><strong>${this.player.headingDeg.toFixed(0)}°</strong></div>
      `;
    }
    const gauges = this.root.querySelector<HTMLElement>('[data-x-gauges]');
    if (gauges) {
      const envelope = scenario?.hjbThermalEnvelopeC ?? [20, 680];
      gauges.innerHTML = [
        meterHtml('Rotor temp', this.player.brakeTempC, Math.max(120, envelope[1]), ' °C', 0.75),
        meterHtml('Speed', Math.abs(this.player.speedKmh), 120, ' km/h', 0.9),
        meterHtml('Lateral grip', Math.abs(this.player.lateralG), 1.2, ' g', 0.85),
        meterHazard(this.player.brakeTempC),
      ].join('');
    }
    const hjbBadge = this.root.querySelector<HTMLElement>('[data-x-hjb-speed]');
    if (hjbBadge) hjbBadge.textContent = scenario ? `u* ${scenario.hjbRecommendedSpeedKmh} km/h` : 'u* --';
  }

  private renderTraffic(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const host = this.root.querySelector<HTMLElement>('[data-x-traffic]');
    const queueBadge = this.root.querySelector<HTMLElement>('[data-x-queue]');
    if (queueBadge) queueBadge.textContent = `${scenario.traffic.queueVehicles.toFixed(0)} veh`;
    if (!host) return;
    const traffic = scenario.traffic;
    const packet = encodeDensityVector(traffic.rho, 165);
    host.innerHTML = `
      ${densitySparklineSvg(traffic.rho, 165)}
      <div class="x-metric-grid">
        <div class="x-metric"><span>Mean speed</span><strong>${traffic.meanSpeedKmh.toFixed(1)} km/h</strong></div>
        <div class="x-metric"><span>FASTag queue</span><strong>${(traffic.queueDelayS / 60).toFixed(1)} min</strong></div>
        <div class="x-metric"><span>Main diversion θ</span><strong>${(traffic.thetaMain * 100).toFixed(0)}%</strong></div>
        <div class="x-metric"><span>Shock front</span><strong>cell ${traffic.shockwaveFrontCell}</strong></div>
        <div class="x-metric"><span>Capacity</span><strong>${traffic.capacityVph.toFixed(0)} veh/h</strong></div>
        <div class="x-metric"><span>Slipstream</span><strong>${(meanFieldSlipstreamBonus(80, 165, 72) * 100).toFixed(0)}% fuel</strong></div>
        <div class="x-metric"><span>Density packet</span><strong>${packet.length} B / 500</strong></div>
        <div class="x-metric"><span>Fixed-point residual</span><strong>${traffic.residual.toExponential(1)}</strong></div>
      </div>
      <div class="x-hint">θ is the logit share staying on the tolled road; the queue throttles outflow and pushes the congestion front upstream.</div>
    `;
  }

  private renderScout(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const belief = scenario.belief;
    const host = this.root.querySelector<HTMLElement>('[data-x-belief]');
    const ess = this.root.querySelector<HTMLElement>('[data-x-ess]');
    if (ess) ess.textContent = `ESS ${belief.ess.toFixed(0)} / ${belief.particleCount}`;
    if (host) {
      const rows: Array<[string, { mean: number; std: number; ci95: [number, number] }, number, string]> = [
        ['Tyre wear', belief.tireWear, 1, ''],
        ['Pump stock', belief.pumpFuelL, 60, ' L'],
        ['Landslide risk', belief.landslideRisk, 1, ''],
        ['Fog density', belief.fogDensity, 1, ''],
      ];
      host.innerHTML = rows
        .map(([label, stat, max, unit]) => {
          const fraction = clamp(stat.mean / max, 0, 1);
          return `<div class="x-belief">
            <div class="x-belief-head"><span>${label}</span><strong>${stat.mean.toFixed(2)}${unit} <em>± ${stat.std.toFixed(2)}</em></strong></div>
            <div class="x-belief-track"><span style="width:${(fraction * 100).toFixed(1)}%"></span>
              <i style="left:${(clamp(stat.ci95[0] / max, 0, 1) * 100).toFixed(1)}%; width:${(clamp((stat.ci95[1] - stat.ci95[0]) / max, 0, 1) * 100).toFixed(1)}%"></i>
            </div>
          </div>`;
        })
        .join('') +
        `<div class="x-hint">Recommended speed ${belief.recommendedSpeedKmh.toFixed(0)} km/h · visibility ${belief.visibilityM.mean.toFixed(0)} m · ${belief.uniqueStates} unique particles</div>`;
    }
    const actions = this.root.querySelector<HTMLElement>('[data-x-scout-actions]');
    if (actions) {
      const entries: Array<[ScoutingAction, string]> = [
        ['ask_truckers', 'Ask truckers'],
        ['visit_dhaba', 'Dhaba fuel check'],
        ['inspect_tires', 'Inspect tyres'],
        ['refuel', 'Refuel'],
      ];
      actions.innerHTML = entries
        .map(([action, label]) => `<button class="x-btn x-btn-sm" data-x-scout="${action}" type="button">${label}</button>`)
        .join('');
    }
  }

  private renderSummits(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const host = this.root.querySelector<HTMLElement>('[data-x-summits]');
    if (!host) return;
    if (scenario.summitStages.length === 0) {
      host.innerHTML = '<div class="x-empty">No summit persistence above the noise floor.</div>';
      return;
    }
    host.innerHTML = scenario.summitStages
      .map(
        (stage, index) => `<div class="x-summit">
          <div class="x-summit-index">${index + 1}</div>
          <div class="x-summit-body">
            <div class="x-summit-name">${stage.name}</div>
            <div class="x-summit-meta">km ${stage.summitKm.toFixed(1)} · ${stage.summitElevationM} m · climb ${stage.climbM} m · ${stage.gradePct}% grade</div>
          </div>
          <span class="x-badge x-badge-muted">P ${stage.persistenceM} m</span>
        </div>`
      )
      .join('');
  }

  private renderAtmosphere(): void {
    const scenario = this.scenario;
    if (!scenario) return;
    const badge = this.root.querySelector<HTMLElement>('[data-x-atmosphere-badge]');
    if (badge) badge.textContent = scenario.atmosphere.preset.label;
    const host = this.root.querySelector<HTMLElement>('[data-x-atmosphere]');
    if (!host) return;
    const preset = scenario.atmosphere.preset;
    host.innerHTML = `
      <div class="x-atmo-swatch" style="background:linear-gradient(135deg, rgb(${Math.round(preset.sunColor.x * 255)},${Math.round(preset.sunColor.y * 220)},${Math.round(preset.sunColor.z * 180)}), #0b1220 70%)"></div>
      <div class="x-metric-grid">
        <div class="x-metric"><span>Sun elevation</span><strong>${preset.sunElevationDeg.toFixed(1)}°</strong></div>
        <div class="x-metric"><span>Mie β</span><strong>${(preset.mieBeta * 1e6).toFixed(1)}e-6</strong></div>
        <div class="x-metric"><span>Fog density</span><strong>${preset.fogDensity.toExponential(1)}</strong></div>
        <div class="x-metric"><span>Cloud cover</span><strong>${(preset.cloudCover * 100).toFixed(0)}%</strong></div>
      </div>
      <div class="x-hint">${scenario.atmosphere.description}</div>
    `;
  }

  private renderFooter(): void {
    const scenario = this.scenario;
    const footer = this.root.querySelector<HTMLElement>('[data-x-footer]');
    if (footer && scenario) {
      const total = Object.values(scenario.timingsMs).reduce((a, b) => a + b, 0);
      footer.textContent = `Offline · 5 engines · ${total.toFixed(0)} ms compute · no network`;
    }
    const save = this.root.querySelector<HTMLElement>('[data-x-footer-save]');
    if (save) save.textContent = this.saveDetail;
  }

  private renderSaveBadge(): void {
    const badge = this.root.querySelector<HTMLElement>('[data-x-save]');
    if (badge) {
      badge.textContent = this.saveStatus;
      badge.className = `x-badge ${this.saveStatus.includes('IDB') ? 'x-badge-active' : 'x-badge-muted'}`;
    }
    const footer = this.root.querySelector<HTMLElement>('[data-x-footer-save]');
    if (footer) footer.textContent = this.saveDetail;
  }

  private async loadSave(): Promise<void> {
    if (!this.store) {
      this.saveStatus = 'MEMORY';
      this.saveDetail = 'No persistence mirror attached';
      this.renderSaveBadge();
      return;
    }
    const result = await this.store.load();
    const mirrors = this.store.mirrors;
    this.saveStatus = mirrors.indexedDb ? (mirrors.localStorage ? 'LOCAL + IDB' : 'IDB') : mirrors.localStorage ? 'LOCAL' : 'MEMORY';
    this.saveDetail = result.snapshot
      ? `Restored ${result.snapshot.entries.length} keys from ${result.source}${result.healed.length ? ` · healed ${result.healed.join(', ')}` : ''}`
      : 'No saved expedition yet';
    if (result.snapshot) {
      const selected = result.snapshot.entries.find((entry) => entry.key === 'selectedRoute' && !entry.deleted)?.value;
      if (typeof selected === 'string') this.selectedRouteId = selected;
    }
    this.renderSaveBadge();
    this.renderRoutes();
  }

  private async persist(patch: Record<string, unknown>): Promise<void> {
    if (!this.store) return;
    const result = await this.store.commit((crdt) => {
      for (const [key, value] of Object.entries(patch)) crdt.set(key, value);
      crdt.set('savedAtIso', new Date().toISOString());
    });
    this.saveStatus = result.wroteIndexedDb
      ? result.wroteLocalStorage
        ? 'LOCAL + IDB'
        : 'IDB'
      : result.wroteLocalStorage
        ? 'LOCAL'
        : 'MEMORY';
    this.saveDetail = result.wroteIndexedDb || result.wroteLocalStorage
      ? `Saved ${new Date().toLocaleTimeString()} · ${Object.keys(patch).join(', ')}`
      : 'Save failed: both mirrors unavailable';
    this.renderSaveBadge();
  }

  private runScout(action: ScoutingAction): void {
    const scenario = this.ensureScenario();
    scenario.beliefFilter.step(action);
    scenario.belief = scenario.beliefFilter.summary();
    this.renderScout();
    this.options.onScout?.(action);
    void this.persist({ lastScoutAction: action, lastScoutAt: Date.now() });
  }

  /** Live governor telemetry from the adaptive PID scaler. */
  updateQuality(quality: GovernorSnapshot): void {
    this.quality = quality;
    this.renderQuality();
  }

  private renderQuality(): void {
    const quality = this.quality;
    const pill = this.root.querySelector<HTMLElement>('[data-x-fps-pill]');
    if (pill && quality) pill.textContent = formatFpsPill(quality);
    const badge = this.root.querySelector<HTMLElement>('[data-x-fps]');
    if (badge && quality) {
      badge.textContent = `${Math.round(quality.fps)} FPS · ${quality.emaFrameMs.toFixed(1)} ms`;
    }
    const modes = this.root.querySelector<HTMLElement>('[data-x-quality-modes]');
    if (modes) {
      modes.innerHTML = QUALITY_MODE_OPTIONS.map(
        (option) =>
          `<button class="x-seg-btn ${quality?.mode === option.id ? 'is-active' : ''}" data-x-quality-mode="${option.id}" type="button">${option.label}</button>`
      ).join('');
    }
    const metrics = this.root.querySelector<HTMLElement>('[data-x-quality-metrics]');
    const hint = this.root.querySelector<HTMLElement>('[data-x-quality-hint]');
    if (!quality) {
      if (metrics) metrics.innerHTML = '';
      if (hint) hint.textContent = 'Waiting for the first frame sample from the governor.';
      return;
    }
    const budget = quality.budget;
    if (metrics) {
      const rows: Array<[string, string]> = [
        ['Tier', `${budget.label} · T${budget.tier}`],
        ['Pixel ratio', quality.pixelRatio.toFixed(2)],
        ['EMA frame', `${quality.emaFrameMs.toFixed(1)} ms`],
        ['Detail scale', quality.detailScale.toFixed(2)],
        ['Terrain detail', budget.terrainDetail.toFixed(2)],
        ['Shader octaves', String(budget.shaderOctaves)],
        ['Foliage budget', `${Math.round(budget.foliageDensity * 100)}%`],
        ['Rain streaks', String(budget.rainParticles)],
      ];
      metrics.innerHTML = rows
        .map(
          ([label, value]) =>
            `<div class="x-metric"><span>${label}</span><strong>${value}</strong></div>`
        )
        .join('');
    }
    if (hint) {
      hint.textContent =
        quality.mode === 'auto'
          ? `Auto PID is scaling render resolution inside ${budget.label}. Shadow map ${budget.shadowMapSize || 'off'} · target ${budget.targetFrameMs.toFixed(0)} ms.`
          : `Manual override: ${budget.label}. The PID still trims pixel ratio within the tier's ${budget.pixelRatioMin.toFixed(2)}–${budget.pixelRatioMax.toFixed(2)} range.`;
    }
  }

  update(player: Partial<HudPlayerUpdate>, nowMs = performance.now()): void {
    Object.assign(this.player, player);
    if (this.open && nowMs - this.lastGncRenderMs > 140) {
      this.lastGncRenderMs = nowMs;
      this.renderGnc();
    }
  }

  setOpen(open: boolean): void {
    if (this.disposed) return;
    this.open = open;
    this.root.dataset.open = open ? 'true' : 'false';
    const toggle = this.root.querySelector<HTMLElement>('[data-x-toggle]');
    toggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      // Quality telemetry is independent of the route engines, so opening the
      // console there stays instant even on a Featherweight device.
      if (this.activeTab !== 'quality') this.ensureScenario();
      this.renderPanel();
    }
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }

  /** Writes the current selected route + weights through the save store. */
  async saveNow(): Promise<ExpeditionSnapshot | null> {
    if (!this.store) return null;
    await this.persist({ selectedRoute: this.selectedRouteId, weights: this.scenario?.weights ?? DEFAULT_WEIGHTS });
    return this.store.state.snapshot();
  }
}

/** Small helper kept out of the template literal for readability. */
function meterHazard(brakeTempC: number): string {
  return meterHtml('Fade risk', brakeFadeRisk(brakeTempC) * 100, 100, '%', 0.7);
}

/** Density vector decode helper re-exported for the HUD packet badge. */
export function decodeHudDensity(packet: string, jamDensityVehKm = 165): Float64Array {
  return decodeDensityVector(packet, jamDensityVehKm);
}

/** Deterministic corridor density for the traffic card when no solver is available. */
export function hudCorridorDensity(cells = 140): Float64Array {
  return createCorridorDensity(cells, { freeFlowKmh: 78, jamDensityVehKm: 165, cellLengthM: 120 }, 2026);
}

/** Re-export for callers that only import the HUD. */
export { bucketForTime };
