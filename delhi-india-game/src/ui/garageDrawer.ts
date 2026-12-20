import {
  ChevronRight,
  Car,
  Gauge,
  Map as MapIcon,
  Mountain,
  Route as RouteIcon,
  SlidersHorizontal,
  Thermometer,
  X,
  Zap,
} from 'lucide';
import {
  computePanRouteSummary,
  getPanCityById,
  getPanRouteCityPath,
  PAN_NORTH_INDIA_CITIES,
  PAN_NORTH_INDIA_PRESETS,
} from '../world/panNorthIndiaRoute';
import { VEHICLE_CATALOG, VEHICLE_IDS, type PlayerVehicleId } from '../sim/vehicleCatalog';
import { iconSvg } from './lucideIcons';

export interface GarageVehicleCard {
  id: PlayerVehicleId;
  label: string;
  massKg: number;
  driveForceN: number;
  peakPowerKw: number;
  powerToWeightKwPerT: number;
  thrustToWeightNPerKg: number;
  tireMu: number;
  brakeThermalCapacityKJPerK: number;
  zeroTo100S: number;
  drivetrain: string;
}

const ROTOR_SPECIFIC_HEAT_J_PER_KG_K = 460;
const ROTOR_MASS_FRACTION = 0.085;

export function buildGarageVehicleCards(): GarageVehicleCard[] {
  return VEHICLE_IDS.map((id) => {
    const spec = VEHICLE_CATALOG[id];
    const tonnes = spec.massKg / 1000;
    const accel = spec.driveForceN / spec.massKg;
    return {
      id,
      label: spec.label,
      massKg: spec.massKg,
      driveForceN: spec.driveForceN,
      peakPowerKw: spec.peakPowerKw,
      powerToWeightKwPerT: spec.peakPowerKw / tonnes,
      thrustToWeightNPerKg: spec.driveForceN / spec.massKg,
      tireMu: spec.tireMu,
      brakeThermalCapacityKJPerK:
        (spec.massKg * ROTOR_MASS_FRACTION * ROTOR_SPECIFIC_HEAT_J_PER_KG_K) / 1000,
      zeroTo100S: 100 / 3.6 / accel,
      drivetrain: spec.drivetrain.toUpperCase(),
    };
  });
}

export interface ElevationPoint {
  km: number;
  elevM: number;
  cityId?: string;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function buildRouteElevationSeries(startId: string, endId: string, samplesPerLeg = 14): ElevationPoint[] {
  const path = getPanRouteCityPath(startId, endId);
  if (path.length === 0) return [];
  const out: ElevationPoint[] = [{ km: 0, elevM: path[0].elevation_m, cityId: path[0].id }];
  let km = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const legKm = haversineKm(a.lat, a.lon, b.lat, b.lon) * 1.08;
    for (let k = 1; k <= samplesPerLeg; k++) {
      const u = k / samplesPerLeg;
      out.push({
        km: km + legKm * u,
        elevM: a.elevation_m + (b.elevation_m - a.elevation_m) * u,
        cityId: k === samplesPerLeg ? b.id : undefined,
      });
    }
    km += legKm;
  }
  return out;
}

export interface ElevationPreviewOptions {
  width?: number;
  height?: number;
  className?: string;
}

