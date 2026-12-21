import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality } from '@google/genai';
import type { LiveShivalikWeather } from './src/world/weatherState.ts';
import {
  CALIBRATED_NH5_WAYPOINTS,
  computeShivalikElevationCalibration,
  createDefaultLiveWeather,
  createDefaultShivalikTopo,
  SHIVALIK_ANCHOR_COORDS,
} from './src/world/weatherState.ts';
import {
  CANONICAL_TELEPORT_IDS,
  TELEPORT_DESTINATIONS,
} from './src/world/teleportTargets.ts';
import { askModel, hasConfiguredModelProvider, ModelRouterError } from './src/server/askModel.ts';
import { analyzeDrivingSession } from './src/server/analyticsBridge.ts';
import type { DrivingAnalyticsInput } from './src/server/analyticsBridge.ts';
import { isGeoPoint, resampleGeoRoute, type GeoPoint } from './src/world/geographicRoute.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load server settings before initializing providers. Existing process values win.
for (const name of ['.env.local', '.env']) {
  const envPath = path.join(__dirname, name);
  if (existsSync(envPath)) process.loadEnvFile(envPath);
}

const PORT = Number(process.env.PORT || 3000);

function getMapsApiKey(): string {
  return (
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ||
    ''
  );
}

function mapWmoCodeLabel(code: number): string {
  if (code >= 95) return 'Shivalik Thunderstorm';
  if (code >= 80) return 'Heavy Hill Showers';
  if (code >= 61) return 'Monsoon Rain · Wet Asphalt';
  if (code >= 51) return 'Mountain Drizzle';
  if (code >= 45) return 'Dense Valley Mist / Fog';
  if (code === 3) return 'Overcast Shivalik Ridge';
  if (code === 1 || code === 2) return 'Partly Cloudy · Foothill Breeze';
  return 'Clear Himalayan Sky';
}

interface CopilotRequestBody {
  roadName?: string;
  routeName?: string;
  region?: string;
  lat?: number;
  lon?: number;
  elevationM?: number;
  speedKmh?: number;
  odometerKm?: number;
  aerialKm?: number;
  weather?: string;
  question?: string;
  totalRouteKm?: number;
  diagnostics?: DrivingAnalyticsInput;
}

function getLiveApiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const liveAi = getLiveApiClient();

