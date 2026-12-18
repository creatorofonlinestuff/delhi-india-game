import * as d3 from 'd3';
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { GpsReading } from '../world/routeGraph';
import {
  CorridorRouteResponse,
  createDefaultShivalikTopo,
  decodeGooglePolyline,
  ShivalikTopoData,
} from '../world/weatherState';

export interface CorridorWaypoint {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
  kmMark: number;
  badge: string;
  color: string;
}

export interface CorridorBranchLine {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  coords: Array<{ lat: number; lng: number }>;
}

export const CORRIDOR_WAYPOINTS: CorridorWaypoint[] = [
  {
    id: 'white_building',
    label: 'Tata Primanti, Sector 72 Gurugram',
    subtitle: 'SPR Start · Origin (0 km)',
    lat: 28.4065,
    lng: 77.0319,
    kmMark: 0,
    badge: '0',
    color: '#0f766e',
  },
  {
    id: 'dwarka_expy',
    label: 'Dwarka Expressway (NH-248BB)',
    subtitle: 'Elevated 8-Lane Viaduct · Gurugram–Delhi Border',
    lat: 28.532,
    lng: 76.972,
    kmMark: 29,
    badge: 'D',
    color: '#0b4ea2',
  },
  {
    id: 'kmp_junction',
    label: 'KMP / WPE Interchange (Asaudah)',
    subtitle: 'EXIT E-09 · Bharatmala Delhi–Katra Cloverleaf',
    lat: 28.838,
    lng: 76.824,
    kmMark: 101,
    badge: 'K',
    color: '#0b4ea2',
  },
  {
    id: 'nh152d_mid',
    label: 'Trans-Haryana (NH-152D)',
    subtitle: 'Greenfield Access-Controlled Expressway',
    lat: 29.91,
    lng: 76.485,
    kmMark: 215,
    badge: 'H',
    color: '#15803d',
  },
  {
    id: 'saha_road',
    label: 'Saha Growth Center (NH-152)',
    subtitle: 'Ambala – Panchkula Approach',
    lat: 30.115,
    lng: 76.82,
    kmMark: 281,
    badge: 'S',
    color: '#15803d',
  },
  {
    id: 'sector_17_chd',
    label: 'Sector 17 Piazza · Chandigarh',
    subtitle: 'Dakshin, Himalaya, Jan & Madhya Marg',
    lat: 30.741,
    lng: 76.779,
    kmMark: 334,
    badge: 'C',
    color: '#b45309',
  },
  {
    id: 'kumarhatti',
    label: 'Kumarhatti – Dharampur (NH-5)',
    subtitle: 'Timber Trail · Giani Da Dhaba · Nahan Rd Turn',
    lat: 30.892,
    lng: 76.994,
    kmMark: 381.5,
    badge: '5',
    color: '#047857',
  },
  {
    id: 'tata_myst',
    label: 'Tata Myst, Kasauli',
    subtitle: 'Luxury Pine Sanctuary · 1,560 m ASL',
    lat: 30.8443,
    lng: 77.0444,
    kmMark: 400,
    badge: '★',
    color: '#dc2626',
  },
];

