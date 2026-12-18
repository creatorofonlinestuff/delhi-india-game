import * as d3 from 'd3';
import {
  CANONICAL_PATH_IDS,
  computeRouteCumulativeKm,
  GpsReading,
  RouteNetwork,
} from '../world/routeGraph';
import {
  CORRIDOR_WAYPOINT_CATALOG,
  LandmarkWaypointMeta,
} from './landmarkThumbnails';
import type { RouteComparisonId } from '../sim/experimentLab';
import {
  AStarResult,
  haversineKm,
  RoutePriorityPreset,
  vincentyKm,
} from '../sim/mathModels';
import { getPanRouteCityPath } from '../world/panNorthIndiaRoute';

export interface ElevationCorridorMetrics {
  priority: RoutePriorityPreset;
  aStar: AStarResult | null;
  roadDistanceKm: number;
  vincentyDirectKm: number;
  windingDetourPct: number;
  kasauliRidgeElevationM: number;
  narkandaElevationM: number;
}

export function buildElevationCorridorMetrics(
  network: RouteNetwork,
  priority: RoutePriorityPreset = 'fastest',
  startSegId = 'spr_gurugram',
  goalSegId = 'kasauli_old_mall'
): ElevationCorridorMetrics {
  const aStar = network.solveAStarCorridorRoute(startSegId, goalSegId, priority);
  const startGps = network.getGpsAtPosition(startSegId, 0);
  const endGps = network.getGpsAtPosition(goalSegId, 1);
  const vincentyDirectKm = Number(
    vincentyKm(startGps.lat, startGps.lon, endGps.lat, endGps.lon).toFixed(1)
  );
  const roadDistanceKm = aStar
    ? Number(aStar.totalDistanceKm.toFixed(1))
    : 394.5;
  const windingDetourPct =
    vincentyDirectKm > 1
      ? Math.max(0, Math.round(((roadDistanceKm - vincentyDirectKm) / vincentyDirectKm) * 100))
      : 0;

  return {
    priority,
    aStar,
    roadDistanceKm,
    vincentyDirectKm,
    windingDetourPct,
    kasauliRidgeElevationM: 1820,
    narkandaElevationM: 2700,
  };
}

export interface ElevationSample {
  km: number;
  elevationM: number;
  lat: number;
  lon: number;
  segmentId: string;
  segmentName: string;
  gradePct: number;
  isSwitchback: boolean;
}

export interface SteepZone {
  id: string;
  label: string;
  startKm: number;
  endKm: number;
  maxGradePct: number;
  peakElevationM: number;
  accentColor: string;
}

export const DHARAMPUR_INCLINE_RANGE = {
  startKm: 359,
  dharampurKm: 373,
  endKm: 381.5,
  avgGradePct: 3.02,
  maxPitchGradePct: 6.4,
};

const STEEP_SWITCHBACK_ZONES: SteepZone[] = [
  {
    id: 'parwanoo_kumarhatti',
    label: 'Dharampur Steep Incline (NH-5)',
    startKm: 359,
    endKm: 381.5,
    maxGradePct: 6.4,
    peakElevationM: 1240,
    accentColor: '#f59e0b',
  },
  {
    id: 'kumarhatti_tata_myst',
    label: 'Kumarhatti – Nahan Switchbacks → Kasauli',
    startKm: 381.5,
    endKm: 400,
    maxGradePct: 7.4,
    peakElevationM: 1560,
    accentColor: '#ef4444',
  },
  {
    id: 'nh5_narkanda_extension',
    label: 'NH-5 Narkanda Ridge',
    startKm: 400,
    endKm: 465,
    maxGradePct: 6.8,
    peakElevationM: 2700,
    accentColor: '#38bdf8',
  },
];

export function getSteepSwitchbackZones(): SteepZone[] {
  return STEEP_SWITCHBACK_ZONES.map((z) => ({ ...z }));
}

export function computeGradePctBetween(
  a: { km: number; elevationM: number },
  b: { km: number; elevationM: number }
): number {
  const deltaMeters = (b.km - a.km) * 1000;
  if (deltaMeters <= 1e-3) return 0;
  return Number((((b.elevationM - a.elevationM) / deltaMeters) * 100).toFixed(2));
}

