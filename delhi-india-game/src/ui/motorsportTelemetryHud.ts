import {
  Activity,
  CircleGauge,
  Droplets,
  Gauge,
  Mountain,
  Thermometer,
  TriangleAlert,
  Wind,
  X,
} from 'lucide';
import type { PlayerVehicleState } from '../sim/vehiclePhysics';
import type { RouteMathInspectorState } from '../sim/routeMathEngine';
import { VEHICLE_CATALOG, type PlayerVehicleId } from '../sim/vehicleCatalog';
import { iconSvg } from './lucideIcons';
import {
  estimateFourWheelSlip,
  pushHistory,
  stepCoolantTempC,
  WHEEL_CORNERS,
  type WheelSlipState,
} from './telemetryLogic';

export interface TelemetryHudInput {
  nowMs: number;
  player: PlayerVehicleState;
  mathState: RouteMathInspectorState | null;
  ambientTempC: number;
  vehicleId: PlayerVehicleId;
  longitudinalAccelMps2: number;
}

const CIRCLE_SIZE = 160;
const CIRCLE_CENTER = CIRCLE_SIZE / 2;
const CIRCLE_RADIUS = 62;
const TRAIL_LENGTH = 26;
const PROFILE_LENGTH = 56;
const GAUGE_RADIUS = 26;
const GAUGE_START_DEG = 135;
const GAUGE_SWEEP_DEG = 270;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function polar(cx: number, cy: number, radius: number, degrees: number): [number, number] {
  const rad = (degrees * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
}

function arcPath(cx: number, cy: number, radius: number, startDeg: number, sweepDeg: number): string {
  const [x0, y0] = polar(cx, cy, radius, startDeg);
  const [x1, y1] = polar(cx, cy, radius, startDeg + sweepDeg);
  const largeArc = sweepDeg > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const GAUGE_ARC = arcPath(GAUGE_RADIUS + 8, GAUGE_RADIUS + 8, GAUGE_RADIUS, GAUGE_START_DEG, GAUGE_SWEEP_DEG);
const GAUGE_LENGTH = GAUGE_RADIUS * (GAUGE_SWEEP_DEG * Math.PI) / 180;

function wheelTone(utilization: number): string {
  if (utilization >= 1) return '#ef4444';
  if (utilization >= 0.72) return '#f5b301';
  return '#5eead4';
}

export class MotorsportTelemetryHud {
  readonly el: HTMLElement;
  private open = false;
  private lastRenderMs = -1;
  private coolantC = 84;
  private gTrail: Array<{ x: number; y: number }> = [];
  private peakG = 0;
  private peakAt = { x: 0, y: 0 };
  private elevationHistory: number[] = [];
  private wheelEls = new Map<string, { fill: HTMLElement; value: HTMLElement; row: HTMLElement }>();

  constructor(host: HTMLElement) {
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    host.appendChild(this.el);
    this.mountWheelRows();
    this.el.querySelector('[data-tm-close]')?.addEventListener('click', () => this.toggle(false));
  }

  get isOpen(): boolean {
    return this.open;
  }

  toggle(force?: boolean): boolean {
    this.open = force ?? !this.open;
    this.el.classList.toggle('hidden', !this.open);
    this.el.dataset.open = String(this.open);
    return this.open;
  }

  update(input: TelemetryHudInput): void {
    if (!this.open) return;
    if (this.lastRenderMs >= 0 && input.nowMs - this.lastRenderMs < 90) return;
    const dtS = this.lastRenderMs < 0 ? 0.016 : clamp((input.nowMs - this.lastRenderMs) / 1000, 0.001, 0.5);
    this.lastRenderMs = input.nowMs;

    const math = input.mathState?.samples[input.mathState.samples.length - 1] ?? null;
    const spec = VEHICLE_CATALOG[input.vehicleId];
    const speedMs = Math.max(0, input.player.worldSpeedMs);
    const fallbackLateralG =
      (speedMs * speedMs * Math.tan(clamp(input.player.steerAngle, -0.6, 0.6))) /
      (Math.max(1.2, spec.wheelbaseM) * 9.81);
    const lateralG = math?.lateralG ?? fallbackLateralG;
    const longitudinalG = math?.longitudinalG ?? input.longitudinalAccelMps2 / 9.81;
    const mu = Math.max(0.2, math?.surfaceMu ?? spec.tireMu);
    const totalG = Math.hypot(lateralG, longitudinalG);

    this.renderFrictionCircle(lateralG, longitudinalG, mu, totalG);
    this.renderWheels(input, lateralG, longitudinalG, mu);
    this.renderThermal(input, dtS);
    this.renderProfile(input);
    this.renderSsd(input);
    this.renderFooter(input);
  }

  private template(): string {
    const trackArc = arcPath(GAUGE_RADIUS + 8, GAUGE_RADIUS + 8, GAUGE_RADIUS, GAUGE_START_DEG, GAUGE_SWEEP_DEG);
    return `
      <aside id="motorsport-telemetry" class="tm-hud hidden" data-open="false" aria-label="Motorsport telemetry HUD">
        <header class="tm-head">
          <div class="tm-title">${iconSvg(Activity, { size: 12 })} TELEMETRY <span class="tm-live">LIVE</span></div>
          <button type="button" class="tm-close" data-tm-close aria-label="Hide telemetry HUD">${iconSvg(X, { size: 13 })}</button>
        </header>
        <div class="tm-body">
          <section class="tm-card tm-card-circle">
            <div class="tm-card-head"><span>${iconSvg(CircleGauge, { size: 10 })} G-FORCE</span><span id="tm-peak" class="tm-dim">PEAK 0.00 g</span></div>
            <div class="tm-circle-wrap">
              <svg id="tm-circle" viewBox="0 0 ${CIRCLE_SIZE} ${CIRCLE_SIZE}" width="${CIRCLE_SIZE}" height="${CIRCLE_SIZE}" role="img" aria-label="G-force friction circle">
                <circle cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="${CIRCLE_RADIUS}" fill="rgba(8,9,11,0.55)" stroke="rgba(245,179,1,0.28)" stroke-width="1" />
                <circle cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="${CIRCLE_RADIUS * 0.66}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="1" stroke-dasharray="2 4" />
                <circle cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="${CIRCLE_RADIUS * 0.33}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="1" stroke-dasharray="2 4" />
                <line x1="${CIRCLE_CENTER - CIRCLE_RADIUS}" y1="${CIRCLE_CENTER}" x2="${CIRCLE_CENTER + CIRCLE_RADIUS}" y2="${CIRCLE_CENTER}" stroke="rgba(255,255,255,0.1)" stroke-width="1" />
                <line x1="${CIRCLE_CENTER}" y1="${CIRCLE_CENTER - CIRCLE_RADIUS}" x2="${CIRCLE_CENTER}" y2="${CIRCLE_CENTER + CIRCLE_RADIUS}" stroke="rgba(255,255,255,0.1)" stroke-width="1" />
                <circle id="tm-mu-ring" cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="${CIRCLE_RADIUS}" fill="none" stroke="rgba(94,234,212,0.5)" stroke-width="1.4" stroke-dasharray="5 3" />
                <polyline id="tm-g-trail" points="" fill="none" stroke="rgba(245,179,1,0.45)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                <circle id="tm-g-peak" cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="3.4" fill="none" stroke="rgba(255,209,102,0.7)" stroke-width="1.2" />
                <line id="tm-g-vector" x1="${CIRCLE_CENTER}" y1="${CIRCLE_CENTER}" x2="${CIRCLE_CENTER}" y2="${CIRCLE_CENTER}" stroke="#5eead4" stroke-width="2" stroke-linecap="round" />
                <circle id="tm-g-dot" cx="${CIRCLE_CENTER}" cy="${CIRCLE_CENTER}" r="4.6" fill="#5eead4" />
              </svg>
              <div class="tm-g-readout">
                <div class="tm-g-big"><strong id="tm-g-total">0.00</strong><span>g</span></div>
                <div class="tm-g-split" id="tm-g-split">0.00 LAT · 0.00 LON</div>
              </div>
            </div>
          </section>

          <section class="tm-card tm-card-wheels">
            <div class="tm-card-head"><span>${iconSvg(Gauge, { size: 10 })} 4-WHEEL SLIP</span><span id="tm-mu" class="tm-dim">μ 0.92</span></div>
            <div class="tm-wheels" id="tm-wheels"></div>
          </section>

          <section class="tm-card tm-card-thermal">
            <div class="tm-card-head"><span>${iconSvg(Thermometer, { size: 10 })} THERMAL</span><span id="tm-thermal-state" class="tm-badge is-ok">NOMINAL</span></div>
            <div class="tm-thermal-row">
              <div class="tm-gauge">
                <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
                  <path d="${trackArc}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="4" stroke-linecap="round" />
                  <path id="tm-brake-arc" d="${GAUGE_ARC}" fill="none" stroke="#f5b301" stroke-width="4" stroke-linecap="round" stroke-dasharray="${GAUGE_LENGTH.toFixed(1)}" stroke-dashoffset="${GAUGE_LENGTH.toFixed(1)}" />
                </svg>
                <div class="tm-gauge-read"><strong id="tm-brake">35</strong><span>°C</span><em>BRAKE</em></div>
              </div>
              <div class="tm-gauge">
                <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
                  <path d="${trackArc}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="4" stroke-linecap="round" />
                  <path id="tm-coolant-arc" d="${GAUGE_ARC}" fill="none" stroke="#5eead4" stroke-width="4" stroke-linecap="round" stroke-dasharray="${GAUGE_LENGTH.toFixed(1)}" stroke-dashoffset="${GAUGE_LENGTH.toFixed(1)}" />
                </svg>
                <div class="tm-gauge-read"><strong id="tm-coolant">84</strong><span>°C</span><em>COOLANT</em></div>
              </div>
            </div>
          </section>

          <section class="tm-card tm-card-profile">
            <div class="tm-card-head"><span>${iconSvg(Mountain, { size: 10 })} ALTITUDE / GRADE</span><span id="tm-elev" class="tm-dim">225 m</span></div>
            <svg id="tm-profile" viewBox="0 0 280 64" preserveAspectRatio="none" role="img" aria-label="Altitude history">
              <line x1="4" y1="54" x2="276" y2="54" stroke="rgba(245,179,1,0.2)" stroke-width="1" />
              <line x1="4" y1="10" x2="276" y2="10" stroke="rgba(255,255,255,0.05)" stroke-width="1" stroke-dasharray="2 4" />
              <polyline id="tm-profile-line" points="" fill="none" stroke="#f5b301" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
            </svg>
            <div class="tm-profile-foot"><span id="tm-grade">+0.0%</span><span id="tm-range" class="tm-dim">225–225 m</span></div>
          </section>

          <section class="tm-card tm-card-ssd" id="tm-ssd-card">
            <div class="tm-card-head"><span>${iconSvg(TriangleAlert, { size: 10 })} STOPPING SIGHT</span><span id="tm-ssd-badge" class="tm-badge is-ok">CLEAR</span></div>
            <div class="tm-ssd-row"><span id="tm-ssd-req">0 m</span><span class="tm-ssd-sep">NEEDED /</span><span id="tm-ssd-avail">0 m</span><span class="tm-ssd-sep">VISIBLE</span></div>
            <div class="tm-ssd-track"><div id="tm-ssd-fill" class="tm-ssd-fill" style="width:0%;"></div></div>
            <div id="tm-ssd-note" class="tm-ssd-note">No blind hairpin ahead</div>
          </section>
        </div>
        <footer class="tm-foot">
          <span id="tm-water">${iconSvg(Droplets, { size: 9 })} WATER 0.0 mm</span>
          <span id="tm-hydro">${iconSvg(Wind, { size: 9 })} HYDRO 0 km/h</span>
          <span id="tm-rho">ρ 1.225 kg/m³</span>
        </footer>
      </aside>
    `;
  }

  private mountWheelRows(): void {
    const host = this.el.querySelector('#tm-wheels');
    if (!host) return;
    host.innerHTML = WHEEL_CORNERS.map(
      (corner) => `
        <div class="tm-wheel-row" data-wheel="${corner}">
          <span class="tm-wheel-corner">${corner}</span>
          <div class="tm-wheel-track"><div class="tm-wheel-fill" style="width:0%;"></div></div>
          <span class="tm-wheel-value">0%</span>
        </div>`
    ).join('');
    for (const corner of WHEEL_CORNERS) {
      const row = host.querySelector<HTMLElement>(`[data-wheel="${corner}"]`);
      const fill = row?.querySelector<HTMLElement>('.tm-wheel-fill');
      const value = row?.querySelector<HTMLElement>('.tm-wheel-value');
      if (row && fill && value) this.wheelEls.set(corner, { row, fill, value });
    }
  }

  private renderFrictionCircle(lateralG: number, longitudinalG: number, mu: number, totalG: number): void {
    const scale = CIRCLE_RADIUS / Math.max(1, mu);
    const rawX = lateralG * scale;
    const rawY = -longitudinalG * scale;
    const magnitude = Math.hypot(rawX, rawY);
    const clampScale = magnitude > CIRCLE_RADIUS ? CIRCLE_RADIUS / magnitude : 1;
    const x = rawX * clampScale;
    const y = rawY * clampScale;

    this.gTrail = pushHistory(this.gTrail, { x, y }, TRAIL_LENGTH);
    const trail = this.gTrail.map((p) => `${(CIRCLE_CENTER + p.x).toFixed(1)},${(CIRCLE_CENTER + p.y).toFixed(1)}`).join(' ');
    this.el.querySelector('#tm-g-trail')?.setAttribute('points', trail);
    const vector = this.el.querySelector('#tm-g-vector');
    vector?.setAttribute('x2', (CIRCLE_CENTER + x).toFixed(1));
    vector?.setAttribute('y2', (CIRCLE_CENTER + y).toFixed(1));
    const tone = totalG / mu >= 1 ? '#ef4444' : totalG / mu >= 0.75 ? '#f5b301' : '#5eead4';
    vector?.setAttribute('stroke', tone);
    const dot = this.el.querySelector('#tm-g-dot');
    dot?.setAttribute('cx', (CIRCLE_CENTER + x).toFixed(1));
    dot?.setAttribute('cy', (CIRCLE_CENTER + y).toFixed(1));
    dot?.setAttribute('fill', tone);
    this.el.querySelector('#tm-mu-ring')?.setAttribute('r', (mu * scale).toFixed(1));

    if (totalG > this.peakG) {
      this.peakG = totalG;
      this.peakAt = { x, y };
    }
    const peak = this.el.querySelector('#tm-g-peak');
    peak?.setAttribute('cx', (CIRCLE_CENTER + this.peakAt.x).toFixed(1));
    peak?.setAttribute('cy', (CIRCLE_CENTER + this.peakAt.y).toFixed(1));

    this.setText('#tm-g-total', totalG.toFixed(2));
    this.setText('#tm-g-split', `${Math.abs(lateralG).toFixed(2)} LAT · ${Math.abs(longitudinalG).toFixed(2)} LON`);
    this.setText('#tm-peak', `PEAK ${this.peakG.toFixed(2)} g`);
    this.setText('#tm-mu', `μ ${mu.toFixed(2)}`);
  }

  private renderWheels(input: TelemetryHudInput, lateralG: number, longitudinalG: number, mu: number): void {
    const spec = VEHICLE_CATALOG[input.vehicleId];
    const wheels: WheelSlipState[] = estimateFourWheelSlip({
      massKg: spec.massKg,
      speedKmh: input.player.speedKmh,
      lateralG,
      longitudinalG,
      mu,
      wheelbaseM: spec.wheelbaseM,
      trackM: spec.trackM,
      cgHeightM: spec.cgHeightM,
      frontWeightBias: spec.frontWeightBias,
      drivetrain: spec.drivetrain,
    });
    for (const wheel of wheels) {
      const els = this.wheelEls.get(wheel.corner);
      if (!els) continue;
      const pct = clamp(wheel.utilization * 100, 0, 100);
      els.fill.style.width = `${pct.toFixed(1)}%`;
      els.fill.style.background = wheelTone(wheel.utilization);
      els.value.textContent = `${Math.round(wheel.utilization * 100)}% · ${wheel.slipDeg.toFixed(1)}°`;
      els.row.dataset.state = wheel.saturated ? 'sat' : wheel.utilization >= 0.72 ? 'warn' : 'ok';
    }
  }

  private renderThermal(input: TelemetryHudInput, dtS: number): void {
    this.coolantC = stepCoolantTempC({
      prevC: this.coolantC,
      ambientC: input.ambientTempC,
      engineLoad01: input.player.engineLoad,
      speedKmh: input.player.speedKmh,
      dtS,
    });
    const brakeC = input.player.brakeTempC;
    const brakeFrac = clamp((brakeC - 30) / (700 - 30), 0, 1);
    const coolantFrac = clamp((this.coolantC - 40) / (120 - 40), 0, 1);
    const brakeArc = this.el.querySelector('#tm-brake-arc');
    brakeArc?.setAttribute('stroke-dashoffset', (GAUGE_LENGTH * (1 - brakeFrac)).toFixed(1));
    brakeArc?.setAttribute('stroke', brakeC >= 500 ? '#ef4444' : brakeC >= 320 ? '#f5b301' : '#5eead4');
    const coolantArc = this.el.querySelector('#tm-coolant-arc');
    coolantArc?.setAttribute('stroke-dashoffset', (GAUGE_LENGTH * (1 - coolantFrac)).toFixed(1));
    coolantArc?.setAttribute('stroke', this.coolantC >= 108 ? '#ef4444' : this.coolantC >= 98 ? '#f5b301' : '#5eead4');
    this.setText('#tm-brake', String(Math.round(brakeC)));
    this.setText('#tm-coolant', String(Math.round(this.coolantC)));
    const badge = this.el.querySelector('#tm-thermal-state');
    const hot = brakeC >= 500 || this.coolantC >= 108;
    const warm = brakeC >= 320 || this.coolantC >= 98;
    if (badge) {
      badge.textContent = hot ? 'CRITICAL' : warm ? 'ELEVATED' : 'NOMINAL';
      badge.className = `tm-badge ${hot ? 'is-hot' : warm ? 'is-warn' : 'is-ok'}`;
    }
  }

  private renderProfile(input: TelemetryHudInput): void {
    this.elevationHistory = pushHistory(this.elevationHistory, input.player.gps.elevationM, PROFILE_LENGTH);
    const values = this.elevationHistory;
    const minE = Math.min(...values);
    const maxE = Math.max(...values);
    const span = Math.max(20, maxE - minE);
    const points = values
      .map((elev, index) => {
        const x = 4 + (index / Math.max(1, values.length - 1)) * 272;
        const y = 54 - ((elev - minE) / span) * 44;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    this.el.querySelector('#tm-profile-line')?.setAttribute('points', points);
    this.setText('#tm-elev', `${Math.round(input.player.gps.elevationM)} m`);
    this.setText('#tm-grade', `${input.player.gradientPct >= 0 ? '+' : ''}${input.player.gradientPct.toFixed(1)}% GRADE`);
    this.setText('#tm-range', `${Math.round(minE)}–${Math.round(maxE)} m`);
  }

  private renderSsd(input: TelemetryHudInput): void {
    const sample = input.mathState?.samples[input.mathState.samples.length - 1] ?? null;
    const needed = sample?.ssdM ?? 0;
    const available = sample?.sightAvailableM ?? 0;
    const warning = Boolean(sample?.ssdWarning);
    this.setText('#tm-ssd-req', `${needed} m`);
    this.setText('#tm-ssd-avail', `${available} m`);
    const fill = this.el.querySelector<HTMLElement>('#tm-ssd-fill');
    if (fill) {
      const ratio = available > 0 ? clamp(needed / available, 0, 1) : 0;
      fill.style.width = `${(ratio * 100).toFixed(1)}%`;
      fill.style.background = warning ? '#ef4444' : ratio > 0.8 ? '#f5b301' : '#5eead4';
    }
    const badge = this.el.querySelector('#tm-ssd-badge');
    if (badge) {
      badge.textContent = warning ? 'BLIND HAIRPIN' : sample ? 'CLEAR' : 'NO DATA';
      badge.className = `tm-badge ${warning ? 'is-hot' : sample ? 'is-ok' : 'is-warn'}`;
    }
    const card = this.el.querySelector('#tm-ssd-card');
    card?.classList.toggle('is-alert', warning);
    this.setText(
      '#tm-ssd-note',
      warning
        ? `⚠ SSD ${needed} m exceeds ${available} m sight distance · ease off now`
        : sample
          ? `Margin ${Math.max(0, available - needed)} m · ${input.player.gradientPct >= 0 ? 'climb' : 'descent'} compensated`
          : 'Waiting for route math samples'
    );
  }

  private renderFooter(input: TelemetryHudInput): void {
    const sample = input.mathState?.samples[input.mathState.samples.length - 1] ?? null;
    this.setText('#tm-water', `WATER ${(sample?.waterFilmMm ?? 0).toFixed(1)} mm`);
    this.setText('#tm-hydro', `HYDRO ${sample?.hydroplaningKmh ?? 0} km/h`);
    this.setText('#tm-rho', `ρ ${(sample?.airDensityKgM3 ?? 1.225).toFixed(3)} kg/m³`);
  }

  private setText(selector: string, text: string): void {
    const el = this.el.querySelector(selector);
    if (el) el.textContent = text;
  }
}