export const CORRIDOR_BRANCHES: CorridorBranchLine[] = [
  {
    id: 'main_ne5_nh5',
    label: 'Main NE-5 · NH-152D · NH-5',
    color: '#38bdf8',
    coords: [
      { lat: 28.4065, lng: 77.0319 },
      { lat: 28.532, lng: 76.972 },
      { lat: 28.665, lng: 76.968 },
      { lat: 28.838, lng: 76.824 },
      { lat: 29.42, lng: 76.61 },
      { lat: 29.91, lng: 76.485 },
      { lat: 30.115, lng: 76.82 },
      { lat: 30.565, lng: 76.842 },
      { lat: 30.718, lng: 76.835 },
      { lat: 30.805, lng: 76.912 },
      { lat: 30.892, lng: 76.994 },
      { lat: 30.8443, lng: 77.0444 },
    ],
  },
  {
    id: 'gt_road_alt',
    label: 'GT Road (NH-44) Alt',
    color: '#f59e0b',
    dashed: true,
    coords: [
      { lat: 28.838, lng: 76.824 },
      { lat: 29.391, lng: 76.968 },
      { lat: 29.685, lng: 76.99 },
      { lat: 30.115, lng: 76.82 },
    ],
  },
  {
    id: 'chandigarh_grid',
    label: 'Chandigarh Sector Grid',
    color: '#fbbf24',
    coords: [
      { lat: 30.565, lng: 76.842 },
      { lat: 30.715, lng: 76.785 },
      { lat: 30.728, lng: 76.767 },
      { lat: 30.741, lng: 76.779 },
      { lat: 30.752, lng: 76.792 },
      { lat: 30.718, lng: 76.835 },
    ],
  },
  {
    id: 'uttarakhand_spur',
    label: 'Uttarakhand Delhi–Dehradun Expy',
    color: '#34d399',
    coords: [
      { lat: 28.685, lng: 77.018 },
      { lat: 29.45, lng: 77.52 },
      { lat: 30.18, lng: 77.88 },
      { lat: 30.316, lng: 78.032 },
    ],
  },
  {
    id: 'narkanda_ext',
    label: 'NH-5 Shimla–Narkanda Crest',
    color: '#a78bfa',
    dashed: true,
    coords: [
      { lat: 30.8443, lng: 77.0444 },
      { lat: 31.104, lng: 77.173 },
      { lat: 31.258, lng: 77.46 },
    ],
  },
];

let mapsOptionsConfigured = false;

function isQuotaError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');
  return /RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|OverQuotaMapError|QuotaExceededError|429/i.test(
    msg
  );
}

function dispatchQuotaExceeded(detail: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail }));
}

export class GoogleMapsCorridorController {
  private map: google.maps.Map | null = null;
  private vehicleMarker: google.maps.marker.AdvancedMarkerElement | null = null;
  private initialized = false;
  private initializing = false;
  private currentMapType: 'terrain' | 'hybrid' | 'roadmap' = 'terrain';
  private staticBlobUrl: string | null = null;
  private lastRouteInfo: CorridorRouteResponse | null = null;
  private lastTopoInfo: ShivalikTopoData | null = null;
  private d3LonScale: d3.ScaleLinear<number, number> | null = null;
  private d3LatScale: d3.ScaleLinear<number, number> | null = null;

  constructor(
    private mapContainer: HTMLElement,
    private statusEl: HTMLElement,
    private telemetryEl: HTMLElement
  ) {}

  private getApiKey(): string {
    const raw = (import.meta.env as Record<string, string | undefined>)
      .VITE_GOOGLE_MAPS_API_KEY;
    return raw?.trim() ?? '';
  }