export function buildCorridorElevationSamples(
  network: RouteNetwork,
  samplesPerSegment = 10
): ElevationSample[] {
  const result: ElevationSample[] = [];
  const count = Math.max(2, samplesPerSegment);

  if (network.isCustomPanRoute && network.customPanPlan) {
    const panIds = ['pan_leg_1', 'pan_leg_2', 'pan_leg_3', 'pan_leg_4'];
    const totalKm = Math.max(10, network.customPanPlan.roadKm);
    for (const segId of panIds) {
      const seg = network.segments.get(segId);
      if (!seg) continue;
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const km = Number((network.getPanProgressAt(segId, t) * totalKm).toFixed(2));
        if (result.length > 0 && Math.abs(km - result[result.length - 1].km) < 0.05) {
          continue;
        }
        const gps = network.getGpsAtPosition(segId, t);
        const prev = result[result.length - 1];
        const gradePct = prev
          ? computeGradePctBetween(prev, { km, elevationM: gps.elevationM })
          : 0;
        const isSwitchback = seg.roadClass === 'hill_nahan' || Math.abs(gradePct) >= 3.0;
        result.push({
          km,
          elevationM: gps.elevationM,
          lat: gps.lat,
          lon: gps.lon,
          segmentId: seg.id,
          segmentName: seg.name,
          gradePct,
          isSwitchback,
        });
      }
    }
    return result;
  }

  for (const segId of CANONICAL_PATH_IDS) {
    const seg = network.segments.get(segId);
    if (!seg) continue;
    const switchbackSegment =
      segId === 'himalayan_expy_dharampur' ||
      segId === 'kumarhatti_nahan_joharji' ||
      segId === 'joharji_tata_myst' ||
      segId === 'nh5_narkanda';

    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const km = computeRouteCumulativeKm(segId, t);
      // Skip duplicate boundary sample at seam if km matches previous sample
      if (result.length > 0 && Math.abs(km - result[result.length - 1].km) < 0.05) {
        continue;
      }
      const gps = network.getGpsAtPosition(segId, t);
      const prev = result[result.length - 1];
      const gradePct = prev
        ? computeGradePctBetween(prev, { km, elevationM: gps.elevationM })
        : 0;
      const isSwitchback = switchbackSegment || Math.abs(gradePct) >= 3.2;

      result.push({
        km,
        elevationM: gps.elevationM,
        lat: gps.lat,
        lon: gps.lon,
        segmentId: seg.id,
        segmentName: seg.name,
        gradePct,
        isSwitchback,
      });
    }
  }
  return result;
}

export function findElevationKmAtPosition(
  samples: ElevationSample[],
  gps: GpsReading,
  segmentId: string,
  t: number,
  network?: RouteNetwork
): number {
  if (samples.length === 0) return 0;
  const maxKm = samples[samples.length - 1].km;
  if (network?.isCustomPanRoute && network.customPanPlan) {
    const clampedT = Math.max(0, Math.min(1, t));
    const panKm = network.getPanProgressAt(segmentId, clampedT) * network.customPanPlan.roadKm;
    return Math.max(samples[0].km, Math.min(maxKm, panKm));
  }
  if ((CANONICAL_PATH_IDS as readonly string[]).includes(segmentId)) {
    const rawKm = computeRouteCumulativeKm(segmentId, Math.max(0, Math.min(1, t)));
    return Math.max(samples[0].km, Math.min(maxKm, rawKm));
  }
  // Nearest GPS corridor projection for branches (GT Road, Chandigarh grid, Uttarakhand spur)
  let bestKm = computeRouteCumulativeKm(segmentId, Math.max(0, Math.min(1, t)));
  let bestD2 = Infinity;
  for (const s of samples) {
    const dLat = s.lat - gps.lat;
    const dLon = s.lon - gps.lon;
    const d2 = dLat * dLat + dLon * dLon;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestKm = s.km;
    }
  }
  return Math.max(samples[0].km, Math.min(maxKm, bestKm));
}

