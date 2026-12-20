/**
 * Himalayan Expedition drawer: shadcn-style Drawer + Tabs + Badge + Slider +
 * Progress + Tooltip primitives implemented in the project's vanilla
 * TypeScript DOM (the repo forbids React/.tsx), with Lucide icons.
 *
 * Tabs:
 *  - Weather & Optics: phase, clock slider, wiper, headlight, grip, night glow
 *  - BRO Slide: single-lane landslide flagman and convoy right-of-way
 *  - Ghost Trial: Ristretto255-verified ghost commitment and telemetry deltas
 */
import {
  AlertTriangle,
  Bus,
  CloudRain,
  Droplets,
  Flag,
  Gauge,
  Lightbulb,
  Mountain,
  Moon,
  Route as RouteIcon,
  ShieldCheck,
  Sun,
  Timer,
  Wind,
  X,
} from 'lucide';
import type { HimalayanConditionState } from '../sim/himalayanConditions';
import type { BroLandslideZone, BroPassageDecision } from '../sim/broLandslide';
import { formatConvoyKind } from '../sim/broLandslide';
import type { GhostComparison, GhostSectorId } from '../sim/ghostTrial';
import { iconSvg } from './lucideIcons';

export type ExpeditionTab = 'weather' | 'bro' | 'ghost';

export interface ExpeditionSnapshot {
  condition: HimalayanConditionState;
  speedKmh: number;
  altitudeM: number;
  zone: BroLandslideZone;
  passage: BroPassageDecision;
  ghostSectorId: GhostSectorId;
  ghostSectorLabel: string;
  ghostVerified: boolean;
  ghostDigestShort: string;
  ghostComparison: GhostComparison;
  ghostFrameCount: number;
}

export interface ExpeditionDrawerOptions {
  host: HTMLElement;
  onSetTimeHours: (hours: number) => void;
  onResetGhost: () => void;
}

function pct(value: number, max = 1): string {
  const v = Math.max(0, Math.min(max, Number.isFinite(value) ? value : 0));
  return `${Math.round((v / max) * 100)}%`;
}