export function buildElevationPreviewSvg(
  series: readonly ElevationPoint[],
  options: ElevationPreviewOptions = {}
): string {
  const width = options.width ?? 320;
  const height = options.height ?? 96;
  const padX = 10;
  const padY = 14;
  if (series.length < 2) {
    return `<svg class="garage-elevation-svg ${options.className ?? ''}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Route elevation preview"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="#8b8f98" font-size="10">SELECT A ROUTE</text></svg>`;
  }
  const elevations = series.map((p) => p.elevM);
  const minE = Math.min(...elevations);
  const maxE = Math.max(...elevations);
  const spanE = Math.max(50, maxE - minE);
  const maxKm = Math.max(1, series[series.length - 1].km);
  const x = (km: number) => padX + (km / maxKm) * (width - padX * 2);
  const y = (elev: number) => height - padY - ((elev - minE) / spanE) * (height - padY * 2);
  const line = series.map((p) => `${x(p.km).toFixed(1)},${y(p.elevM).toFixed(1)}`).join(' ');
  const area = `${padX},${height - padY} ${line} ${width - padX},${height - padY}`;
  const peak = series.reduce((best, p) => (p.elevM > best.elevM ? p : best), series[0]);
  const cities = series.filter((p) => p.cityId);
  return `
    <svg class="garage-elevation-svg ${options.className ?? ''}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Route elevation preview">
      <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}" stroke="rgba(245,179,1,0.22)" stroke-width="1" />
      <line x1="${padX}" y1="${padY}" x2="${width - padX}" y2="${padY}" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="2 4" />
      <polygon points="${area}" fill="rgba(245,179,1,0.10)" />
      <polyline points="${line}" fill="none" stroke="#f5b301" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />
      ${cities
        .map(
          (p) =>
            `<circle cx="${x(p.km).toFixed(1)}" cy="${y(p.elevM).toFixed(1)}" r="2.2" fill="#0b0c0e" stroke="#f5b301" stroke-width="1.2" />`
        )
        .join('')}
      <circle cx="${x(peak.km).toFixed(1)}" cy="${y(peak.elevM).toFixed(1)}" r="2.6" fill="#ffd166" />
      <text x="${padX}" y="10" fill="#8b8f98" font-size="8.5" font-weight="700">${Math.round(maxE)} m</text>
      <text x="${width - padX}" y="${height - 3}" text-anchor="end" fill="#8b8f98" font-size="8.5" font-weight="700">${maxKm.toFixed(0)} km</text>
    </svg>
  `;
}

export interface GarageRouteSelection {
  startId: string;
  endId: string;
  targetMinutes: number;
}

export interface GarageDrawerOptions {
  host: HTMLElement;
  getSelectedVehicle: () => PlayerVehicleId;
  onSelectVehicle: (id: PlayerVehicleId) => void;
  getRouteSelection: () => GarageRouteSelection;
  onApplyRoute: (selection: GarageRouteSelection) => void;
}

type GarageTab = 'garage' | 'route';

export class GarageRouteDrawer {
  readonly el: HTMLElement;
  private tab: GarageTab = 'garage';
  private startId: string;
  private endId: string;
  private targetMinutes: number;
  private open = false;