export class ElevationProfilePanel {
  private samples: ElevationSample[];
  private zones: SteepZone[];
  private network: RouteNetwork;
  private yMin = 160;
  private yMax = 2820;
  private svg: d3.Selection<SVGSVGElement, unknown, null, undefined> | null = null;
  private xScale!: d3.ScaleLinear<number, number>;
  private yScale!: d3.ScaleLinear<number, number>;
  private vehicleLine: d3.Selection<SVGLineElement, unknown, null, undefined> | null = null;
  private vehicleDot: d3.Selection<SVGCircleElement, unknown, null, undefined> | null = null;
  private vehicleLabel: d3.Selection<SVGTextElement, unknown, null, undefined> | null = null;
  private hoverLine: d3.Selection<SVGLineElement, unknown, null, undefined> | null = null;
  private hoverDot: d3.Selection<SVGCircleElement, unknown, null, undefined> | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private activeComparison: RouteComparisonId | null = null;
  private selectedWaypointId: string = 'kmp_expressway';
  private onSelectWaypoint?: (wp: LandmarkWaypointMeta) => void;

  constructor(
    private hostEl: HTMLElement,
    private statsEl: HTMLElement | null,
    network: RouteNetwork,
    onSelectWaypoint?: (wp: LandmarkWaypointMeta) => void
  ) {
    this.network = network;
    this.samples = buildCorridorElevationSamples(network, 12);
    this.zones = getSteepSwitchbackZones();
    this.onSelectWaypoint = onSelectWaypoint;
  }

  setRouteNetwork(network: RouteNetwork): void {
    this.network = network;
    this.samples = buildCorridorElevationSamples(network, 12);
  }

  setComparisonRoute(routeId: RouteComparisonId | null): void {
    this.activeComparison = routeId;
  }

  setSelectedWaypoint(waypointId: string): void {
    this.selectedWaypointId = waypointId;
  }

  getSamples(): readonly ElevationSample[] {
    return this.samples;
  }