function signed(value: number, digits = 1, unit = ''): string {
  const v = Number.isFinite(value) ? value : 0;
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${unit ? ` ${unit}` : ''}`;
}

function shortPhase(phase: HimalayanConditionState['phase']): string {
  switch (phase) {
    case 'golden_dawn':
      return 'DAWN';
    case 'crisp_afternoon':
      return 'DAY';
    case 'monsoon_mist':
      return 'RAIN';
    case 'mountain_twilight':
      return 'DUSK';
    case 'mountain_night':
      return 'NIGHT';
  }
}

function clockLabel(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
}

export class ExpeditionDrawer {
  readonly el: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private readonly scrim: HTMLElement;
  private tab: ExpeditionTab = 'weather';
  private open = false;
  private lastRenderMs = 0;
  private latest: ExpeditionSnapshot | null = null;
  private sliderActive = false;

  constructor(private readonly options: ExpeditionDrawerOptions) {
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    options.host.appendChild(this.el);
    this.trigger = this.el.querySelector<HTMLButtonElement>('#expedition-trigger')!;
    this.scrim = this.el.querySelector<HTMLElement>('#expedition-scrim')!;
    this.bind();
  }

  get isOpen(): boolean {
    return this.open;
  }

  get activeTab(): ExpeditionTab {
    return this.tab;
  }

  openDrawer(tab: ExpeditionTab = this.tab): void {
    this.tab = tab;
    this.open = true;
    this.scrim.classList.remove('hidden');
    this.scrim.dataset.open = 'true';
    this.syncTabs();
    this.render(true);
  }

  close(): void {
    this.open = false;
    this.scrim.classList.add('hidden');
    this.scrim.dataset.open = 'false';
  }

  toggle(tab: ExpeditionTab = this.tab): void {
    if (this.open && this.tab === tab) this.close();
    else this.openDrawer(tab);
  }

  /** Throttled snapshot render; trigger badge always stays live. */
  update(snapshot: ExpeditionSnapshot, nowMs = performance.now()): void {
    this.latest = snapshot;
    const badge = this.el.querySelector('#expedition-trigger-badge');
    if (badge) {
      badge.textContent = `${shortPhase(snapshot.condition.phase)} ${clockLabel(snapshot.condition.hours)}`;
    }
    if (!this.open) return;
    if (nowMs - this.lastRenderMs < 220) return;
    this.lastRenderMs = nowMs;
    this.render(false);
  }

  private template(): string {
    return `
      <div class="expedition-root">
        <button type="button" id="expedition-trigger" class="expedition-trigger" data-tooltip="Himalayan Expedition control · Shift+X">
          ${iconSvg(Mountain, { size: 14 })}
          <span>EXPEDITION</span>
          <span id="expedition-trigger-badge" class="expedition-trigger-badge">DAY 14:30</span>
        </button>

        <div id="expedition-scrim" class="garage-scrim expedition-scrim hidden" data-open="false">
          <aside class="garage-panel expedition-panel" role="dialog" aria-modal="true" aria-labelledby="expedition-title">
            <header class="garage-head">
              <div class="garage-head-copy">
                <div class="garage-kicker">${iconSvg(Mountain, { size: 11 })} HIMALAYAN EXPEDITION CONTROL</div>
                <h2 id="expedition-title" class="garage-title">Weather <span class="garage-title-sep">/</span> BRO <span class="garage-title-sep">/</span> Ghost</h2>
              </div>
              <button type="button" class="garage-close" data-expedition-close aria-label="Close expedition drawer">
                ${iconSvg(X, { size: 15 })}
              </button>
            </header>

            <div class="garage-tabs" role="tablist" aria-label="Expedition sections">
              <button type="button" role="tab" class="garage-tab" data-expedition-tab="weather" aria-selected="true" aria-controls="expedition-panel-weather">
                ${iconSvg(CloudRain, { size: 13 })} Weather &amp; Optics
              </button>
              <button type="button" role="tab" class="garage-tab" data-expedition-tab="bro" aria-selected="false" aria-controls="expedition-panel-bro">
                ${iconSvg(Bus, { size: 13 })} BRO Slide
              </button>
              <button type="button" role="tab" class="garage-tab" data-expedition-tab="ghost" aria-selected="false" aria-controls="expedition-panel-ghost">
                ${iconSvg(Timer, { size: 13 })} Ghost Trial
              </button>
            </div>

            <div class="garage-body">
              <section id="expedition-panel-weather" class="garage-section" role="tabpanel" data-expedition-panel="weather">
                <div class="expedition-hero">
                  <span id="exp-phase-badge" class="expedition-badge is-amber">DAWN</span>
                  <span id="exp-clock" class="expedition-clock">14:30</span>
                  <span id="exp-altitude" class="expedition-muted">1,560 m ASL</span>
                </div>
                <p id="exp-phase-label" class="expedition-phase-label">Crisp Afternoon · deep blue Shivalik visibility</p>

                <label class="expedition-slider-row">
                  <span class="expedition-slider-head">
                    <span>${iconSvg(Sun, { size: 11 })} TIME OF DAY</span>
                    <em id="exp-time-value">14:30</em>
                  </span>
                  <input id="exp-time-slider" class="expedition-slider" type="range" min="0" max="24" step="0.25" value="14.5" aria-label="Time of day" />
                  <span class="expedition-slider-scale"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></span>
                </label>

                <div class="expedition-progress-list">
                  <div class="expedition-progress-row" data-tooltip="Rain-driven wiper cadence">
                    <div class="expedition-progress-head"><span>${iconSvg(Droplets, { size: 10 })} WIPER CADENCE</span><strong id="exp-wiper-value">--</strong></div>
                    <div class="expedition-progress"><span id="exp-wiper-bar" class="is-cyan"></span></div>
                    <div class="expedition-progress-foot"><span id="exp-wiper-mode">PARKED</span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Dual-beam effective throw with fog extinction">
                    <div class="expedition-progress-head"><span>${iconSvg(Lightbulb, { size: 10 })} HEADLIGHT THROW</span><strong id="exp-beam-value">--</strong></div>
                    <div class="expedition-progress"><span id="exp-beam-bar" class="is-amber"></span></div>
                    <div class="expedition-progress-foot"><span id="exp-beam-mode">OFF</span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Surface friction after water-film and hydroplaning loss">
                    <div class="expedition-progress-head"><span>${iconSvg(Gauge, { size: 10 })} GRIP μ</span><strong id="exp-grip-value">--</strong></div>
                    <div class="expedition-progress"><span id="exp-grip-bar" class="is-green"></span></div>
                    <div class="expedition-progress-foot"><span id="exp-film">--</span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Horne hydroplaning risk rises above the tire-pressure threshold">
                    <div class="expedition-progress-head"><span>${iconSvg(AlertTriangle, { size: 10 })} HYDROPLANING</span><strong id="exp-hydro-value">--</strong></div>
                    <div class="expedition-progress"><span id="exp-hydro-bar" class="is-red"></span></div>
                    <div class="expedition-progress-foot"><span id="exp-hydro-foot">--</span></div>
                  </div>
                </div>

                <div class="expedition-badge-row">
                  <span class="expedition-badge" data-tooltip="Parwanoo cable-car cabin glow">CABLE CAR <strong id="exp-glow-cabins">0%</strong></span>
                  <span class="expedition-badge" data-tooltip="Warm dhaba string lights">DHABA <strong id="exp-glow-dhaba">0%</strong></span>
                  <span class="expedition-badge" data-tooltip="Retro-reflective hairpin chevrons">CHEVRON <strong id="exp-glow-chevron">0%</strong></span>
                  <span class="expedition-badge" data-tooltip="Wet asphalt specular reflectance">SPECULAR <strong id="exp-specular">0%</strong></span>
                </div>
              </section>

              <section id="expedition-panel-bro" class="garage-section" role="tabpanel" data-expedition-panel="bro" hidden>
                <div class="expedition-zone-card">
                  <div class="expedition-zone-head">
                    <div>
                      <span class="expedition-kicker">${iconSvg(AlertTriangle, { size: 10 })} BRO SINGLE-LANE CLEARANCE</span>
                      <h3 id="exp-bro-zone" class="expedition-zone-title">--</h3>
                      <span id="exp-bro-km" class="expedition-muted">--</span>
                    </div>
                    <span id="exp-bro-hazard" class="expedition-badge is-red">ROCKFALL</span>
                  </div>

                  <div class="expedition-signal-row">
                    <span id="exp-bro-signal" class="expedition-signal is-red"><i></i> RED</span>
                    <span id="exp-bro-action" class="expedition-badge is-amber">HOLD</span>
                    <span id="exp-bro-wait" class="expedition-wait">wait -- s</span>
                  </div>

                  <div class="expedition-progress"><span id="exp-bro-progress" class="is-amber"></span></div>
                  <div class="expedition-progress-foot"><span id="exp-bro-row">Right of way: --</span></div>
                  <p id="exp-bro-reason" class="expedition-reason">--</p>
                </div>

                <div class="expedition-section-head">
                  <span class="garage-section-title">ONCOMING CONVOY QUEUE</span>
                  <span class="garage-section-sub">HRTC Volvo · apple trucks yield priority</span>
                </div>
                <div id="exp-bro-convoy" class="expedition-convoy-list">
                  <div class="expedition-convoy-empty">No convoy within the braking envelope.</div>
                </div>
              </section>

              <section id="expedition-panel-ghost" class="garage-section" role="tabpanel" data-expedition-panel="ghost" hidden>
                <div class="expedition-zone-card">
                  <div class="expedition-zone-head">
                    <div>
                      <span class="expedition-kicker">${iconSvg(RouteIcon, { size: 10 })} GHOST CAR TIME TRIAL</span>
                      <h3 id="exp-ghost-sector" class="expedition-zone-title">--</h3>
                      <span id="exp-ghost-frames" class="expedition-muted">-- frames</span>
                    </div>
                    <span id="exp-ghost-verified" class="expedition-badge is-green">${iconSvg(ShieldCheck, { size: 10 })} VERIFIED</span>
                  </div>
                  <div class="expedition-digest-row">
                    <span class="expedition-muted">Ristretto255 commitment</span>
                    <code id="exp-ghost-digest" class="expedition-digest">--</code>
                  </div>
                  <div class="expedition-signal-row">
                    <span id="exp-ghost-verdict" class="expedition-badge is-amber">EVEN</span>
                    <span class="expedition-muted">distance-aligned telemetry comparator</span>
                  </div>
                </div>

                <div class="expedition-progress-list">
                  <div class="expedition-progress-row" data-tooltip="Average speed delta across aligned samples">
                    <div class="expedition-progress-head"><span>${iconSvg(Gauge, { size: 10 })} AVG SPEED Δ</span><strong id="exp-ghost-avg">--</strong></div>
                    <div class="expedition-progress"><span id="exp-ghost-avg-bar" class="is-cyan"></span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Speed delta where lateral load peaks in corners">
                    <div class="expedition-progress-head"><span>${iconSvg(Wind, { size: 10 })} CORNERING Δ</span><strong id="exp-ghost-corner">--</strong></div>
                    <div class="expedition-progress"><span id="exp-ghost-corner-bar" class="is-amber"></span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Positive = you brake later than the ghost">
                    <div class="expedition-progress-head"><span>${iconSvg(Flag, { size: 10 })} BRAKING POINT Δ</span><strong id="exp-ghost-brake">--</strong></div>
                    <div class="expedition-progress"><span id="exp-ghost-brake-bar" class="is-red"></span></div>
                  </div>
                  <div class="expedition-progress-row" data-tooltip="Average normalized tire-slip difference">
                    <div class="expedition-progress-head"><span>${iconSvg(Droplets, { size: 10 })} TIRE SLIP Δ</span><strong id="exp-ghost-slip">--</strong></div>
                    <div class="expedition-progress"><span id="exp-ghost-slip-bar" class="is-green"></span></div>
                  </div>
                </div>

                <button type="button" id="exp-ghost-reset" class="garage-apply expedition-reset">
                  ${iconSvg(Moon, { size: 13 })} Reset ghost recording
                </button>
              </section>
            </div>

            <footer class="garage-foot">
              <span class="garage-foot-item">${iconSvg(ShieldCheck, { size: 10 })} RISTRETTO255</span>
              <span class="garage-foot-item">${iconSvg(AlertTriangle, { size: 10 })} BRO NH-5</span>
              <span class="garage-foot-item">${iconSvg(Droplets, { size: 10 })} HORNE μ</span>
            </footer>
          </aside>
        </div>
      </div>
    `;
  }

  private bind(): void {
    this.trigger.addEventListener('click', () => this.toggle());
    this.el.querySelector('[data-expedition-close]')?.addEventListener('click', () => this.close());
    this.scrim.addEventListener('click', (event) => {
      if (event.target === this.scrim) this.close();
    });
    this.el.querySelectorAll<HTMLElement>('[data-expedition-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        this.tab = (button.dataset.expeditionTab as ExpeditionTab) ?? 'weather';
        this.syncTabs();
        this.render(true);
      });
    });
    const slider = this.el.querySelector<HTMLInputElement>('#exp-time-slider');
    slider?.addEventListener('pointerdown', () => {
      this.sliderActive = true;
    });
    slider?.addEventListener('pointerup', () => {
      this.sliderActive = false;
    });
    slider?.addEventListener('input', () => {
      const hours = Number(slider.value);
      const label = this.el.querySelector('#exp-time-value');
      if (label) label.textContent = clockLabel(hours);
      this.options.onSetTimeHours(hours);
    });
    this.el.querySelector('#exp-ghost-reset')?.addEventListener('click', () => {
      this.options.onResetGhost();
    });
    document.addEventListener('keydown', (event) => {
      if (event.shiftKey && event.code === 'KeyX') {
        event.preventDefault();
        this.toggle();
      } else if (this.open && event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
  }

  private syncTabs(): void {
    this.el.querySelectorAll<HTMLElement>('[data-expedition-tab]').forEach((button) => {
      const active = button.dataset.expeditionTab === this.tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    this.el.querySelectorAll<HTMLElement>('[data-expedition-panel]').forEach((panel) => {
      const active = panel.dataset.expeditionPanel === this.tab;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
  }

  private setText(id: string, value: string): void {
    const node = this.el.querySelector(`#${id}`);
    if (node) node.textContent = value;
  }

  private setBar(id: string, value: number, max = 1): void {
    const node = this.el.querySelector<HTMLElement>(`#${id}`);
    if (node) node.style.width = pct(value, max);
  }

  private setClass(id: string, className: string, enabled: boolean): void {
    this.el.querySelector(`#${id}`)?.classList.toggle(className, enabled);
  }

  private render(force: boolean): void {
    const snap = this.latest;
    if (!snap) return;
    const { condition, passage, ghostComparison: cmp } = snap;

    this.setText('exp-phase-badge', shortPhase(condition.phase));
    this.setText('exp-clock', clockLabel(condition.hours));
    this.setText('exp-altitude', `${Math.round(snap.altitudeM).toLocaleString('en-IN')} m ASL`);
    this.setText('exp-phase-label', condition.label);
    const slider = this.el.querySelector<HTMLInputElement>('#exp-time-slider');
    if (slider && (force || !this.sliderActive)) slider.value = String(condition.hours);
    if (!this.sliderActive) this.setText('exp-time-value', clockLabel(condition.hours));

    this.setText('exp-wiper-mode', condition.wiper.mode.toUpperCase());
    this.setText('exp-wiper-value', `${condition.wiper.sweepsPerMinute}/min`);
    this.setBar('exp-wiper-bar', condition.wiper.sweepsPerMinute, 120);
    this.setText('exp-beam-mode', `${condition.headlight.mode.toUpperCase()} · ${condition.headlight.colorTempK}K`);
    this.setText('exp-beam-value', `${condition.headlight.effectiveRangeM} m`);
    this.setBar('exp-beam-bar', condition.headlight.effectiveRangeM, 300);
    this.setText('exp-grip-value', `μ ${condition.grip.muScale.toFixed(3)}`);
    this.setBar('exp-grip-bar', condition.grip.muScale);
    this.setText('exp-film', `water film ${condition.grip.waterFilmMm.toFixed(3)} mm`);
    this.setText('exp-hydro-value', `${Math.round(condition.grip.hydroplaningRisk * 100)}%`);
    this.setBar('exp-hydro-bar', condition.grip.hydroplaningRisk);
    this.setText(
      'exp-hydro-foot',
      condition.grip.hydroplaningRisk > 0.55
        ? `Aquaplaning risk at ${Math.round(snap.speedKmh)} km/h · ease off`
        : `Speed ${Math.round(snap.speedKmh)} km/h · within drainage envelope`
    );
    this.setText('exp-glow-cabins', `${Math.round(condition.nightGlow.cableCarCabins * 100)}%`);
    this.setText('exp-glow-dhaba', `${Math.round(condition.nightGlow.dhabaStringLights * 100)}%`);
    this.setText('exp-glow-chevron', `${Math.round(condition.nightGlow.chevronMarkers * 100)}%`);
    this.setText('exp-specular', `${Math.round(condition.grip.wetAsphaltSpecular * 100)}%`);

    this.setText('exp-bro-zone', snap.zone.name);
    this.setText('exp-bro-km', `NH-5 · km ${snap.zone.kmMarker} · ${snap.zone.flagman}`);
    this.setText('exp-bro-hazard', snap.zone.hazard.toUpperCase());
    this.setText('exp-bro-signal', passage.flagmanSignal.toUpperCase());
    const signal = this.el.querySelector('#exp-bro-signal');
    if (signal) {
      signal.className = `expedition-signal is-${passage.flagmanSignal}`;
      signal.innerHTML = `<i></i> ${passage.flagmanSignal.toUpperCase()}`;
    }
    this.setText('exp-bro-action', passage.action.toUpperCase());
    this.setClass('exp-bro-action', 'is-green', passage.action === 'proceed');
    this.setClass('exp-bro-action', 'is-red', passage.action === 'yield');
    this.setText('exp-bro-wait', passage.waitSeconds > 0 ? `wait ${passage.waitSeconds.toFixed(0)} s` : 'clear to go');
    this.setBar('exp-bro-progress', passage.waitSeconds > 0 ? 1 - Math.min(1, passage.waitSeconds / (snap.zone.clearanceMinutes * 60)) : 1);
    this.setText(
      'exp-bro-row',
      passage.rightOfWay
        ? `Right of way: ${formatConvoyKind(passage.rightOfWay)} · priority gap ${signed(passage.priorityGap, 0)}`
        : `Right of way: you · single-lane window open`
    );
    this.setText('exp-bro-reason', passage.reason);
    this.renderConvoy(snap);

    this.setText('exp-ghost-sector', snap.ghostSectorLabel);
    this.setText('exp-ghost-frames', `${snap.ghostFrameCount} player frames · verified reference`);
    this.setText('exp-ghost-digest', snap.ghostDigestShort);
    this.setText('exp-ghost-verified', snap.ghostVerified ? 'VERIFIED' : 'UNVERIFIED');
    this.setClass('exp-ghost-verified', 'is-green', snap.ghostVerified);
    this.setClass('exp-ghost-verified', 'is-red', !snap.ghostVerified);
    this.setText('exp-ghost-verdict', cmp.verdict.toUpperCase());
    this.setClass('exp-ghost-verdict', 'is-green', cmp.verdict === 'ahead');
    this.setClass('exp-ghost-verdict', 'is-red', cmp.verdict === 'behind');
    this.setText('exp-ghost-avg', signed(cmp.averageSpeedDeltaKmh, 1, 'km/h'));
    this.setBar('exp-ghost-avg-bar', (cmp.averageSpeedDeltaKmh + 15) / 30);
    this.setText('exp-ghost-corner', signed(cmp.corneringSpeedDeltaKmh, 1, 'km/h'));
    this.setBar('exp-ghost-corner-bar', (cmp.corneringSpeedDeltaKmh + 15) / 30);
    this.setText(
      'exp-ghost-brake',
      cmp.brakingPointDeltaM === null ? 'no braking' : signed(cmp.brakingPointDeltaM, 0, 'm')
    );
    this.setBar('exp-ghost-brake-bar', cmp.brakingPointDeltaM === null ? 0.5 : (cmp.brakingPointDeltaM + 60) / 120);
    this.setText('exp-ghost-slip', signed(cmp.tireSlipDelta, 3));
    this.setBar('exp-ghost-slip-bar', Math.abs(cmp.tireSlipDelta) * 4);
  }

  private renderConvoy(snap: ExpeditionSnapshot): void {
    const host = this.el.querySelector('#exp-bro-convoy');
    if (!host) return;
    const vehicles = snap.passage.rightOfWay ? [snap.passage.rightOfWay] : [];
    if (vehicles.length === 0) {
      host.innerHTML = `<div class="expedition-convoy-empty">No convoy within the braking envelope.</div>`;
      return;
    }
    host.innerHTML = vehicles
      .map(
        (kind) => `
        <div class="expedition-convoy-row">
          <span class="expedition-convoy-icon">${iconSvg(Bus, { size: 13 })}</span>
          <span class="expedition-convoy-name">${formatConvoyKind(kind)}</span>
          <span class="expedition-badge is-amber">RIGHT OF WAY</span>
        </div>`
      )
      .join('');
  }
}