  private async fetchCorridorTelemetry(includeRoutesApi: boolean): Promise<{
    route: CorridorRouteResponse;
    topo: ShivalikTopoData;
    staticImageUrl: string | null;
  }> {
    const fallbackRoute: CorridorRouteResponse = {
      encodedPolyline: '',
      distanceKm: 400.0,
      durationMin: 355,
      source: 'calibrated-fallback',
    };
    const fallbackTopo = createDefaultShivalikTopo();

    const [routeRes, topoRes, staticRes] = await Promise.all([
      includeRoutesApi
        ? fetch('/api/maps/route-corridor', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              origin: { lat: 28.4065, lng: 77.0319 },
              destination: { lat: 30.8443, lng: 77.0444 },
            }),
          }).catch(() => null)
        : Promise.resolve(null),
      fetch('/api/maps/shivalik-topo').catch(() => null),
      fetch(`/api/maps/static-nh5?maptype=${encodeURIComponent(this.currentMapType)}`).catch(
        () => null
      ),
    ]);

    let route = fallbackRoute;
    if (routeRes) {
      if (routeRes.status === 429) {
        dispatchQuotaExceeded({ source: 'route-corridor', status: 429 });
      }
      if (routeRes.ok) {
        const parsed = (await routeRes.json().catch(() => null)) as CorridorRouteResponse | null;
        if (parsed) {
          route = parsed;
          if (parsed.quotaExceeded) {
            dispatchQuotaExceeded({ source: 'route-corridor', quotaExceeded: true });
          }
        }
      }
    }

    let topo = fallbackTopo;
    if (topoRes) {
      if (topoRes.status === 429) {
        dispatchQuotaExceeded({ source: 'shivalik-topo', status: 429 });
      }
      if (topoRes.ok) {
        const parsed = (await topoRes.json().catch(() => null)) as ShivalikTopoData | null;
        if (parsed && Array.isArray(parsed.samples)) {
          topo = parsed;
          if (parsed.quotaExceeded) {
            dispatchQuotaExceeded({ source: 'shivalik-topo', quotaExceeded: true });
          }
        }
      }
    }

    let staticImageUrl: string | null = null;
    if (staticRes) {
      if (staticRes.status === 429) {
        dispatchQuotaExceeded({ source: 'static-nh5', status: 429 });
      } else if (staticRes.ok) {
        const ct = staticRes.headers.get('content-type') || '';
        if (ct.startsWith('image/')) {
          const blob = await staticRes.blob().catch(() => null);
          if (blob) {
            if (this.staticBlobUrl) URL.revokeObjectURL(this.staticBlobUrl);
            this.staticBlobUrl = URL.createObjectURL(blob);
            staticImageUrl = this.staticBlobUrl;
          }
        }
      }
    }

    this.lastRouteInfo = route;
    this.lastTopoInfo = topo;
    return { route, topo, staticImageUrl };
  }

  async ensureInitialized(initialGps: GpsReading): Promise<void> {
    this.updateTelemetry(initialGps, 'Current Route');
    if (this.initialized || this.initializing) return;

    this.initializing = true;
    const apiKey = this.getApiKey();
    this.statusEl.textContent = apiKey
      ? 'Fetching Google Routes corridor & NH-5 topography…'
      : 'Loading Planning Hub corridor map…';

    try {
      const { route, topo, staticImageUrl } = await this.fetchCorridorTelemetry(
        Boolean(apiKey)
      );
      const decodedPath = route.encodedPolyline
        ? decodeGooglePolyline(route.encodedPolyline)
        : [];
      const routePath =
        decodedPath.length >= 2
          ? decodedPath
          : CORRIDOR_WAYPOINTS.map((wp) => ({ lat: wp.lat, lng: wp.lng }));

      if (!apiKey) {
        this.statusEl.textContent = `Calibrated corridor (${route.distanceKm} km · ${route.durationMin} min) · NH-5 Climb ${topo.minElevM}–${topo.maxElevM} m ASL (max grade ${topo.maxGradePct}%)`;
        this.renderStaticWaypointsFallback(initialGps, route, topo, staticImageUrl);
        this.initialized = true;
        return;
      }

      if (!mapsOptionsConfigured) {
        setOptions({
          key: apiKey,
          v: 'weekly',
          language: 'en',
          region: 'IN',
        });
        mapsOptionsConfigured = true;
      }

      const [
        { LatLngBounds },
        { Map, Polyline },
        { AdvancedMarkerElement, PinElement },
      ] = await Promise.all([
        importLibrary('core') as Promise<google.maps.CoreLibrary>,
        importLibrary('maps') as Promise<google.maps.MapsLibrary>,
        importLibrary('marker') as Promise<google.maps.MarkerLibrary>,
      ]);

      const center = { lat: initialGps.lat, lng: initialGps.lon };
      this.map = new Map(this.mapContainer, {
        center,
        zoom: 8,
        mapId: 'DEMO_MAP_ID',
        mapTypeId: this.currentMapType,
        mapTypeControl: false,
        streetViewControl: true,
        fullscreenControl: false,
        gestureHandling: 'greedy',
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });

      new Polyline({
        path: routePath,
        geodesic: true,
        strokeColor: '#38bdf8',
        strokeOpacity: 0.94,
        strokeWeight: 4.5,
        map: this.map,
      });

      const bounds = new LatLngBounds();
      for (const branch of CORRIDOR_BRANCHES) {
        if (branch.id === 'main_ne5_nh5') continue;
        new Polyline({
          path: branch.coords,
          geodesic: true,
          strokeColor: branch.color,
          strokeOpacity: branch.dashed ? 0 : 0.88,
          strokeWeight: branch.id === 'chandigarh_grid' ? 3.8 : 3.2,
          icons: branch.dashed
            ? [
                {
                  icon: {
                    path: 'M 0,-1 0,1',
                    strokeOpacity: 0.9,
                    scale: 2.6,
                  },
                  offset: '0',
                  repeat: '12px',
                },
              ]
            : undefined,
          map: this.map,
        });
        for (const pt of branch.coords) {
          bounds.extend(pt);
        }
      }

      const branchPins = [
        ...CORRIDOR_WAYPOINTS,
        {
          id: 'dehradun',
          label: 'Dehradun · Uttarakhand Expy',
          subtitle: 'Eastern Doon Valley Spur',
          lat: 30.316,
          lng: 78.032,
          kmMark: 265,
          badge: 'U',
          color: '#059669',
        },
        {
          id: 'narkanda',
          label: 'Narkanda (NH-5 Crest · 2,700 m)',
          subtitle: 'Alpine Pine Ridge Extension',
          lat: 31.258,
          lng: 77.46,
          kmMark: 465,
          badge: 'N',
          color: '#7c3aed',
        },
      ];

      for (const wp of branchPins) {
        const pos = { lat: wp.lat, lng: wp.lng };
        bounds.extend(pos);
        const pin = new PinElement({
          background: wp.color,
          borderColor: '#ffffff',
          glyphColor: '#ffffff',
          glyphText: wp.badge,
          scale: 0.86,
        });
        const marker = new AdvancedMarkerElement({
          map: this.map,
          position: pos,
          title: `${wp.label} (${wp.kmMark} km)`,
        });
        marker.append(pin);
      }

      const carBadge = document.createElement('div');
      carBadge.style.cssText =
        'padding: 4px 8px; border-radius: 999px; background: #f59e0b; color: #0b111a; border: 2px solid #ffffff; font-size: 11px; font-weight: 900; box-shadow: 0 3px 10px rgba(0,0,0,0.45); white-space: nowrap;';
      carBadge.textContent = 'YOU';

      this.vehicleMarker = new AdvancedMarkerElement({
        map: this.map,
        position: center,
        title: 'Live Vehicle GPS Position',
        zIndex: 999,
      });
      this.vehicleMarker.append(carBadge);

      this.map.fitBounds(bounds, 36);
      this.statusEl.textContent = `Live Google Routes (${route.distanceKm} km · ${route.durationMin} min) · NH-5 Elevation ${topo.minElevM}–${topo.maxElevM} m ASL (${topo.maxGradePct}% max grade)`;
      this.initialized = true;
    } catch (err) {
      if (isQuotaError(err)) {
        dispatchQuotaExceeded({ source: 'maps-js-api' });
      }
      this.statusEl.textContent =
        'Showing calibrated NH-5 & NCR–Kasauli route corridor telemetry.';
      this.renderStaticWaypointsFallback(
        initialGps,
        this.lastRouteInfo ?? {
          encodedPolyline: '',
          distanceKm: 400.0,
          durationMin: 355,
          source: 'calibrated-fallback',
        },
        this.lastTopoInfo ?? createDefaultShivalikTopo(),
        this.staticBlobUrl
      );
      this.initialized = true;
    } finally {
      this.initializing = false;
    }
  }

  private renderStaticWaypointsFallback(
    initialGps: GpsReading,
    route: CorridorRouteResponse,
    topo: ShivalikTopoData,
    staticImageUrl: string | null
  ): void {
    const staticBanner = staticImageUrl
      ? `<div style="border-radius: 9px; overflow: hidden; border: 1px solid rgba(56,189,248,0.3); max-height: 98px; flex-shrink: 0;">
          <img src="${staticImageUrl}" alt="NH-5 Chandigarh to Kasauli Static Topography Map" referrerpolicy="no-referrer" style="width: 100%; height: 98px; object-fit: cover; display: block;" />
        </div>`
      : '';

    this.mapContainer.innerHTML = `
      <div style="height: 100%; display: flex; flex-direction: column; gap: 10px; padding: 12px; box-sizing: border-box; background: radial-gradient(circle at 70% 15%, rgba(56,189,248,0.14), rgba(11,17,28,0.98) 70%); overflow-y: auto;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
          <div style="font-size: 13px; font-weight: 800; color: #f8fafc;">NCR → Chandigarh → Kasauli Geographic Corridor (${route.distanceKm} km · ${route.durationMin} min)</div>
          <div style="font-size: 11px; color: #38bdf8; font-weight: 700;">NH-5 Relief: ${topo.minElevM}m → ${topo.maxElevM}m (${topo.maxGradePct}% grade)</div>
        </div>
        ${staticBanner}
        <div style="display: grid; grid-template-columns: minmax(250px, 1.15fr) minmax(220px, 1fr); gap: 10px; align-items: stretch; flex: 1; min-height: 220px;">
          <div id="gmap-d3-svg-host" style="position: relative; border-radius: 10px; border: 1px solid rgba(56,189,248,0.24); background: #070e19; min-height: 220px; overflow: hidden;"></div>
          <div style="display: flex; flex-direction: column; gap: 6px; overflow-y: auto; max-height: 280px; padding-right: 2px;">
            ${CORRIDOR_WAYPOINTS.map(
              (wp) => `
              <div style="padding: 6px 9px; border-radius: 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1);">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                  <span style="font-size: 11.5px; font-weight: 800; color: #fbbf24;">${wp.badge} · ${wp.label}</span>
                  <span style="font-size: 10px; font-weight: 700; color: #94a3b8;">${wp.kmMark} km</span>
                </div>
                <div style="font-size: 10.5px; color: #cbd5e1; margin-top: 1px;">${wp.subtitle}</div>
              </div>
            `
            ).join('')}
          </div>
        </div>
      </div>
    `;

    const svgHost = this.mapContainer.querySelector('#gmap-d3-svg-host') as HTMLElement | null;
    if (!svgHost) return;

    const w = 360;
    const h = 250;
    const pad = { top: 18, right: 20, bottom: 26, left: 36 };
    const lonScale = d3.scaleLinear().domain([76.32, 78.18]).range([pad.left, w - pad.right]);
    const latScale = d3.scaleLinear().domain([28.25, 31.38]).range([h - pad.bottom, pad.top]);
    this.d3LonScale = lonScale;
    this.d3LatScale = latScale;

    const svg = d3
      .select(svgHost)
      .append('svg')
      .attr('viewBox', `0 0 ${w} ${h}`)
      .attr('width', '100%')
      .attr('height', '100%')
      .attr('aria-label', 'North India NCR to Kasauli Interactive D3 Corridor Map');

    // Latitude & Longitude Graticule Lines
    const gGrid = svg.append('g');
    for (const latTick of [28.5, 29.0, 29.5, 30.0, 30.5, 31.0]) {
      const y = latScale(latTick);
      gGrid
        .append('line')
        .attr('x1', pad.left)
        .attr('x2', w - pad.right)
        .attr('y1', y)
        .attr('y2', y)
        .attr('stroke', 'rgba(148,163,184,0.12)');
      gGrid
        .append('text')
        .attr('x', pad.left - 4)
        .attr('y', y + 3)
        .attr('text-anchor', 'end')
        .attr('fill', '#64748b')
        .attr('font-size', '8px')
        .text(`${latTick.toFixed(1)}°N`);
    }
    for (const lonTick of [76.5, 77.0, 77.5, 78.0]) {
      const x = lonScale(lonTick);
      gGrid
        .append('line')
        .attr('x1', x)
        .attr('x2', x)
        .attr('y1', pad.top)
        .attr('y2', h - pad.bottom)
        .attr('stroke', 'rgba(148,163,184,0.12)');
      gGrid
        .append('text')
        .attr('x', x)
        .attr('y', h - 8)
        .attr('text-anchor', 'middle')
        .attr('fill', '#64748b')
        .attr('font-size', '8px')
        .text(`${lonTick.toFixed(1)}°E`);
    }

    // State boundary guide labels (Haryana / Punjab / Chandigarh / Himachal / Uttarakhand)
    svg
      .append('text')
      .attr('x', lonScale(76.42))
      .attr('y', latScale(29.2))
      .attr('fill', 'rgba(148,163,184,0.28)')
      .attr('font-size', '9.5px')
      .attr('font-weight', '800')
      .text('HARYANA PLAINS');
    svg
      .append('text')
      .attr('x', lonScale(77.15))
      .attr('y', latScale(30.92))
      .attr('fill', 'rgba(74,222,128,0.4)')
      .attr('font-size', '9px')
      .attr('font-weight', '800')
      .text('HIMACHAL SHIVALIKS');
    svg
      .append('text')
      .attr('x', lonScale(77.56))
      .attr('y', latScale(30.12))
      .attr('fill', 'rgba(52,211,153,0.4)')
      .attr('font-size', '8.5px')
      .attr('font-weight', '800')
      .text('UTTARAKHAND');

    const lineGen = d3
      .line<{ lat: number; lng: number }>()
      .x((d) => lonScale(d.lng))
      .y((d) => latScale(d.lat))
      .curve(d3.curveCatmullRom.alpha(0.5));

    for (const branch of CORRIDOR_BRANCHES) {
      svg
        .append('path')
        .datum(branch.coords)
        .attr('fill', 'none')
        .attr('stroke', branch.color)
        .attr('stroke-width', branch.id === 'main_ne5_nh5' ? 3.0 : 1.9)
        .attr('stroke-dasharray', branch.dashed ? '4,3' : null)
        .attr('stroke-opacity', branch.id === 'main_ne5_nh5' ? 0.95 : 0.8)
        .attr('d', lineGen);
    }

    // Waypoint markers
    const wpG = svg.append('g');
    const shortNames: Record<string, string> = {
      white_building: 'Primanti (0)',
      dwarka_expy: 'Dwarka',
      kmp_junction: 'KMP (101)',
      nh152d_mid: 'NE-5/152D',
      saha_road: 'Saha (281)',
      sector_17_chd: 'CHD Sec17',
      kumarhatti: 'Kumarhatti',
      tata_myst: 'Tata Myst (400)',
    };
    for (const wp of CORRIDOR_WAYPOINTS) {
      const cx = lonScale(wp.lng);
      const cy = latScale(wp.lat);
      wpG
        .append('circle')
        .attr('cx', cx)
        .attr('cy', cy)
        .attr('r', wp.id === 'tata_myst' || wp.id === 'white_building' ? 5 : 3.8)
        .attr('fill', wp.color)
        .attr('stroke', '#ffffff')
        .attr('stroke-width', 1.2);
      const labelLeft = wp.id === 'nh152d_mid' || wp.id === 'sector_17_chd' || wp.id === 'dwarka_expy';
      wpG
        .append('text')
        .attr('x', labelLeft ? cx - 6 : cx + 6)
        .attr('y', cy + 3)
        .attr('text-anchor', labelLeft ? 'end' : 'start')
        .attr('fill', '#e2e8f0')
        .attr('font-size', '8.5px')
        .attr('font-weight', '700')
        .text(shortNames[wp.id] ?? wp.badge);
    }

    // Live Moving Vehicle Marker
    const vx = lonScale(initialGps.lon);
    const vy = latScale(initialGps.lat);
    const vehicleG = svg
      .append('g')
      .attr('id', 'gmap-d3-vehicle')
      .attr('transform', `translate(${vx.toFixed(1)},${vy.toFixed(1)})`);
    vehicleG
      .append('circle')
      .attr('r', 8)
      .attr('fill', 'rgba(251, 191, 36, 0.28)')
      .attr('stroke', '#fbbf24')
      .attr('stroke-width', 1.2);
    vehicleG
      .append('circle')
      .attr('r', 4.2)
      .attr('fill', '#fbbf24')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1.5);
  }

  setMapType(mapType: 'terrain' | 'hybrid' | 'roadmap'): void {
    this.currentMapType = mapType;
    if (this.map) {
      this.map.setMapTypeId(mapType);
    } else if (this.initialized) {
      void this.refreshStaticFallbackImage(mapType);
    }
  }

  private async refreshStaticFallbackImage(mapType: 'terrain' | 'hybrid' | 'roadmap'): Promise<void> {
    const res = await fetch(`/api/maps/static-nh5?maptype=${encodeURIComponent(mapType)}`).catch(
      () => null
    );
    if (!res) return;
    if (res.status === 429) {
      dispatchQuotaExceeded({ source: 'static-nh5', status: 429 });
      return;
    }
    if (!res.ok) return;
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return;
    const blob = await res.blob().catch(() => null);
    if (!blob) return;
    if (this.staticBlobUrl) URL.revokeObjectURL(this.staticBlobUrl);
    this.staticBlobUrl = URL.createObjectURL(blob);
    const img = this.mapContainer.querySelector('img');
    if (img) {
      img.src = this.staticBlobUrl;
    }
  }

  centerOnVehicle(gps: GpsReading): void {
    if (this.map) {
      this.map.panTo({ lat: gps.lat, lng: gps.lon });
      if ((this.map.getZoom() ?? 8) < 11) {
        this.map.setZoom(12);
      }
    }
  }

  updateTelemetry(gps: GpsReading, roadName: string): void {
    this.telemetryEl.textContent = `${roadName} · ${gps.lat.toFixed(4)}° N, ${gps.lon.toFixed(4)}° E · ${gps.elevationM} m ASL`;
    if (this.vehicleMarker) {
      this.vehicleMarker.position = { lat: gps.lat, lng: gps.lon };
    }
    if (this.d3LonScale && this.d3LatScale) {
      const vg = this.mapContainer.querySelector('#gmap-d3-vehicle');
      if (vg) {
        const vx = this.d3LonScale(gps.lon);
        const vy = this.d3LatScale(gps.lat);
        vg.setAttribute('transform', `translate(${vx.toFixed(1)},${vy.toFixed(1)})`);
      }
    }
  }

  dispose(): void {
    if (this.staticBlobUrl) {
      URL.revokeObjectURL(this.staticBlobUrl);
      this.staticBlobUrl = null;
    }
  }
}