export async function createApp() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // --- Vercel Hobby CPU protection -----------------------------------------
  // Cheap per-IP token bucket: rejects floods in microseconds before any
  // handler touches an AI provider, database or external API.
  const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();
  const API_RATE_WINDOW_MS = 60_000;
  const API_RATE_MAX = 120;
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'local')
      .split(',')[0]
      .trim();
    const now = Date.now();
    const bucket = apiRateBuckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      if (apiRateBuckets.size > 4096) {
        for (const [key, value] of apiRateBuckets) {
          if (value.resetAt <= now) apiRateBuckets.delete(key);
        }
      }
      apiRateBuckets.set(ip, { count: 1, resetAt: now + API_RATE_WINDOW_MS });
      next();
      return;
    }
    if (bucket.count >= API_RATE_MAX) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    bucket.count += 1;
    next();
  });

  const setPublicCache = (res: Response, sMaxAge: number, staleWhileRevalidate = sMaxAge * 2): void => {
    res.setHeader(
      'Cache-Control',
      `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`
    );
  };

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(__dirname, 'public', 'favicon.svg'));
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    setPublicCache(res, 60, 120);
    res.json({
      ok: true,
      aiConfigured: hasConfiguredModelProvider(),
      aiProviders: {
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
        mistral: Boolean(process.env.MISTRAL_API_KEY?.trim()),
        openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      },
      mapsConfigured: Boolean(getMapsApiKey()),
    });
  });

  app.post('/api/analytics/drive', async (req: Request, res: Response) => {
    const input = (req.body || {}) as DrivingAnalyticsInput;
    res.json(await analyzeDrivingSession(input));
  });

  app.get('/api/places/media', async (req: Request, res: Response) => {
    const city = String(req.query.city ?? '').slice(0, 80).replace(/[^a-zA-Z .-]/g, '').trim();
    const kind = req.query.kind === 'video' ? 'video' : 'bitmap';
    if (!city) { res.status(400).json({ error: 'City required' }); return; }
    try {
      const query = new URLSearchParams({ action: 'query', format: 'json', generator: 'search',
        gsrsearch: `${city} India filetype:${kind}`, gsrnamespace: '6', gsrlimit: '8',
        prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '640' });
      const response = await fetch(`https://commons.wikimedia.org/w/api.php?${query}`, { signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'NorthIndiaDrive/1.0 (city media preview)' } });
      if (!response.ok) throw new Error('Media unavailable');
      type Info = { url: string; thumburl?: string; descriptionurl: string; mime: string; extmetadata?: Record<string, { value: string }> };
      const data = await response.json() as { query?: { pages?: Record<string, { title: string; imageinfo?: Info[] }> } };
      const media = Object.values(data.query?.pages ?? {}).flatMap(page => {
        const info = page.imageinfo?.[0];
        const license = info?.extmetadata?.LicenseShortName?.value ?? '';
        if (!info || !/^(CC BY(?:-SA)? [\d.]+|CC0|Public domain)$/i.test(license)) return [];
        if (kind === 'video' ? !info.mime.startsWith('video/') : !info.mime.startsWith('image/')) return [];
        return [{ title: page.title.replace(/^File:/, ''), url: kind === 'video' ? info.url : info.thumburl ?? info.url,
          source: info.descriptionurl, license, author: (info.extmetadata?.Artist?.value ?? 'See source').replace(/<[^>]*>/g, '').slice(0, 180) }];
      }).slice(0, 3);
      setPublicCache(res, 86400, 172800);
      res.json({ media });
    } catch { res.status(503).json({ error: 'Wikimedia Commons unavailable' }); }
  });

  // OSM routing is optional; the offline planner remains available when services fail.
  app.post('/api/maps/drivable-route', async (req: Request, res: Response) => {
    const { origin, destination } = req.body ?? {};
    if (!isGeoPoint(origin) || !isGeoPoint(destination)) {
      res.status(400).json({ error: 'Valid origin and destination coordinates are required.' });
      return;
    }
    try {
      const base = process.env.OSRM_BASE_URL?.trim() || 'https://router.project-osrm.org';
      const coords = `${origin.lon},${origin.lat};${destination.lon},${destination.lat}`;
      const response = await fetch(`${base}/route/v1/driving/${coords}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Routing unavailable');
      const data = await response.json() as { code?: string; routes?: Array<{ distance: number; duration: number; geometry: { coordinates: number[][] } }> };
      const route = data.routes?.[0];
      if (data.code !== 'Ok' || !route || !Number.isFinite(route.distance) || route.distance <= 0) throw new Error('No route');
      const raw: GeoPoint[] = route.geometry.coordinates.map(([lon, lat]) => ({ lat, lon })).filter(isGeoPoint);
      if (raw.length < 2) throw new Error('No geometry');
      const points = resampleGeoRoute(raw, Math.max(40, route.distance / 5999));
      const elevationPoints = resampleGeoRoute(raw, Math.max(50, route.distance / 79));
      try {
        const query = new URLSearchParams({ latitude: elevationPoints.map(p => p.lat.toFixed(5)).join(','), longitude: elevationPoints.map(p => p.lon.toFixed(5)).join(',') });
        const elevation = await fetch(`https://api.open-meteo.com/v1/elevation?${query}`, { signal: AbortSignal.timeout(4000) });
        if (elevation.ok) {
          const heights = (await elevation.json() as { elevation?: number[] }).elevation;
          if (heights?.length === elevationPoints.length && heights.every(Number.isFinite)) points.forEach((p, i) => {
            const index = i / (points.length - 1) * (heights.length - 1);
            const lo = Math.floor(index), hi = Math.min(heights.length - 1, lo + 1);
            p.elevationM = heights[lo] + (heights[hi] - heights[lo]) * (index - lo);
          });
        }
      } catch { /* routed geometry remains usable without elevation */ }
      res.json({ points, distanceM: route.distance, durationS: route.duration, source: 'osrm' });
    } catch {
      res.status(503).json({ error: 'Open road routing is unavailable. The offline route remains available.' });
    }
  });

  app.get('/api/weather/live', async (req: Request, res: Response) => {
    const lat = Number.isFinite(Number(req.query.lat))
      ? Number(req.query.lat)
      : SHIVALIK_ANCHOR_COORDS.lat;
    const lon = Number.isFinite(Number(req.query.lon))
      ? Number(req.query.lon)
      : SHIVALIK_ANCHOR_COORDS.lon;
    // Live telemetry is shared by every client; 5 minutes of edge caching is
    // indistinguishable from real time and costs zero function invocations.
    setPublicCache(res, 300, 600);

    const mapsKey = getMapsApiKey();
    let quotaExceeded = false;

    // 1. Primary: Google Maps Weather API if key configured
    if (mapsKey) {
      try {
        const gUrl =
          `https://weather.googleapis.com/v1/currentConditions:lookup` +
          `?location.latitude=${lat.toFixed(4)}&location.longitude=${lon.toFixed(4)}` +
          `&key=${encodeURIComponent(mapsKey)}`;
        const gRes = await fetch(gUrl, { signal: AbortSignal.timeout(4500) });
        if (gRes.status === 429) {
          quotaExceeded = true;
        } else if (gRes.ok) {
          const gData = (await gRes.json()) as {
            temperature?: { degrees?: number };
            relativeHumidity?: number;
            cloudCover?: number;
            precipitation?: { qpf?: { quantity?: number } };
            visibility?: { distance?: number; unit?: string };
            wind?: { speed?: { value?: number } };
            isDaytime?: boolean;
            weatherCondition?: { description?: { text?: string }; type?: string };
          };
          const visRaw = Number(gData.visibility?.distance ?? 9.5);
          const visM = gData.visibility?.unit === 'METERS' ? visRaw : visRaw * 1000;
          const rainMm = Number(gData.precipitation?.qpf?.quantity ?? 0);
          const humidityPct = Number(gData.relativeHumidity ?? 64);
          const tempC = Number(gData.temperature?.degrees ?? 19);
          const cloudCoverPct = Number(gData.cloudCover ?? 35);
          const windKmh = Number(gData.wind?.speed?.value ?? 10);
          const isDay = gData.isDaytime !== false;
          const condText =
            gData.weatherCondition?.description?.text || 'Shivalik Foothills Live';
          const payload: LiveShivalikWeather = {
            locationName: SHIVALIK_ANCHOR_COORDS.name,
            lat,
            lon,
            tempC,
            humidityPct,
            cloudCoverPct,
            rainMm,
            visibilityM: Math.max(300, Math.round(visM)),
            windKmh,
            weatherCode: rainMm > 0.2 ? 61 : cloudCoverPct > 65 ? 3 : 1,
            isDay,
            conditionLabel: condText,
            mistCeilingM: Math.round(1700 - humidityPct * 5),
            source: 'google-weather',
            updatedIso: new Date().toISOString(),
          };
          res.json(payload);
          return;
        }
      } catch {
        // Fall through seamlessly to live Open-Meteo telemetry
      }
    }

    // 2. Secondary live telemetry: Open-Meteo real-time meteorological observation for Shivalik range
    try {
      const omUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
        `&current=temperature_2m,relative_humidity_2m,cloud_cover,rain,weather_code,is_day,wind_speed_10m,visibility` +
        `&timezone=Asia%2FKolkata`;
      const omRes = await fetch(omUrl, { signal: AbortSignal.timeout(4500) });
      if (omRes.ok) {
        const omData = (await omRes.json()) as {
          current?: {
            temperature_2m?: number;
            relative_humidity_2m?: number;
            cloud_cover?: number;
            rain?: number;
            weather_code?: number;
            is_day?: number;
            wind_speed_10m?: number;
            visibility?: number;
          };
        };
        const cur = omData.current;
        if (cur) {
          const code = Number(cur.weather_code ?? 2);
          const humidity = Number(cur.relative_humidity_2m ?? 65);
          const payload: LiveShivalikWeather = {
            locationName: SHIVALIK_ANCHOR_COORDS.name,
            lat,
            lon,
            tempC: Number(cur.temperature_2m ?? 19),
            humidityPct: humidity,
            cloudCoverPct: Number(cur.cloud_cover ?? 36),
            rainMm: Number(cur.rain ?? 0),
            visibilityM: Math.max(300, Math.round(Number(cur.visibility ?? 9000))),
            windKmh: Number(cur.wind_speed_10m ?? 11),
            weatherCode: code,
            isDay: Number(cur.is_day ?? 1) === 1,
            conditionLabel: mapWmoCodeLabel(code),
            mistCeilingM: Math.round(1680 - humidity * 4.8),
            source: 'open-meteo',
            updatedIso: new Date().toISOString(),
            quotaExceeded,
          };
          res.json(payload);
          return;
        }
      }
    } catch {
      // Fall through to calibrated climatology baseline
    }

    const fallback = createDefaultLiveWeather();
    fallback.quotaExceeded = quotaExceeded;
    res.json(fallback);
  });

  app.get('/api/maps/shivalik-topo', (_req: Request, res: Response) => {
    // Open static SRTM baseline profile only (Google Elevation API is never sampled for geometry)
    setPublicCache(res, 86400, 172800);
    res.json(createDefaultShivalikTopo());
  });

  app.get('/api/routes/north-india', async (_req: Request, res: Response) => {
    setPublicCache(res, 3600, 7200);
    const hubs = [
      { id: 'gurugram_cyberhub', name: 'Gurugram · Sector 72 / CyberHub', lat: 28.4065, lon: 77.0319, elevationM: 225, terrainType: 'plains_monotonic', segmentId: 'spr_gurugram' },
      { id: 'delhi_ncr', name: 'New Delhi · UER-II & IGI Corridor', lat: 28.6139, lon: 77.0285, elevationM: 229, terrainType: 'plains_monotonic', segmentId: 'uer_ii' },
      { id: 'chandigarh_s17', name: 'Chandigarh · Sector 17 Piazza', lat: 30.7398, lon: 76.7827, elevationM: 334, terrainType: 'foothill_terrace', segmentId: 'chandigarh_jan_marg' },
      { id: 'kasauli_ridge', name: 'Kasauli Heritage Ridge', lat: 30.8984, lon: 76.9652, elevationM: 1820, terrainType: 'hill_non_monotonic', segmentId: 'kasauli_old_mall' },
      { id: 'tata_myst', name: 'Tata Myst Residential Society · Kasauli', lat: 30.8443, lon: 77.0444, elevationM: 1560, terrainType: 'hill_non_monotonic', segmentId: 'joharji_tata_myst' },
      { id: 'shimla_ridge', name: 'Shimla Heritage Ridge & Mall', lat: 31.1048, lon: 77.1734, elevationM: 2206, terrainType: 'hill_non_monotonic', segmentId: 'nh5_narkanda' },
      { id: 'amritsar_golden', name: 'Amritsar · NH-44 Grand Trunk Plains', lat: 31.6340, lon: 74.8723, elevationM: 234, terrainType: 'plains_monotonic', segmentId: 'amritsar_nh44' },
    ];
    let elevationSource = 'srtm-calibrated';
    try {
      const lats = hubs.map((h) => h.lat.toFixed(4)).join(',');
      const lons = hubs.map((h) => h.lon.toFixed(4)).join(',');
      const omElev = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (omElev.ok) {
        const json = (await omElev.json()) as { elevation?: number[] };
        if (Array.isArray(json.elevation) && json.elevation.length === hubs.length) {
          elevationSource = 'open-meteo-dem';
          for (let i = 0; i < hubs.length; i++) {
            const val = Number(json.elevation[i]);
            if (Number.isFinite(val) && val > 150 && val < 3500) {
              hubs[i].elevationM = Math.round(val);
            }
          }
        }
      }
    } catch {
      // Calibrated SRTM elevation fallback remains active
    }
    res.json({
      corridor: 'North India Multi-Destination Network',
      elevationSource,
      hubs,
      updatedIso: new Date().toISOString(),
    });
  });

  app.post('/api/maps/route-corridor', async (req: Request, res: Response) => {
    const mapsKey = getMapsApiKey();
    const origin = (req.body?.origin as { lat?: number; lng?: number } | undefined) ?? {
      lat: 28.4065,
      lng: 77.0319,
    };
    const destination = (req.body?.destination as { lat?: number; lng?: number } | undefined) ?? {
      lat: 30.8443,
      lng: 77.0444,
    };
    const intermediates = Array.isArray(req.body?.intermediates)
      ? (req.body.intermediates as Array<{ lat?: number; lng?: number }>)
      : [
          { lat: 28.765, lng: 76.785 },
          { lat: 29.52, lng: 76.59 },
          { lat: 30.741, lng: 76.779 },
          { lat: 30.892, lng: 76.994 },
        ];

    if (!mapsKey) {
      res.json({
        encodedPolyline: '',
        distanceKm: 400.0,
        durationMin: 355,
        source: 'calibrated-fallback',
        quotaExceeded: false,
      });
      return;
    }

    try {
      const routesRes = await fetch(
        'https://routes.googleapis.com/directions/v2:computeRoutes',
        {
          method: 'POST',
          signal: AbortSignal.timeout(5500),
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': mapsKey,
            'X-Goog-FieldMask':
              'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters',
          },
          body: JSON.stringify({
            origin: {
              location: {
                latLng: {
                  latitude: Number(origin.lat ?? 28.4065),
                  longitude: Number(origin.lng ?? 77.0319),
                },
              },
            },
            destination: {
              location: {
                latLng: {
                  latitude: Number(destination.lat ?? 30.8443),
                  longitude: Number(destination.lng ?? 77.0444),
                },
              },
            },
            intermediates: intermediates.map((pt) => ({
              location: {
                latLng: {
                  latitude: Number(pt.lat ?? 29.52),
                  longitude: Number(pt.lng ?? 76.59),
                },
              },
            })),
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_AWARE',
            computeAlternativeRoutes: false,
            languageCode: 'en-US',
            units: 'METRIC',
          }),
        }
      );

      if (routesRes.status === 429) {
        res.json({
          encodedPolyline: '',
          distanceKm: 400.0,
          durationMin: 355,
          source: 'calibrated-fallback',
          quotaExceeded: true,
        });
        return;
      }

      if (!routesRes.ok) {
        const errText = await routesRes.text().catch(() => '');
        const isQuota =
          errText.includes('RESOURCE_EXHAUSTED') ||
          errText.includes('OVER_QUERY_LIMIT') ||
          errText.toLowerCase().includes('quota');
        res.json({
          encodedPolyline: '',
          distanceKm: 400.0,
          durationMin: 355,
          source: 'calibrated-fallback',
          quotaExceeded: isQuota,
        });
        return;
      }

      const routesJson = (await routesRes.json()) as {
        routes?: Array<{
          distanceMeters?: number;
          duration?: string;
          polyline?: { encodedPolyline?: string };
        }>;
      };
      const best = routesJson.routes?.[0];
      const distMeters = Number(best?.distanceMeters ?? 400000);
      const durationSec = Number(String(best?.duration ?? '21300s').replace('s', '')) || 21300;

      res.json({
        encodedPolyline: best?.polyline?.encodedPolyline ?? '',
        distanceKm: Number((distMeters / 1000).toFixed(1)),
        durationMin: Math.round(durationSec / 60),
        source: best?.polyline?.encodedPolyline ? 'google-routes' : 'calibrated-fallback',
        quotaExceeded: false,
      });
    } catch {
      res.json({
        encodedPolyline: '',
        distanceKm: 379.5,
        durationMin: 340,
        source: 'calibrated-fallback',
        quotaExceeded: false,
      });
    }
  });

  app.get('/api/maps/static-nh5', async (req: Request, res: Response) => {
    const mapsKey = getMapsApiKey();
    if (!mapsKey) {
      res.status(404).json({ error: 'GOOGLE_MAPS_API_KEY not configured.' });
      return;
    }

    const reqType = String(req.query.maptype || 'terrain').toLowerCase();
    const maptype =
      reqType === 'hybrid' || reqType === 'roadmap' || reqType === 'satellite'
        ? reqType
        : 'terrain';
    setPublicCache(res, 3600, 86400);

    const pathCoords = CALIBRATED_NH5_WAYPOINTS.map(
      (w) => `${w.lat.toFixed(4)},${w.lon.toFixed(4)}`
    ).join('|');

    const staticUrl =
      `https://maps.googleapis.com/maps/api/staticmap` +
      `?center=30.805,76.915&zoom=10&size=640x300&scale=2&maptype=${maptype}` +
      `&path=${encodeURIComponent(`color:0x38bdf8ff|weight:5|${pathCoords}`)}` +
      `&markers=${encodeURIComponent('color:green|label:C|30.7398,76.7827')}` +
      `&markers=${encodeURIComponent('color:orange|label:D|30.8984,77.0185')}` +
      `&markers=${encodeURIComponent('color:red|label:K|30.8443,76.9765')}` +
      `&key=${encodeURIComponent(mapsKey)}`;

    try {
      const imgRes = await fetch(staticUrl, { signal: AbortSignal.timeout(5500) });
      if (imgRes.status === 429 || imgRes.status === 403) {
        const bodyText = await imgRes.text().catch(() => '');
        const isQuota =
          imgRes.status === 429 ||
          bodyText.includes('RESOURCE_EXHAUSTED') ||
          bodyText.toLowerCase().includes('quota');
        if (isQuota) {
          res.status(429).json({
            error: 'Google Maps Static API quota reached.',
            quotaExceeded: true,
          });
        } else {
          res.status(200).json({
            available: false,
            reason: 'static-api-not-enabled',
            quotaExceeded: false,
          });
        }
        return;
      }
      if (!imgRes.ok) {
        res.status(200).json({
          available: false,
          reason: 'static-api-unavailable',
          quotaExceeded: false,
        });
        return;
      }

      const contentType = imgRes.headers.get('content-type') || 'image/png';
      const buf = Buffer.from(await imgRes.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Google Maps Static API request timed out.' });
    }
  });

  app.post('/api/ai/copilot', async (req: Request, res: Response) => {
    // Fast-fail before any prompt construction or analytics work.
    if (!hasConfiguredModelProvider()) {
      res.status(503).json({ error: 'No AI provider is configured on this deployment.' });
      return;
    }
    const body = (req.body || {}) as CopilotRequestBody;
    const roadName = String(body.roadName || 'SPR Gurugram').slice(0, 120);
    const routeName = String(body.routeName || 'Gurugram to Kasauli').slice(0, 120);
    const region = String(body.region || 'Gurugram, Haryana').slice(0, 120);
    const lat = Number.isFinite(body.lat) ? Number(body.lat).toFixed(4) : '28.4065';
    const lon = Number.isFinite(body.lon) ? Number(body.lon).toFixed(4) : '77.0319';
    const elevationM = Number.isFinite(body.elevationM) ? Math.round(Number(body.elevationM)) : 225;
    const speedKmh = Number.isFinite(body.speedKmh) ? Math.round(Number(body.speedKmh)) : 0;
    const odometerKm = Number.isFinite(body.odometerKm) ? Number(body.odometerKm).toFixed(1) : '0.0';
    const aerialKm = Number.isFinite(body.aerialKm) ? Number(body.aerialKm).toFixed(1) : '0.0';
    const weather = String(body.weather || 'summer').slice(0, 32);
    const question = body.question ? String(body.question).trim().slice(0, 300) : '';

    try {
      const teleportMenu = TELEPORT_DESTINATIONS.map(
        (d) => `${d.id}="${d.label}" (Km ${d.odometerKmHint}, ${d.elevationM}m)`
      ).join('; ');
      const analytics = await analyzeDrivingSession({
        ...(body.diagnostics ?? {}),
        distanceKm: body.odometerKm,
        totalDistanceKm: body.totalRouteKm,
      });
      const prompt = [
        `You are an expert North India highway navigator and road-trip co-pilot with Fast-Travel teleport capability.`,
        `Selected trip: ${routeName}. Current road segment: ${roadName}.`,
        `Live Telemetry:`,
        `- Current Highway: ${roadName}`,
        `- Region: ${region}`,
        `- Coordinates: ${lat}° N, ${lon}° E (Elevation: ${elevationM} m ASL)`,
        `- Speed: ${speedKmh} km/h | Road Distance: ${odometerKm} km | Aerial Distance: ${aerialKm} km`,
        `- Weather & Season Mode: ${weather}`,
        `Structured diagnostics (machine-computed; do not invent missing observations): ${JSON.stringify(analytics)}`,
        `Canonical Teleport Destinations (id="Label"): ${teleportMenu}`,
        question
          ? `Driver Input: "${question}"`
          : `Give a crisp, authentic briefing for the selected ${routeName} trip at ${roadName}. Match road advice and landmarks to the selected destination.`,
        `Action rules:`,
        `- If the driver explicitly asks to go to, jump to, teleport to, take them to, or spawn at a corridor place (e.g. "Take me to Kasauli", "Teleport to Sector 17 Chandigarh", "Jump to Dharampur"), set action="teleport" and teleportTargetId to the exact matching canonical id from the list above.`,
        `- Otherwise set action="briefing" and teleportTargetId="".`,
        `- If the driver requests cabin climate / AC temperature or windshield defroster (e.g. "turn on defroster", "defog windshield", "set AC to 20", "make cabin warmer", "turn off AC"), set climateCommand to one of: "set_temp" (with numeric targetTempC 16..28), "cool", "heat", "ac_off", "defrost_on", "defrost_off". Otherwise set climateCommand="none" and targetTempC=22.`,
        `Respond concisely with real-world cues and landmarks relevant to the selected trip (for example Murthal dhabas and tolls, the NH-5 foothill climb, the Beas valley, Amritsar heritage approaches, or the Aravalli corridor). Do not describe a destination that is not on this trip.`,
      ].join('\n');

      const modelResult = await askModel<Record<string, unknown>>(prompt);
      const parsed = modelResult.value as {
        headline?: string;
        commentary?: string;
        routeTip?: string;
        action?: string;
        teleportTargetId?: string;
        climateCommand?: string;
        targetTempC?: number;
      };

      const cleanTargetId =
        parsed.action === 'teleport' &&
        parsed.teleportTargetId &&
        CANONICAL_TELEPORT_IDS.includes(parsed.teleportTargetId)
          ? parsed.teleportTargetId
          : '';
      const cleanAction = cleanTargetId ? 'teleport' : 'briefing';
      const allowedClimate = new Set([
        'none',
        'set_temp',
        'cool',
        'heat',
        'ac_off',
        'defrost_on',
        'defrost_off',
      ]);
      const cleanClimate =
        parsed.climateCommand && allowedClimate.has(parsed.climateCommand)
          ? parsed.climateCommand
          : 'none';
      const cleanTempC = Number.isFinite(parsed.targetTempC)
        ? Math.round(Math.max(16, Math.min(28, Number(parsed.targetTempC))))
        : 22;

      res.json({
        headline: parsed.headline || roadName,
        commentary: parsed.commentary || 'Drive attentively and follow posted signs.',
        routeTip: parsed.routeTip || 'Keep steady lane discipline ahead.',
        action: cleanAction,
        teleportTargetId: cleanTargetId,
        climateCommand: cleanClimate,
        targetTempC: cleanTempC,
        provider: modelResult.provider,
        diagnostics: analytics,
      });
    } catch (err) {
      const status = err instanceof ModelRouterError && err.code === 'unconfigured' ? 503 : 502;
      res.status(status).json({
        error: status === 503
          ? 'No AI provider is configured on the server.'
          : 'The configured AI providers could not complete the coach request.',
      });
    }
  });

  app.post('/api/decisions/evaluate-drive', async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
        return;
      }
      const decisionsAi = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const body = req.body || {};
      const inputSummary = `Driving on ${body.roadName || 'Highway'}, speed ${body.speedKmh || 0} km/h, elevation ${body.elevationM || 225}m ASL, weather ${body.weather || 'summer'}.`;

      const result = await decisionsAi.decisions.create({
        model: 'gemini-decision-1',
        input: inputSummary,
        questions: {
          is_mountain_climb: {
            type: 'noul',
            instructions: 'Is the vehicle currently climbing steep mountain switchbacks or hills in the Shivalik range?',
            criteria: {
              true_description: 'Elevation is greater than 600m ASL and road class is hill or expressway pass.',
              false_description: 'Vehicle is on flat plains or urban sectors.',
            },
          },
          driving_risk_level: {
            type: 'choice',
            instructions: 'What is the driving risk level for current conditions?',
            criteria: {
              safe: 'Dry weather, moderate speed, good visibility.',
              caution: 'Monsoon rain, wet asphalt, or night driving.',
              hazardous: 'Dense fog, steep gorge curves, or excessive speed.',
            },
          },
          trip_completion_readiness: {
            type: 'score',
            instructions: 'How close is the driver to completing the NCR to Tata Myst Kasauli journey?',
            criteria: [
              'Just started in Gurugram NCR',
              'Cruising expressways and KMP / Trans-Haryana',
              'Passing Chandigarh sector grid',
              'Climbing Shivalik foothills and near Tata Myst Kasauli',
            ],
          },
        },
      });

      res.json({ ok: true, answers: result.answers });
    } catch {
      res.status(502).json({ error: 'The drive-risk analysis service is temporarily unavailable.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    accept() {},
    prune() {},
    dispose() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [path.join(process.cwd(), 'dist'), path.join(__dirname, 'dist')];
    const distDir = distCandidates.find((p) => existsSync(p)) ?? distCandidates[1];
    app.use(express.static(distDir));
    // Serve the SPA shell from memory. `res.sendFile` streams the file without a
    // deterministic end on some Chromium/Express-5 combinations, which leaves the
    // document stuck before DOMContentLoaded (the loader never clears).
    const indexPath = path.join(distDir, 'index.html');
    const indexHtml = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';
    app.get('*all', (_req: Request, res: Response) => {
      if (!indexHtml) {
        res.status(404).type('text/plain').send('Build not found. Run npm run build.');
        return;
      }
      res.status(200).type('html').send(indexHtml);
    });
  }

  return app;
}

async function startServer() {
  const app = await createApp();

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`NCR-to-Kasauli server listening on http://localhost:${PORT} (bound 0.0.0.0)`);
});

  const liveTranslateWss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/api/live-translate') {
        liveTranslateWss.handleUpgrade(request, socket, head, (ws) => {
          liveTranslateWss.emit('connection', ws, request);
        });
      }
    } catch {
      // Ignore malformed upgrade URLs
    }
  });

  liveTranslateWss.on('connection', (clientWs: WebSocket) => {
    type LiveSession = Awaited<ReturnType<GoogleGenAI['live']['connect']>>;
    let liveSession: LiveSession | null = null;
    let closed = false;

    const sendClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeLiveSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    };

    clientWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(String(rawData)) as {
          type?: string;
          targetLanguageCode?: string;
          data?: string;
        };

        if (msg.type === 'start') {
          closeLiveSession();
          const client = liveAi ?? getLiveApiClient();
          if (!client) {
            sendClient({
              type: 'error',
              error: 'GEMINI_API_KEY is not configured on the server for Live Translation.',
            });
            return;
          }

          const targetLanguageCode = String(msg.targetLanguageCode || 'hi').slice(0, 12);
          try {
            liveSession = await client.live.connect({
              model: 'gemini-4-live-translate',
              config: {
                responseModalities: [Modality.AUDIO],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                translationConfig: {
                  targetLanguageCode,
                  echoTargetLanguage: false,
                },
              },
              callbacks: {
                onopen: () => {
                  sendClient({ type: 'ready', targetLanguageCode });
                },
                onmessage: (serverMsg) => {
                  const sc = serverMsg.serverContent;
                  if (!sc) return;
                  if (sc.interrupted) {
                    sendClient({ type: 'interrupted' });
                  }
                  if (sc.inputTranscription?.text) {
                    sendClient({
                      type: 'inputTranscript',
                      text: sc.inputTranscription.text,
                    });
                  }
                  if (sc.outputTranscription?.text) {
                    sendClient({
                      type: 'outputTranscript',
                      text: sc.outputTranscription.text,
                    });
                  }
                  const parts = sc.modelTurn?.parts ?? [];
                  for (const part of parts) {
                    if (part.inlineData?.data) {
                      sendClient({
                        type: 'audio',
                        data: part.inlineData.data,
                        mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                      });
                    }
                  }
                  if (sc.turnComplete) {
                    sendClient({ type: 'turnComplete' });
                  }
                },
                onerror: (errEvent) => {
                  sendClient({
                    type: 'error',
                    error:
                      (errEvent as { message?: string })?.message ||
                      'Gemini Live Translation session error.',
                  });
                },
                onclose: () => {
                  if (!closed) {
                    sendClient({ type: 'closed' });
                  }
                },
              },
            });
          } catch (connectErr) {
            sendClient({
              type: 'error',
              error:
                connectErr instanceof Error
                  ? connectErr.message
                  : 'Failed to connect to gemini-4-live-translate.',
            });
          }
          return;
        }

        if (msg.type === 'audio' && msg.data && liveSession) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
          return;
        }

        if (msg.type === 'stop') {
          closeLiveSession();
          sendClient({ type: 'closed' });
        }
      } catch (err) {
        sendClient({
          type: 'error',
          error: err instanceof Error ? err.message : 'Invalid Live Translation message.',
        });
      }
    });

    clientWs.on('close', () => {
      closed = true;
      closeLiveSession();
    });
  });
}

// Local/self-hosted runtime boots the HTTP + WebSocket server; on Vercel the
// Express app is exported through api/index.ts as a serverless function instead.
if (!process.env.VERCEL) void startServer();