  constructor(
    private readonly options: GarageDrawerOptions
  ) {
    const selection = options.getRouteSelection();
    this.startId = selection.startId;
    this.endId = selection.endId;
    this.targetMinutes = selection.targetMinutes;
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    options.host.appendChild(this.el);
    this.bind();
    this.syncVehicleCards();
    this.syncRoutePanel();
    this.syncTabs();
    document.addEventListener(
      'keydown',
      (event) => {
        if (!this.open || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        this.close();
      },
      true
    );
  }

  get isOpen(): boolean {
    return this.open;
  }

  openDrawer(tab: GarageTab = 'garage'): void {
    this.tab = tab;
    this.open = true;
    this.el.dataset.open = 'true';
    this.el.classList.remove('hidden');
    this.syncTabs();
    this.syncVehicleCards();
    this.syncRoutePanel();
    const focusTarget = this.el.querySelector<HTMLElement>(`[data-garage-tab="${tab}"]`);
    focusTarget?.focus();
  }

  close(): void {
    this.open = false;
    this.el.dataset.open = 'false';
    this.el.classList.add('hidden');
  }

  toggle(tab: GarageTab = 'garage'): void {
    if (this.open && this.tab === tab) this.close();
    else this.openDrawer(tab);
  }

  private template(): string {
    const cities = PAN_NORTH_INDIA_CITIES.map(
      (city) => `<option value="${city.id}">${city.name} · ${city.elevation_m} m</option>`
    ).join('');
    return `
      <div id="garage-drawer" class="garage-scrim hidden" data-open="false">
        <aside class="garage-panel" role="dialog" aria-modal="true" aria-labelledby="garage-title">
          <header class="garage-head">
            <div class="garage-head-copy">
              <div class="garage-kicker">${iconSvg(SlidersHorizontal, { size: 11 })} MOTORSPORT CONFIG</div>
              <h2 id="garage-title" class="garage-title">Garage <span class="garage-title-sep">/</span> Route</h2>
            </div>
            <button type="button" class="garage-close" data-garage-close aria-label="Close garage drawer">
              ${iconSvg(X, { size: 15 })}
            </button>
          </header>

          <div class="garage-tabs" role="tablist" aria-label="Garage and route sections">
            <button type="button" role="tab" class="garage-tab" data-garage-tab="garage" aria-selected="true" aria-controls="garage-panel-garage">
              ${iconSvg(Car, { size: 13 })} Garage
            </button>
            <button type="button" role="tab" class="garage-tab" data-garage-tab="route" aria-selected="false" aria-controls="garage-panel-route">
              ${iconSvg(RouteIcon, { size: 13 })} Route Selector
            </button>
          </div>

          <div class="garage-body">
            <section id="garage-panel-garage" class="garage-section" role="tabpanel" data-garage-panel="garage">
              <div class="garage-section-head">
                <span class="garage-section-title">SHOWROOM</span>
                <span class="garage-section-sub">Select a vehicle · specs update live</span>
              </div>
              <div class="garage-card-grid">
                ${buildGarageVehicleCards()
                  .map(
                    (card) => `
                  <button type="button" class="garage-vehicle-card" data-vehicle-id="${card.id}">
                    <div class="garage-vehicle-head">
                      <span class="garage-vehicle-icon">${iconSvg(Car, { size: 16 })}</span>
                      <span class="garage-vehicle-name">${card.label}</span>
                      <span class="garage-vehicle-drive">${card.drivetrain}</span>
                    </div>
                    <div class="garage-vehicle-hero">
                      <span class="garage-vehicle-pwr">${card.powerToWeightKwPerT.toFixed(1)}</span>
                      <span class="garage-vehicle-pwr-unit">kW / t</span>
                    </div>
                    <div class="garage-spec-grid">
                      <div class="garage-spec"><span class="garage-spec-k">MASS</span><span class="garage-spec-v">${card.massKg} kg</span></div>
                      <div class="garage-spec"><span class="garage-spec-k">POWER</span><span class="garage-spec-v">${card.peakPowerKw} kW</span></div>
                      <div class="garage-spec"><span class="garage-spec-k">TIRE μ</span><span class="garage-spec-v">${card.tireMu.toFixed(2)}</span></div>
                      <div class="garage-spec"><span class="garage-spec-k">0–100</span><span class="garage-spec-v">${card.zeroTo100S.toFixed(1)} s</span></div>
                      <div class="garage-spec"><span class="garage-spec-k">${iconSvg(Thermometer, { size: 9 })} ROTOR CAP</span><span class="garage-spec-v">${card.brakeThermalCapacityKJPerK.toFixed(1)} kJ/K</span></div>
                      <div class="garage-spec"><span class="garage-spec-k">THRUST / WT</span><span class="garage-spec-v">${card.thrustToWeightNPerKg.toFixed(2)} N/kg</span></div>
                    </div>
                    <div class="garage-vehicle-foot">
                      <span class="garage-vehicle-active">${iconSvg(Gauge, { size: 10 })} SELECTED</span>
                      <span class="garage-vehicle-enter">${iconSvg(ChevronRight, { size: 11 })}</span>
                    </div>
                  </button>`
                  )
                  .join('')}
              </div>
            </section>

            <section id="garage-panel-route" class="garage-section" role="tabpanel" data-garage-panel="route" hidden>
              <div class="garage-section-head">
                <span class="garage-section-title">ROUTE CORRIDOR</span>
                <span class="garage-section-sub">Elevation preview · Pan-North network</span>
              </div>
              <div class="garage-route-selects">
                <label class="garage-field"><span>ORIGIN</span><select id="garage-start" class="garage-select">${cities}</select></label>
                <span class="garage-route-arrow">${iconSvg(ChevronRight, { size: 13 })}</span>
                <label class="garage-field"><span>DESTINATION</span><select id="garage-end" class="garage-select">${cities}</select></label>
              </div>
              <div class="garage-preset-row" role="group" aria-label="Featured corridors">
                ${PAN_NORTH_INDIA_PRESETS.map(
                  (preset, idx) =>
                    `<button type="button" class="garage-preset" data-garage-preset="${idx}">${preset.label.split(' · ')[0]}</button>`
                ).join('')}
              </div>
              <div class="garage-elevation-card">
                <div class="garage-elevation-head">
                  <span class="garage-elevation-title">${iconSvg(Mountain, { size: 11 })} ELEVATION PROFILE</span>
                  <span id="garage-elevation-stats" class="garage-elevation-stats"></span>
                </div>
                <div id="garage-elevation-host"></div>
                <div id="garage-route-cities" class="garage-route-cities"></div>
              </div>
              <div class="garage-pace-row" role="group" aria-label="Target drive duration">
                <span class="garage-pace-label">PACE</span>
                ${[5, 7, 12].map((m) => `<button type="button" class="garage-pace" data-garage-pace="${m}">${m}m</button>`).join('')}
              </div>
              <button type="button" class="garage-apply" data-garage-apply>
                ${iconSvg(Zap, { size: 14 })} Load corridor into planner
              </button>
              <div id="garage-route-status" class="garage-route-status" role="status"></div>
            </section>
          </div>

          <footer class="garage-foot">
            <span class="garage-foot-item">${iconSvg(MapIcon, { size: 10 })} OSM · OSRM</span>
            <span class="garage-foot-item">${iconSvg(Thermometer, { size: 10 })} ROTOR CAP EST</span>
            <span class="garage-foot-item">${iconSvg(Gauge, { size: 10 })} QUASI-STATIC</span>
          </footer>
        </aside>
      </div>
    `;
  }

  private bind(): void {
    this.el.querySelector('[data-garage-close]')?.addEventListener('click', () => this.close());
    this.el.addEventListener('click', (event) => {
      if (event.target === this.el) this.close();
    });
    this.el.querySelectorAll<HTMLElement>('[data-garage-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        this.tab = (button.dataset.garageTab as GarageTab) ?? 'garage';
        this.syncTabs();
      });
    });
    this.el.querySelectorAll<HTMLElement>('[data-vehicle-id]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.vehicleId as PlayerVehicleId;
        this.options.onSelectVehicle(id);
        this.syncVehicleCards();
      });
    });
    this.el.querySelector<HTMLSelectElement>('#garage-start')?.addEventListener('change', (event) => {
      this.startId = (event.currentTarget as HTMLSelectElement).value;
      this.syncRoutePanel();
    });
    this.el.querySelector<HTMLSelectElement>('#garage-end')?.addEventListener('change', (event) => {
      this.endId = (event.currentTarget as HTMLSelectElement).value;
      this.syncRoutePanel();
    });
    this.el.querySelectorAll<HTMLElement>('[data-garage-preset]').forEach((button) => {
      button.addEventListener('click', () => {
        const preset = PAN_NORTH_INDIA_PRESETS[Number(button.dataset.garagePreset)];
        if (!preset) return;
        this.startId = preset.startId;
        this.endId = preset.endId;
        this.syncRoutePanel();
      });
    });
    this.el.querySelectorAll<HTMLElement>('[data-garage-pace]').forEach((button) => {
      button.addEventListener('click', () => {
        this.targetMinutes = Number(button.dataset.garagePace) || 7;
        this.syncRoutePanel();
      });
    });
    this.el.querySelector('[data-garage-apply]')?.addEventListener('click', () => {
      if (this.startId === this.endId) return;
      this.options.onApplyRoute({
        startId: this.startId,
        endId: this.endId,
        targetMinutes: this.targetMinutes,
      });
      const status = this.el.querySelector('#garage-route-status');
      if (status) status.textContent = 'Corridor sent to the planner · close the drawer and start the drive.';
    });
  }

  private syncTabs(): void {
    this.el.querySelectorAll<HTMLElement>('[data-garage-tab]').forEach((button) => {
      const active = button.dataset.garageTab === this.tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    this.el.querySelectorAll<HTMLElement>('[data-garage-panel]').forEach((panel) => {
      const active = panel.dataset.garagePanel === this.tab;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
  }

  private syncVehicleCards(): void {
    const selected = this.options.getSelectedVehicle();
    this.el.querySelectorAll<HTMLElement>('[data-vehicle-id]').forEach((card) => {
      const active = card.dataset.vehicleId === selected;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    });
  }

  private syncRoutePanel(): void {
    const startSelect = this.el.querySelector<HTMLSelectElement>('#garage-start');
    const endSelect = this.el.querySelector<HTMLSelectElement>('#garage-end');
    if (startSelect) startSelect.value = this.startId;
    if (endSelect) endSelect.value = this.endId;
    this.el.querySelectorAll<HTMLElement>('[data-garage-preset]').forEach((button) => {
      const preset = PAN_NORTH_INDIA_PRESETS[Number(button.dataset.garagePreset)];
      button.classList.toggle('is-active', !!preset && preset.startId === this.startId && preset.endId === this.endId);
    });
    this.el.querySelectorAll<HTMLElement>('[data-garage-pace]').forEach((button) => {
      button.classList.toggle('is-active', Number(button.dataset.garagePace) === this.targetMinutes);
    });

    const sameCity = this.startId === this.endId;
    let series = buildRouteElevationSeries(this.startId, this.endId);
    let roadKm = series.length ? series[series.length - 1].km : 0;
    let gain = series.reduce(
      (sum, point, index) => (index > 0 ? sum + Math.max(0, point.elevM - series[index - 1].elevM) : sum),
      0
    );
    let peak = series.length ? Math.max(...series.map((p) => p.elevM)) : 0;
    if (!sameCity) {
      try {
        const summary = computePanRouteSummary(this.startId, this.endId, this.targetMinutes);
        if (roadKm > 0 && summary.roadKm > 0) {
          const scale = summary.roadKm / roadKm;
          series = series.map((point) => ({ ...point, km: point.km * scale }));
        }
        roadKm = summary.roadKm;
        gain = summary.elevationGainM;
        peak = summary.peakElevationM;
      } catch {
        // Keep the city-interpolated preview when the summary cannot resolve.
      }
    }
    const host = this.el.querySelector('#garage-elevation-host');
    if (host) host.innerHTML = buildElevationPreviewSvg(series);
    const path = getPanRouteCityPath(this.startId, this.endId);
    const start = getPanCityById(this.startId);
    const end = getPanCityById(this.endId);
    const minE = series.length ? Math.min(...series.map((p) => p.elevM)) : 0;
    const maxE = series.length ? Math.max(...series.map((p) => p.elevM)) : 0;
    const stats = this.el.querySelector('#garage-elevation-stats');
    if (stats) {
      stats.textContent = sameCity
        ? 'SELECT TWO DIFFERENT CITIES'
        : `${roadKm.toFixed(0)} km · ${Math.round(gain)} m climb · peak ${Math.round(peak)} m`;
    }
    const cityRow = this.el.querySelector('#garage-route-cities');
    if (cityRow) {
      cityRow.innerHTML = path
        .map((city) => `<span class="garage-city-chip">${city.name}<em>${city.elevation_m} m</em></span>`)
        .join('');
    }
    const status = this.el.querySelector('#garage-route-status');
    if (status) {
      status.textContent = sameCity
        ? 'Origin and destination must differ before the corridor can be loaded.'
        : `${start.name} → ${end.name} · ${roadKm.toFixed(0)} km · ${minE.toFixed(0)}–${maxE.toFixed(0)} m ASL · ${this.targetMinutes} min target`;
    }
    const apply = this.el.querySelector<HTMLButtonElement>('[data-garage-apply]');
    if (apply) {
      apply.disabled = sameCity;
      apply.setAttribute(
        'aria-label',
        sameCity ? 'Select two different cities' : `Load ${start.name} to ${end.name} into the route planner`
      );
    }
  }
}