export class BottomLeftGoogleMiniMap {
  private map: google.maps.Map | null = null;
  private initialized = false;
  private initializing = false;
  private unavailable = false;
  private lastLat = 0;
  private lastLon = 0;
  private lastZoom = -1;
  private lastUpdateMs = 0;

  constructor(private container: HTMLElement) {}

  private getApiKey(): string {
    const raw = (import.meta.env as Record<string, string | undefined>)
      .VITE_GOOGLE_MAPS_API_KEY;
    return raw?.trim() ?? '';
  }

  async ensureInitialized(initialGps: GpsReading, initialZoom = 15): Promise<void> {
    if (this.initialized || this.initializing || this.unavailable) return;
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.unavailable = true;
      this.container.classList.add('hidden');
      return;
    }

    this.initializing = true;
    try {
      if (!mapsOptionsConfigured) {
        setOptions({
          key: apiKey,
          v: 'weekly',
          language: 'en',
          region: 'IN',
        });
        mapsOptionsConfigured = true;
      }

      const { Map, Polyline } = (await importLibrary(
        'maps'
      )) as google.maps.MapsLibrary;

      this.map = new Map(this.container, {
        center: { lat: initialGps.lat, lng: initialGps.lon },
        zoom: initialZoom,
        mapId: 'DEMO_MAP_ID',
        mapTypeId: 'roadmap',
        disableDefaultUI: true,
        gestureHandling: 'none',
        keyboardShortcuts: false,
        clickableIcons: false,
        colorScheme: 'DARK' as google.maps.ColorScheme,
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });

      for (const branch of CORRIDOR_BRANCHES) {
        new Polyline({
          path: branch.coords,
          geodesic: true,
          strokeColor: branch.color,
          strokeOpacity: 0.72,
          strokeWeight: branch.id === 'main_ne5_nh5' ? 3.5 : 2.2,
          map: this.map,
        });
      }

      this.lastLat = initialGps.lat;
      this.lastLon = initialGps.lon;
      this.lastZoom = initialZoom;
      this.container.classList.remove('hidden');
      this.initialized = true;
    } catch (err) {
      if (isQuotaError(err)) {
        dispatchQuotaExceeded({ source: 'bottom-left-minimap' });
      }
      this.unavailable = true;
      this.container.classList.add('hidden');
    } finally {
      this.initializing = false;
    }
  }

  update(gps: GpsReading, zoom: number, headingDeg: number, nowMs: number): void {
    if (this.unavailable) return;
    if (!this.initialized && !this.initializing) {
      void this.ensureInitialized(gps, zoom);
      return;
    }
    if (!this.map) return;

    if (nowMs - this.lastUpdateMs < 320 && zoom === this.lastZoom) return;
    const dLat = Math.abs(gps.lat - this.lastLat);
    const dLon = Math.abs(gps.lon - this.lastLon);
    if (dLat < 0.00012 && dLon < 0.00012 && zoom === this.lastZoom) return;

    this.lastUpdateMs = nowMs;
    this.lastLat = gps.lat;
    this.lastLon = gps.lon;
    this.map.setCenter({ lat: gps.lat, lng: gps.lon });
    if (zoom !== this.lastZoom) {
      this.lastZoom = zoom;
      this.map.setZoom(zoom);
    }
    try {
      this.map.setHeading(headingDeg);
    } catch {
      // Raster map types may ignore heading cleanly
    }
  }

  dispose(): void {
    this.map = null;
    this.initialized = false;
  }
}