  render(currentGps: GpsReading, segmentId: string, t: number): void {
    this.hostEl.innerHTML = '';

    const width = 620;
    const height = 276;
    const margin = { top: 48, right: 20, bottom: 38, left: 54 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const isCustom = this.network.isCustomPanRoute && Boolean(this.network.customPanPlan);
    const maxKm = this.samples[this.samples.length - 1]?.km ?? 465;
    const minSampleElev = d3.min(this.samples, (d) => d.elevationM) ?? 200;
    const maxSampleElev = d3.max(this.samples, (d) => d.elevationM) ?? 2600;
    this.yMin = Math.max(80, Math.floor((minSampleElev - 60) / 50) * 50);
    this.yMax = isCustom
      ? Math.max(this.yMin + 400, Math.ceil((maxSampleElev + 240) / 100) * 100)
      : Math.max(2820, Math.ceil((maxSampleElev + 200) / 100) * 100);
    this.xScale = d3.scaleLinear().domain([0, maxKm]).range([0, innerW]);
    this.yScale = d3.scaleLinear().domain([this.yMin, this.yMax]).range([innerH, 0]);

    const svg = d3
      .select(this.hostEl)
      .append('svg')
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', '100%')
      .attr('height', '276')
      .attr('aria-label', isCustom && this.network.customPanPlan
        ? `${this.network.customPanPlan.start.name} to ${this.network.customPanPlan.end.name} Elevation Profile`
        : 'Gurugram to Kasauli and Narkanda Elevation Profile');
    this.svg = svg;

    const defs = svg.append('defs');
    const areaGrad = defs
      .append('linearGradient')
      .attr('id', 'elev-area-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    areaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#38bdf8').attr('stop-opacity', 0.45);
    areaGrad.append('stop').attr('offset', '60%').attr('stop-color', '#22c55e').attr('stop-opacity', 0.25);
    areaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#0f172a').attr('stop-opacity', 0.05);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    // Subtle horizontal gridlines
    const yTicks = isCustom
      ? this.yScale.ticks(5)
      : [250, 750, 1250, 1750, 2250, 2700];
    g.selectAll('.elev-grid-y')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => this.yScale(d))
      .attr('y2', (d) => this.yScale(d))
      .attr('stroke', 'rgba(148, 163, 184, 0.14)')
      .attr('stroke-dasharray', '3,4');

    // Shaded steep switchback highlight zones in canonical mountain climb
    if (!isCustom) {
      for (const zone of this.zones) {
        const x1 = this.xScale(zone.startKm);
        const x2 = this.xScale(zone.endKm);
        g.append('rect')
          .attr('x', x1)
          .attr('y', 0)
          .attr('width', Math.max(2, x2 - x1))
          .attr('height', innerH)
          .attr('fill', zone.accentColor)
          .attr('fill-opacity', zone.id === 'kumarhatti_tata_myst' ? 0.18 : 0.1)
          .attr('stroke', zone.accentColor)
          .attr('stroke-opacity', 0.38)
          .attr('stroke-width', 1);
      }
    }

    // Main D3 elevation area & curve
    const areaGen = d3
      .area<ElevationSample>()
      .x((d) => this.xScale(d.km))
      .y0(innerH)
      .y1((d) => this.yScale(d.elevationM))
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<ElevationSample>()
      .x((d) => this.xScale(d.km))
      .y((d) => this.yScale(d.elevationM))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(this.samples)
      .attr('fill', 'url(#elev-area-grad)')
      .attr('d', areaGen);

    g.append('path')
      .datum(this.samples)
      .attr('fill', 'none')
      .attr('stroke', '#38bdf8')
      .attr('stroke-width', 2.4)
      .attr('d', lineGen);

    // Highlight Dharampur climb & switchbacks only on canonical route
    if (!isCustom) {
      const dharampurSamples = this.samples.filter((s) => s.km >= 359 && s.km <= 381.5);
      if (dharampurSamples.length >= 2) {
        const dharampurArea = d3
          .area<ElevationSample>()
          .x((d) => this.xScale(d.km))
          .y0(innerH)
          .y1((d) => this.yScale(d.elevationM))
          .curve(d3.curveMonotoneX);
        g.append('path')
          .datum(dharampurSamples)
          .attr('fill', 'rgba(245, 158, 11, 0.24)')
          .attr('d', dharampurArea);
        g.append('path')
          .datum(dharampurSamples)
          .attr('fill', 'none')
          .attr('stroke', '#f59e0b')
          .attr('stroke-width', 3.6)
          .attr('d', lineGen);
      }

      const switchbackSamples = this.samples.filter((s) => s.km >= 381.5 && s.km <= 400);
      if (switchbackSamples.length >= 2) {
        g.append('path')
          .datum(switchbackSamples)
          .attr('fill', 'none')
          .attr('stroke', '#f97316')
          .attr('stroke-width', 3.6)
          .attr('d', lineGen);
      }
    }

    // Subtle terrain zone bands along bottom edge of plot
    const terrainBands = isCustom
      ? [
          { label: 'LEG 1', startKm: 0, endKm: maxKm * 0.25, color: 'rgba(251, 191, 36, 0.12)', text: '#fcd34d' },
          { label: 'LEG 2', startKm: maxKm * 0.25, endKm: maxKm * 0.5, color: 'rgba(74, 222, 128, 0.14)', text: '#86efac' },
          { label: 'LEG 3', startKm: maxKm * 0.5, endKm: maxKm * 0.75, color: 'rgba(245, 158, 11, 0.16)', text: '#fdba74' },
          { label: 'ARRIVAL', startKm: maxKm * 0.75, endKm: maxKm, color: 'rgba(56, 189, 248, 0.16)', text: '#7dd3fc' },
        ]
      : [
          { label: 'PLAINS', startKm: 0, endKm: 334, color: 'rgba(251, 191, 36, 0.12)', text: '#fcd34d' },
          { label: 'FOOTHILLS', startKm: 334, endKm: 368, color: 'rgba(74, 222, 128, 0.14)', text: '#86efac' },
          { label: 'MID-HILLS', startKm: 368, endKm: 395, color: 'rgba(245, 158, 11, 0.16)', text: '#fdba74' },
          { label: 'RIDGE', startKm: 395, endKm: maxKm, color: 'rgba(56, 189, 248, 0.16)', text: '#7dd3fc' },
        ];
    for (const band of terrainBands) {
      const bx = this.xScale(band.startKm);
      const bw = Math.max(4, this.xScale(Math.min(maxKm, band.endKm)) - bx);
      g.append('rect')
        .attr('x', bx)
        .attr('y', innerH - 13)
        .attr('width', bw)
        .attr('height', 13)
        .attr('fill', band.color);
      if (bw > 34) {
        g.append('text')
          .attr('x', bx + bw * 0.5)
          .attr('y', innerH - 3.5)
          .attr('text-anchor', 'middle')
          .attr('fill', band.text)
          .attr('font-size', '7.5px')
          .attr('font-weight', '800')
          .attr('opacity', 0.85)
          .text(band.label);
      }
    }

    // Optional Route Comparison Dashed Curve (canonical only)
    if (!isCustom && this.activeComparison && this.activeComparison !== 'kmp_direct') {
      const compColor = this.activeComparison === 'chandigarh_scenic' ? '#4ade80' : '#f59e0b';
      const compSamples = this.samples.map((s) => {
        if (this.activeComparison === 'chandigarh_scenic') {
          const boost = s.km >= 315 && s.km <= 368 ? 55 : s.km > 368 ? 42 : 0;
          return { ...s, elevationM: s.elevationM + boost };
        }
        const boost = s.km >= 240 ? (s.km - 240) * 1.45 : 0;
        return { ...s, elevationM: Math.min(2780, s.elevationM + boost) };
      });
      g.append('path')
        .datum(compSamples)
        .attr('fill', 'none')
        .attr('stroke', compColor)
        .attr('stroke-width', 2.0)
        .attr('stroke-dasharray', '6,4')
        .attr('opacity', 0.9)
        .attr('d', lineGen);
    }

    // Dharampur Incline Callout Annotation Badge (canonical only)
    if (!isCustom) {
      const dharampurSamples = this.samples.filter((s) => s.km >= 359 && s.km <= 381.5);
      const dharampurSample =
        this.samples.find((s) => Math.abs(s.km - DHARAMPUR_INCLINE_RANGE.dharampurKm) < 1.2) ??
        dharampurSamples[Math.floor(dharampurSamples.length / 2)];
      if (dharampurSample) {
        const dx = this.xScale(dharampurSample.km);
        const dy = this.yScale(dharampurSample.elevationM);
        g.append('circle')
          .attr('cx', dx)
          .attr('cy', dy)
          .attr('r', 4.5)
          .attr('fill', '#fbbf24')
          .attr('stroke', '#ffffff')
          .attr('stroke-width', 1.6);

        const badgeX = Math.max(125, dx - 16);
        const badgeY = Math.max(46, dy - 34);
        g.append('line')
          .attr('x1', badgeX - 18)
          .attr('y1', badgeY + 9)
          .attr('x2', dx)
          .attr('y2', dy)
          .attr('stroke', 'rgba(245, 158, 11, 0.72)')
          .attr('stroke-width', 1.2)
          .attr('stroke-dasharray', '2,2');

        const badgeG = g
          .append('g')
          .attr('transform', `translate(${badgeX}, ${badgeY})`);
        badgeG
          .append('rect')
          .attr('x', -116)
          .attr('y', -13)
          .attr('width', 116)
          .attr('height', 22)
          .attr('rx', 6)
          .attr('fill', 'rgba(69, 26, 3, 0.92)')
          .attr('stroke', '#f59e0b')
          .attr('stroke-width', 1.1);
        badgeG
          .append('text')
          .attr('x', -58)
          .attr('y', 1.5)
          .attr('text-anchor', 'middle')
          .attr('fill', '#fde68a')
          .attr('font-size', '9.5px')
          .attr('font-weight', '800')
          .text('Dharampur +6.4%');
      }
    }

    // Landmark vertical guide markers
    const panPlan = this.network.customPanPlan;
    let milestones: Array<{ km: number; label: string; dy: number; anchor: string }>;
    if (isCustom && panPlan) {
      const path = getPanRouteCityPath(panPlan.start, panPlan.end);
      const cum: number[] = [0];
      for (let i = 1; i < path.length; i++) {
        cum.push(
          cum[i - 1] +
            haversineKm(path[i - 1].lat, path[i - 1].lon, path[i].lat, path[i].lon) * 1.08
        );
      }
      const total = Math.max(1, cum[cum.length - 1]);
      milestones = path.map((c, idx) => ({
        km: Number((idx === path.length - 1 ? maxKm : (cum[idx] / total) * maxKm).toFixed(1)),
        label:
          idx === 0
            ? c.name
            : idx === path.length - 1
              ? `${c.name} ${c.elevation_m}m`
              : c.name,
        dy: idx % 2 === 1 ? -22 : -8,
        anchor: idx === 0 ? 'start' : idx === path.length - 1 ? 'end' : 'middle',
      }));
      if (panPlan.alternateEnd) {
        const baseKm =
          (cum[Math.max(0, path.length - 2)] / total) * maxKm +
          (panPlan.alternateRealKm ?? 0);
        if (baseKm <= maxKm * 1.04) {
          milestones.push({
            km: Number(Math.min(maxKm, baseKm).toFixed(1)),
            label: `${panPlan.alternateEnd.name} (Y-Ramp)`,
            dy: -36,
            anchor: 'middle',
          });
        }
      }
    } else {
      milestones = [
        { km: 0, label: 'Gurugram', dy: -8, anchor: 'start' },
        { km: 101, label: 'KMP', dy: -8, anchor: 'middle' },
        { km: 334, label: 'CHD', dy: -8, anchor: 'end' },
        { km: 373, label: 'Dharampur', dy: -22, anchor: 'end' },
        { km: 394.5, label: 'Kasauli 1820m', dy: -36, anchor: 'middle' },
        { km: 400, label: 'Tata Myst', dy: -22, anchor: 'start' },
        { km: 465, label: 'Narkanda', dy: -8, anchor: 'end' },
      ];
    }
    for (const ms of milestones) {
      const mx = this.xScale(ms.km);
      g.append('line')
        .attr('x1', mx)
        .attr('x2', mx)
        .attr('y1', ms.dy < -28 ? -30 : ms.dy < -12 ? -16 : 0)
        .attr('y2', innerH)
        .attr(
          'stroke',
          !isCustom && ms.km === 400
            ? 'rgba(74, 222, 128, 0.55)'
            : !isCustom && ms.km === 394.5
              ? 'rgba(244, 114, 182, 0.55)'
              : !isCustom && ms.km === 373
                ? 'rgba(245, 158, 11, 0.6)'
                : 'rgba(203, 213, 225, 0.2)'
        )
        .attr('stroke-dasharray', '2,3');
      g.append('text')
        .attr('x', mx)
        .attr('y', ms.dy)
        .attr('text-anchor', ms.anchor)
        .attr(
          'fill',
          !isCustom && ms.km === 400
            ? '#4ade80'
            : !isCustom && ms.km === 394.5
              ? '#f472b6'
              : !isCustom && ms.km === 373
                ? '#fbbf24'
                : '#94a3b8'
        )
        .attr('font-size', '9.5px')
        .attr('font-weight', '700')
        .text(ms.label);
    }

    // Axes
    const xAxis = d3
      .axisBottom(this.xScale)
      .ticks(8)
      .tickFormat((v) => `${v} km`);
    const yAxis = d3
      .axisLeft(this.yScale)
      .tickValues(yTicks)
      .tickFormat((v) => `${v}m`);

    const xAxisG = g
      .append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis);
    xAxisG.selectAll('text').attr('fill', '#cbd5e1').attr('font-size', '10px');
    xAxisG.selectAll('path, line').attr('stroke', 'rgba(148,163,184,0.35)');

