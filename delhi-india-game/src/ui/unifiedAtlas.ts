/**
 * Unified Pan-North India atlas: one zoomable SVG map of the single world
 * graph (Gurugram / Delhi through NH-5 to Rampur Bushahr, with the Kasauli
 * ridge spur), a live GPS ribbon, elevation profile and weather zone.
 *
 * Vanilla TypeScript + Lucide icons (shadcn Dialog/Tooltip pattern, no React).
 */
import {
  CloudRain,
  Gauge,
  Home,
  MapPin,
  Minus,
  Moon,
  Mountain,
  Navigation,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Sun,
  X,
} from 'lucide';
import { PAN_NORTH_INDIA_CITIES } from '../world/panNorthIndiaRoute';
import { CALIBRATED_NH5_WAYPOINTS } from '../world/weatherState';
import { iconSvg } from './lucideIcons';

export interface AtlasSnapshot {
  homeLabel: string;
  homeCityId: string;
  currentKm: number;
  destinationLabel: string;
  destinationKm: number;
  weatherZone: string;
  worldClock: string;
  returnEtaMinutes: number;
  returnDistanceKm: number;
  curfewActive: boolean;
}

export interface UnifiedAtlasOptions {
  host: HTMLElement;
  snapshot: AtlasSnapshot;
  onOpenRoutePlanner: () => void;
  onEditHome: () => void;
  onClose?: () => void;
}

interface AtlasNode {
  id: string;
  name: string;
  state?: string;
  lat: number;
  lon: number;
  elevationM: number;
  routeKm: number;
  highway: string;
  major?: boolean;
}

const NH5_NODES: AtlasNode[] = [
  { id: 'gurugram', name: 'Gurugram', state: 'Haryana', lat: 28.4595, lon: 77.0266, elevationM: 217, routeKm: 0, highway: 'NH-48', major: true },
  { id: 'delhi', name: 'Delhi', state: 'Delhi NCR', lat: 28.6139, lon: 77.209, elevationM: 216, routeKm: 29, highway: 'NH-44', major: true },
  { id: 'karnal', name: 'Karnal', state: 'Haryana', lat: 29.5596, lon: 77.3443, elevationM: 243, routeKm: 176, highway: 'NH-44' },
  { id: 'chandigarh', name: 'Chandigarh', state: 'Chandigarh', lat: 30.7333, lon: 76.7666, elevationM: 334, routeKm: 331, highway: 'NH-5', major: true },
  { id: 'pinjore', name: 'Pinjore', state: 'Haryana', lat: 30.7944, lon: 76.9145, elevationM: 428, routeKm: 345, highway: 'NH-5' },
  { id: 'parwanoo', name: 'Parwanoo', state: 'HP', lat: 30.8372, lon: 76.9602, elevationM: 562, routeKm: 359, highway: 'NH-5' },
  { id: 'dharampur', name: 'Dharampur', state: 'HP', lat: 30.8984, lon: 77.0185, elevationM: 1218, routeKm: 372, highway: 'NH-5', major: true },
  { id: 'solan', name: 'Solan', state: 'HP', lat: 30.9045, lon: 77.0967, elevationM: 1550, routeKm: 400, highway: 'NH-5' },
  { id: 'shimla', name: 'Shimla', state: 'HP', lat: 31.1033, lon: 77.1722, elevationM: 2276, routeKm: 404, highway: 'NH-5', major: true },
  { id: 'narkanda', name: 'Narkanda', state: 'HP', lat: 31.257, lon: 77.46, elevationM: 2700, routeKm: 431, highway: 'NH-5', major: true },
  { id: 'rampur', name: 'Rampur Bushahr', state: 'HP', lat: 31.449, lon: 77.63, elevationM: 1020, routeKm: 465, highway: 'NH-5', major: true },
];

