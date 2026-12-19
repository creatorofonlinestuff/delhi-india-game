export interface GeoLatLon {
  lat: number;
  lon: number;
}

export interface OsmTilePlacement {
  z: number;
  x: number;
  y: number;
  left: number;
  top: number;
  size: number;
  url: string;
}

export interface OsmStaticMapPlan {
  width: number;
  height: number;
  zoom: number;
  tileSize: number;
  tiles: OsmTilePlacement[];
  route: Array<{ x: number; y: number }>;
  attribution: string;
}

const MAX_MERCATOR_LAT = 85.05112878;

/**
 * Fractional Web-Mercator tile coordinates for a lon/lat at a zoom level.
 * Integer parts address the tile, the fraction positions inside it.
 */
export function lonLatToTileFrac(
  lon: number,
  lat: number,
  zoom: number
): { x: number; y: number } {
  const n = 2 ** zoom;
  const latRad = (Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  };
}

/**
 * Plans a seamless grid of free OpenStreetMap raster tiles that frames a whole
 * route, plus the projected route polyline in viewport pixels. Pure and
 * deterministic so it can be unit-tested without a DOM or network.
 */
export function planOsmStaticMap(
  route: readonly GeoLatLon[],
  width = 420,
  height = 200,
  tileSize = 256
): OsmStaticMapPlan {
  const pts: GeoLatLon[] =
    route.length >= 2
      ? route.map((p) => ({ lat: p.lat, lon: p.lon }))
      : [
          { lat: 28.61, lon: 77.21 },
          { lat: 28.62, lon: 77.22 },
        ];
  const pad = 22;

  const spanAtZoom = (z: number) => {
    const frac = pts.map((p) => lonLatToTileFrac(p.lon, p.lat, z));
    const xs = frac.map((f) => f.x);
    const ys = frac.map((f) => f.y);
    return {
      frac,
      spanX: (Math.max(...xs) - Math.min(...xs)) * tileSize,
      spanY: (Math.max(...ys) - Math.min(...ys)) * tileSize,
    };
  };

  let zoom = 3;
  let chosen = spanAtZoom(3);
  for (let z = 15; z >= 3; z--) {
    const s = spanAtZoom(z);
    if (s.spanX <= width - pad * 2 && s.spanY <= height - pad * 2) {
      zoom = z;
      chosen = s;
      break;
    }
  }

  const xs = chosen.frac.map((f) => f.x * tileSize);
  const ys = chosen.frac.map((f) => f.y * tileSize);
  const centerX = (Math.min(...xs) + Math.max(...xs)) * 0.5;
  const centerY = (Math.min(...ys) + Math.max(...ys)) * 0.5;
  const topLeftX = centerX - width * 0.5;
  const topLeftY = centerY - height * 0.5;

  const n = 2 ** zoom;
  const tiles: OsmTilePlacement[] = [];
  const firstTy = Math.floor(topLeftY / tileSize);
  const lastTy = Math.floor((topLeftY + height) / tileSize);
  const firstTx = Math.floor(topLeftX / tileSize);
  const lastTx = Math.floor((topLeftX + width) / tileSize);
  for (let ty = firstTy; ty <= lastTy; ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = firstTx; tx <= lastTx; tx++) {
      const wrappedX = ((tx % n) + n) % n;
      tiles.push({
        z: zoom,
        x: wrappedX,
        y: ty,
        left: tx * tileSize - topLeftX,
        top: ty * tileSize - topLeftY,
        size: tileSize,
        url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
      });
    }
  }

  return {
    width,
    height,
    zoom,
    tileSize,
    tiles,
    route: chosen.frac.map((f) => ({
      x: f.x * tileSize - topLeftX,
      y: f.y * tileSize - topLeftY,
    })),
    attribution: '© OpenStreetMap contributors',
  };
}