    const yAxisG = g.append('g').call(yAxis);
    yAxisG.selectAll('text').attr('fill', '#cbd5e1').attr('font-size', '10px');
    yAxisG.selectAll('path, line').attr('stroke', 'rgba(148,163,184,0.35)');

    // Live Vehicle Position Marker
    this.vehicleLine = g
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#fbbf24')
      .attr('stroke-width', 1.6)
      .attr('stroke-dasharray', '4,3');

    this.vehicleDot = g
      .append('circle')
      .attr('id', 'elevation-vehicle-dot')
      .attr('r', 5.5)
      .attr('fill', '#fbbf24')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 2);

    this.vehicleLabel = g
      .append('text')
      .attr('fill', '#fef08a')
      .attr('font-size', '10px')
      .attr('font-weight', '800');

    // Interactive Hover Crosshair + Tooltip
    this.hoverLine = g
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#e2e8f0')
      .attr('stroke-width', 1)
      .attr('opacity', 0);

    this.hoverDot = g
      .append('circle')
      .attr('r', 4)
      .attr('fill', '#38bdf8')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1.5)
      .attr('opacity', 0);

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'elevation-tooltip hidden';
    this.hostEl.appendChild(this.tooltipEl);

    const bisectKm = d3.bisector((d: ElevationSample) => d.km).left;

    g.append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', (event: MouseEvent) => {
        const [px] = d3.pointer(event);
        const kmVal = this.xScale.invert(px);
        const idx = Math.min(
          this.samples.length - 1,
          Math.max(0, bisectKm(this.samples, kmVal))
        );
        const s = this.samples[idx];
        const cx = this.xScale(s.km);
        const cy = this.yScale(s.elevationM);
        this.hoverLine?.attr('x1', cx).attr('x2', cx).attr('opacity', 0.75);
        this.hoverDot?.attr('cx', cx).attr('cy', cy).attr('opacity', 1);
        if (this.tooltipEl) {
          this.tooltipEl.classList.remove('hidden');
          const dharampurTag =
            s.km >= DHARAMPUR_INCLINE_RANGE.startKm &&
            s.km <= DHARAMPUR_INCLINE_RANGE.endKm
              ? ' · <b>Dharampur Incline</b>'
              : s.isSwitchback
                ? ' · <b>Switchback Zone</b>'
                : '';
          this.tooltipEl.innerHTML = `
            <strong>${s.segmentName}</strong><br/>
            Km ${s.km.toFixed(1)} · ${Math.round(s.elevationM)} m ASL · Grade ${s.gradePct >= 0 ? '+' : ''}${s.gradePct.toFixed(1)}%${dharampurTag}
          `;
        }
      })
      .on('mouseleave', () => {
        this.hoverLine?.attr('opacity', 0);
        this.hoverDot?.attr('opacity', 0);
        this.tooltipEl?.classList.add('hidden');
      });

    // Clickable Landmark Waypoint Pins along the curve (canonical route only)
    if (!isCustom) {
      const wpLayer = g.append('g').attr('class', 'elev-waypoints');
      for (const wp of CORRIDOR_WAYPOINT_CATALOG) {
        const wx = this.xScale(Math.min(maxKm, wp.km));
        const wy = this.yScale(Math.max(this.yMin, Math.min(this.yMax, wp.elevationM)));
        const isSelected = wp.id === this.selectedWaypointId;
        const dot = wpLayer
          .append('circle')
          .attr('class', 'elev-wp-dot')
          .attr('data-wp-id', wp.id)
          .attr('cx', wx)
          .attr('cy', wy)
          .attr('r', isSelected ? 6 : 4)
          .attr('fill', isSelected ? '#fbbf24' : wp.isAiGenerated ? '#38bdf8' : '#cbd5e1')
          .attr('stroke', '#0f172a')
          .attr('stroke-width', 1.5)
          .style('cursor', 'pointer');
        dot.append('title').text(`${wp.title} (${wp.km} km · ${wp.elevationM} m ASL)`);
        dot.on('click', (event: MouseEvent) => {
          event.stopPropagation();
          this.selectedWaypointId = wp.id;
          this.onSelectWaypoint?.(wp);
          this.render(currentGps, segmentId, t);
        });
      }
    }

    this.updateVehicle(currentGps, segmentId, t);
  }

  updateVehicle(gps: GpsReading, segmentId: string, t: number): void {
    if (!this.svg || !this.vehicleDot || !this.vehicleLine || !this.vehicleLabel) {
      return;
    }
    const km = findElevationKmAtPosition(this.samples, gps, segmentId, t, this.network);
    const maxKm = this.samples[this.samples.length - 1]?.km ?? 465;
    const vx = this.xScale(km);
    const vy = this.yScale(Math.max(this.yMin, Math.min(this.yMax, gps.elevationM)));
    this.vehicleLine.attr('x1', vx).attr('x2', vx);
    this.vehicleDot.attr('cx', vx).attr('cy', vy);
    const anchorRight = km > maxKm * 0.78;
    this.vehicleLabel
      .attr('x', anchorRight ? vx - 8 : vx + 8)
      .attr('y', 16)
      .attr('text-anchor', anchorRight ? 'end' : 'start')
      .text(`YOU · ${Math.round(gps.elevationM)}m`);

    if (this.statsEl) {
      const plan = this.network.customPanPlan;
      if (this.network.isCustomPanRoute && plan) {
        this.statsEl.innerHTML = `
          <span><strong>Current Position:</strong> ${km.toFixed(1)} / ${plan.roadKm} km · ${Math.round(gps.elevationM)} m ASL</span>
          <span><strong>Route Peak:</strong> ${plan.peakElevationM} m ASL · <strong>Climb:</strong> +${plan.elevationGainM} m</span>
        `;
      } else {
        this.statsEl.innerHTML = `
          <span><strong>Current Position:</strong> ${km.toFixed(1)} km · ${Math.round(gps.elevationM)} m ASL</span>
          <span><strong>Dharampur Climb:</strong> 359–381.5 km (+6.4%) · <strong>Peak Switchbacks:</strong> +7.4%</span>
        `;
      }
    }
  }
}