const KASAULI_SPUR: AtlasNode[] = [
  { id: 'sanawar', name: 'Sanawar', state: 'HP', lat: 30.889, lon: 76.986, elevationM: 1500, routeKm: 376, highway: 'Spur' },
  { id: 'garkhal', name: 'Garkhal', state: 'HP', lat: 30.878, lon: 76.996, elevationM: 1600, routeKm: 379, highway: 'Spur' },
  { id: 'kasauli', name: 'Kasauli Ridge', state: 'HP', lat: 30.9017, lon: 76.9647, elevationM: 1795, routeKm: 382, highway: 'Spur', major: true },
];

const EXTRA_CITIES = ['manali', 'rishikesh', 'dehradun', 'jaipur', 'amritsar', 'haridwar', 'nainital', 'jammu', 'leh', 'noida', 'ludhiana', 'patiala'];

const MAP_W = 960;
const MAP_H = 600;

interface Projection {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

function buildProjection(): Projection {
  const lats = [...NH5_NODES, ...KASAULI_SPUR].map((n) => n.lat);
  const lons = [...NH5_NODES, ...KASAULI_SPUR].map((n) => n.lon);
  for (const city of PAN_NORTH_INDIA_CITIES) {
    if (!EXTRA_CITIES.includes(city.id)) continue;
    lats.push(city.lat);
    lons.push(city.lon);
  }
  const padLat = 0.6;
  const padLon = 0.7;
  return {
    minLat: Math.min(...lats) - padLat,
    maxLat: Math.max(...lats) + padLat,
    minLon: Math.min(...lons) - padLon,
    maxLon: Math.max(...lons) + padLon,
  };
}

function project(proj: Projection, lat: number, lon: number): { x: number; y: number } {
  return {
    x: ((lon - proj.minLon) / (proj.maxLon - proj.minLon)) * MAP_W,
    y: ((proj.maxLat - lat) / (proj.maxLat - proj.minLat)) * MAP_H,
  };
}

function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

export class UnifiedAtlas {
  readonly el: HTMLElement;
  private snapshot: AtlasSnapshot;
  private proj: Projection;
  private zoom = 1;
  private centerX = MAP_W / 2;
  private centerY = MAP_H / 2;
  private selectedId = 'shimla';
  private open = false;

  constructor(private readonly options: UnifiedAtlasOptions) {
    this.snapshot = options.snapshot;
    this.proj = buildProjection();
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    options.host.appendChild(this.el);
    this.bind();
    this.applyZoom();
    this.renderMarkers();
    this.renderRibbon();
    this.selectCity(this.selectedId);
  }

  get isOpen(): boolean {
    return this.open;
  }

  openAtlas(): void {
    this.open = true;
    this.el.querySelector('#atlas-scrim')?.classList.remove('hidden');
    this.el.querySelector('#atlas-scrim')?.setAttribute('data-open', 'true');
    this.renderMarkers();
    this.renderRibbon();
  }

  close(): void {
    this.open = false;
    this.el.querySelector('#atlas-scrim')?.classList.add('hidden');
    this.el.querySelector('#atlas-scrim')?.setAttribute('data-open', 'false');
    this.options.onClose?.();
  }

  toggle(): void {
    if (this.open) this.close();
    else this.openAtlas();
  }

  update(snapshot: AtlasSnapshot): void {
    this.snapshot = snapshot;
    if (!this.open) return;
    this.renderMarkers();
    this.renderRibbon();
  }

  private nodeById(id: string): AtlasNode | undefined {
    return [...NH5_NODES, ...KASAULI_SPUR].find((n) => n.id === id);
  }

  private positionAlongRoute(routeKm: number): { x: number; y: number } {
    const km = Math.max(0, Math.min(465, routeKm));
    const sorted = NH5_NODES;
    for (let i = 1; i < sorted.length; i++) {
      if (km <= sorted[i].routeKm) {
        const a = sorted[i - 1];
        const b = sorted[i];
        const span = Math.max(1e-6, b.routeKm - a.routeKm);
        const t = (km - a.routeKm) / span;
        const pa = project(this.proj, a.lat, a.lon);
        const pb = project(this.proj, b.lat, b.lon);
        return { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
      }
    }
    const last = sorted[sorted.length - 1];
    return project(this.proj, last.lat, last.lon);
  }

  private renderMarkers(): void {
    const homeCity = this.nodeById(this.snapshot.homeCityId) ?? this.nodeById('gurugram')!;
    const hp = project(this.proj, homeCity.lat, homeCity.lon);
    const current = this.positionAlongRoute(this.snapshot.currentKm);
    const destNode = this.nodeById(this.selectedId) ?? this.nodeById('shimla')!;
    const dp = project(this.proj, destNode.lat, destNode.lon);
    const markerHost = this.el.querySelector('#atlas-markers');
    if (!markerHost) return;
    markerHost.innerHTML = `
      <g class="atlas-marker atlas-marker-home" transform="translate(${hp.x.toFixed(1)} ${hp.y.toFixed(1)})">
        <circle r="13" class="atlas-pulse"></circle>
        <path d="M0,-7 L7,0 L3,0 L3,8 L-3,8 L-3,0 L-7,0 Z" class="atlas-home-glyph"></path>
        <text x="16" y="4">HOME</text>
      </g>
      <g class="atlas-marker atlas-marker-car" transform="translate(${current.x.toFixed(1)} ${current.y.toFixed(1)})">
        <circle r="9" class="atlas-car-ring"></circle>
        <circle r="4" class="atlas-car-dot"></circle>
        <text x="12" y="4">YOU</text>
      </g>
      <g class="atlas-marker atlas-marker-dest" transform="translate(${dp.x.toFixed(1)} ${dp.y.toFixed(1)})">
        <path d="M0,-9 L2.4,-2.4 L9,0 L2.4,2.4 L0,9 L-2.4,2.4 L-9,0 L-2.4,-2.4 Z" class="atlas-dest-glyph"></path>
        <text x="13" y="4">${destNode.name.toUpperCase()}</text>
      </g>
    `;
  }

  private renderRibbon(): void {
    const s = this.snapshot;
    const remainingKm = Math.max(0, s.destinationKm - s.currentKm);
    const etaMin = Math.round((remainingKm / 34) * 60);
    const set = (id: string, text: string) => {
      const node = this.el.querySelector(`#${id}`);
      if (node) node.textContent = text;
    };
    set('atlas-distance', `${remainingKm.toFixed(0)} km to ${s.destinationLabel}`);
    set('atlas-eta', formatMinutes(etaMin));
    set('atlas-weather', s.weatherZone);
    set('atlas-return', `${formatMinutes(s.returnEtaMinutes)} · ${s.returnDistanceKm.toFixed(0)} km home`);
    set('atlas-clock', s.worldClock);
    set('atlas-home-label', s.homeLabel);
    const curfew = this.el.querySelector('#atlas-curfew');
    if (curfew) {
      curfew.classList.toggle('hidden', !s.curfewActive);
    }
    this.renderElevation();
  }

  private renderElevation(): void {
    const host = this.el.querySelector('#atlas-elevation');
    if (!host) return;
    const series = [
      ...CALIBRATED_NH5_WAYPOINTS.map((w) => ({ km: w.roadKm, elev: w.elevationM })),
      { km: 431, elev: 2700 },
      { km: 465, elev: 1020 },
    ].sort((a, b) => a.km - b.km);
    const minKm = 282;
    const maxKm = 465;
    const minE = 200;
    const maxE = 2800;
    const W = 420;
    const H = 92;
    const x = (km: number) => ((km - minKm) / (maxKm - minKm)) * W;
    const y = (e: number) => H - ((e - minE) / (maxE - minE)) * (H - 8) - 4;
    const line = series.map((p) => `${x(p.km).toFixed(1)},${y(p.elev).toFixed(1)}`).join(' ');
    const area = `0,${H} ${line} ${W},${H}`;
    const cursor = Math.max(minKm, Math.min(maxKm, this.snapshot.currentKm));
    host.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="atlas-elevation-svg" role="img" aria-label="NH-5 elevation profile">
        <polygon points="${area}" class="atlas-elevation-area"></polygon>
        <polyline points="${line}" class="atlas-elevation-line"></polyline>
        <line x1="${x(cursor).toFixed(1)}" y1="0" x2="${x(cursor).toFixed(1)}" y2="${H}" class="atlas-elevation-cursor"></line>
      </svg>
      <div class="atlas-elevation-labels"><span>Chandigarh 334 m</span><span>Narkanda 2,700 m</span><span>Rampur 1,020 m</span></div>
    `;
  }

  private selectCity(id: string): void {
    this.selectedId = id;
    const node = this.nodeById(id);
    const host = this.el.querySelector('#atlas-city-detail');
    if (!host) return;
    if (!node) {
      host.innerHTML = `<div class="atlas-detail-empty">Select a city on the map.</div>`;
      return;
    }
    host.innerHTML = `
      <div class="atlas-detail-head">
        <span class="atlas-detail-icon">${iconSvg(Mountain, { size: 14 })}</span>
        <div><strong>${node.name}</strong><em>${node.state ?? 'Himachal'} · ${node.highway}</em></div>
        <span class="expedition-badge is-amber">${Math.round(node.elevationM)} m</span>
      </div>
      <div class="atlas-detail-stats">
        <span><b>${node.routeKm}</b> route km</span>
        <span><b>${Math.max(0, Math.round(node.routeKm - this.snapshot.currentKm))}</b> km from you</span>
      </div>
      <div class="atlas-detail-actions">
        <button type="button" class="destination-chip" data-atlas-zoom="${node.id}">${iconSvg(Navigation, { size: 10 })} Focus</button>
        <button type="button" class="destination-chip" data-atlas-plan="${node.id}">${iconSvg(RouteIcon, { size: 10 })} Route planner</button>
      </div>
    `;
    this.el.querySelectorAll<SVGElement>('[data-city-id]').forEach((el) => {
      el.classList.toggle('is-selected', el.getAttribute('data-city-id') === id);
    });
    this.renderMarkers();
  }

  private applyZoom(): void {
    const svg = this.el.querySelector<SVGSVGElement>('#atlas-svg');
    if (!svg) return;
    const w = MAP_W / this.zoom;
    const h = MAP_H / this.zoom;
    svg.setAttribute(
      'viewBox',
      `${(this.centerX - w / 2).toFixed(1)} ${(this.centerY - h / 2).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`
    );
    const label = this.el.querySelector('#atlas-zoom-label');
    if (label) label.textContent = `${this.zoom.toFixed(1)}×`;
  }

  private bind(): void {
    this.el.querySelector('[data-atlas-close]')?.addEventListener('click', () => this.close());
    this.el.querySelector('#atlas-scrim')?.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).id === 'atlas-scrim') this.close();
    });
    this.el.querySelector('#atlas-zoom-in')?.addEventListener('click', () => {
      this.zoom = Math.min(3.2, this.zoom * 1.35);
      this.applyZoom();
    });
    this.el.querySelector('#atlas-zoom-out')?.addEventListener('click', () => {
      this.zoom = Math.max(1, this.zoom / 1.35);
      this.applyZoom();
    });
    this.el.querySelector('#atlas-zoom-reset')?.addEventListener('click', () => {
      this.zoom = 1;
      this.centerX = MAP_W / 2;
      this.centerY = MAP_H / 2;
      this.applyZoom();
    });
    this.el.querySelector('#atlas-edit-home')?.addEventListener('click', () => {
      this.options.onEditHome();
    });
    this.el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | SVGElement;
      const city = target.closest<SVGElement>('[data-city-id]');
      if (city) {
        this.selectCity(city.getAttribute('data-city-id') ?? 'shimla');
        return;
      }
      const zoomBtn = target.closest<HTMLElement>('[data-atlas-zoom]');
      if (zoomBtn) {
        const node = this.nodeById(zoomBtn.dataset.atlasZoom ?? '');
        if (node) {
          const p = project(this.proj, node.lat, node.lon);
          this.centerX = p.x;
          this.centerY = p.y;
          this.zoom = Math.min(3.2, Math.max(1.6, this.zoom * 1.4));
          this.applyZoom();
        }
        return;
      }
      const plan = target.closest<HTMLElement>('[data-atlas-plan]');
      if (plan) {
        const id = plan.dataset.atlasPlan ?? '';
        if (id) this.selectCity(id);
        this.options.onOpenRoutePlanner();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (this.open && event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
  }

  private template(): string {
    const cityDots = [
      ...NH5_NODES,
      ...KASAULI_SPUR,
      ...PAN_NORTH_INDIA_CITIES.filter((c) => EXTRA_CITIES.includes(c.id)).map((c) => ({
        id: c.id,
        name: c.name,
        state: c.state,
        lat: c.lat,
        lon: c.lon,
        elevationM: c.elevation_m,
        routeKm: 0,
        highway: '',
        major: false,
      })),
    ];
    const dots = cityDots
      .map((node) => {
        const p = project(this.proj, node.lat, node.lon);
        return `
          <g class="atlas-city ${node.major ? 'is-major' : ''}" data-city-id="${node.id}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})">
            <circle r="${node.major ? 5.2 : 3.4}"></circle>
            <text x="${node.major ? 9 : 7}" y="3.5">${node.name}</text>
          </g>`;
      })
      .join('');
    const nh5 = NH5_NODES.map((n) => {
      const p = project(this.proj, n.lat, n.lon);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');
    const spurPts = [NH5_NODES.find((n) => n.id === 'dharampur')!, ...KASAULI_SPUR]
      .map((n) => {
        const p = project(this.proj, n.lat, n.lon);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
    return `
      <div class="atlas-root">
        <div id="atlas-scrim" class="atlas-scrim hidden" data-open="false">
          <section class="atlas-shell" role="dialog" aria-modal="true" aria-labelledby="atlas-title">
            <header class="atlas-head">
              <div>
                <span class="destination-kicker">${iconSvg(MapPin, { size: 11 })} UNIFIED PAN-NORTH ATLAS</span>
                <h2 id="atlas-title" class="destination-title">One World · One Road</h2>
                <p class="destination-sub">Home <span id="atlas-home-label">--</span> · NH-48 → NH-44 → NH-5</p>
              </div>
              <div class="atlas-head-tools">
                <span id="atlas-clock" class="atlas-clock">--:--</span>
                <button type="button" class="destination-chip" id="atlas-edit-home">${iconSvg(Home, { size: 10 })} Home</button>
                <button type="button" class="garage-close" data-atlas-close aria-label="Close atlas">${iconSvg(X, { size: 15 })}</button>
              </div>
            </header>

            <div class="atlas-body">
              <div class="atlas-map-wrap">
                <div class="atlas-map-tools">
                  <button type="button" class="atlas-zoom-btn" id="atlas-zoom-in" aria-label="Zoom in">${iconSvg(Plus, { size: 13 })}</button>
                  <button type="button" class="atlas-zoom-btn" id="atlas-zoom-out" aria-label="Zoom out">${iconSvg(Minus, { size: 13 })}</button>
                  <button type="button" class="atlas-zoom-btn" id="atlas-zoom-reset" aria-label="Reset zoom">${iconSvg(RotateCcw, { size: 12 })}</button>
                  <span id="atlas-zoom-label" class="atlas-zoom-label">1.0×</span>
                </div>
                <svg id="atlas-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" class="atlas-svg" role="img" aria-label="Unified Pan-North India route map">
                  <rect width="${MAP_W}" height="${MAP_H}" class="atlas-bg"></rect>
                  <g class="atlas-graticule">
                    ${[28, 29, 30, 31, 32, 33].map((lat) => { const p = project(this.proj, lat, (this.proj.minLon + this.proj.maxLon) / 2); return `<line x1="0" y1="${p.y.toFixed(1)}" x2="${MAP_W}" y2="${p.y.toFixed(1)}"></line><text x="6" y="${(p.y - 4).toFixed(1)}">${lat}°N</text>`; }).join('')}
                    ${[74, 75, 76, 77, 78, 79].map((lon) => { const p = project(this.proj, (this.proj.minLat + this.proj.maxLat) / 2, lon); return `<line x1="${p.x.toFixed(1)}" y1="0" x2="${p.x.toFixed(1)}" y2="${MAP_H}"></line><text x="${(p.x + 4).toFixed(1)}" y="${MAP_H - 8}">${lon}°E</text>`; }).join('')}
                  </g>
                  <path class="atlas-himalaya-band" d="M 120 120 C 300 60, 560 80, 860 170 L 900 260 C 620 190, 340 200, 150 250 Z"></path>
                  <polyline class="atlas-route-glow" points="${nh5}"></polyline>
                  <polyline class="atlas-route" points="${nh5}"></polyline>
                  <polyline class="atlas-spur" points="${spurPts}"></polyline>
                  <text class="atlas-road-label" x="${project(this.proj, 29.6, 77.1).x}" y="${project(this.proj, 29.6, 77.1).y - 8}">NH-44</text>
                  <text class="atlas-road-label" x="${project(this.proj, 30.8, 77.0).x}" y="${project(this.proj, 30.8, 77.0).y - 8}">NH-5</text>
                  <text class="atlas-road-label is-spur" x="${project(this.proj, 30.86, 76.93).x}" y="${project(this.proj, 30.86, 76.93).y + 14}">Kasauli Spur</text>
                  <g id="atlas-cities">${dots}</g>
                  <g id="atlas-markers"></g>
                </svg>
                <div class="atlas-legend">
                  <span><i class="is-route"></i> NH-5 trunk</span>
                  <span><i class="is-spur"></i> Kasauli spur</span>
                  <span><i class="is-home"></i> Home</span>
                  <span><i class="is-car"></i> You</span>
                </div>
              </div>

              <aside class="atlas-side">
                <div id="atlas-city-detail" class="atlas-detail"></div>
                <div class="atlas-elevation-card">
                  <div class="atlas-elevation-head">${iconSvg(Mountain, { size: 10 })} NH-5 ELEVATION</div>
                  <div id="atlas-elevation"></div>
                </div>
              </aside>
            </div>

            <footer class="atlas-ribbon">
              <span class="atlas-ribbon-item">${iconSvg(Navigation, { size: 11 })} <b id="atlas-distance">--</b></span>
              <span class="atlas-ribbon-item">${iconSvg(Gauge, { size: 11 })} ETA <b id="atlas-eta">--</b></span>
              <span class="atlas-ribbon-item">${iconSvg(CloudRain, { size: 11 })} <b id="atlas-weather">--</b></span>
              <span class="atlas-ribbon-item">${iconSvg(Home, { size: 11 })} RETURN <b id="atlas-return">--</b></span>
              <span id="atlas-curfew" class="expedition-badge is-red hidden">${iconSvg(Moon, { size: 9 })} 12h CURFEW · HEAD HOME</span>
              <span class="atlas-ribbon-item atlas-ribbon-sun">${iconSvg(Sun, { size: 11 })} LIVE ATMOSPHERE</span>
            </footer>
          </section>
        </div>
      </div>
    `;
  }
}
