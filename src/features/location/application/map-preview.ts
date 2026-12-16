/**
 * Shared geometry for the public directory map previews.
 *
 * The directory cards used to embed ~21 third-party OSM tiles each, fetched
 * from France on every first visit. Instead, the server composes the tiles
 * once into a single same-origin WebP preview (`/api/map-preview`) that the
 * browser and CDN can cache. This module keeps the projection math pure so
 * both the route handler and the view agree on the exact viewport.
 */

export const MAP_PREVIEW_ZOOM = 15;
export const MAP_PREVIEW_TILE_SIZE = 256;
/** Output pixels: 2x the 640x176 CSS viewport of the card loupe. */
export const MAP_PREVIEW_WIDTH = 1280;
export const MAP_PREVIEW_HEIGHT = 352;

const MAX_MERCATOR_LAT = 85.0511;

export type WorldPixel = { x: number; y: number };

export function latLngToWorldPixel(
  lat: number,
  lng: number,
  zoom: number = MAP_PREVIEW_ZOOM,
): WorldPixel {
  const safeLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const radians = (safeLat * Math.PI) / 180;
  const worldSize = MAP_PREVIEW_TILE_SIZE * 2 ** zoom;
  return {
    x: ((lng + 180) / 360) * worldSize,
    y: ((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * worldSize,
  };
}

export type MapPreviewTile = {
  /** Tile column, wrapped into [0, 2^zoom). */
  x: number;
  y: number;
  /** Region of the 256px tile that intersects the preview viewport. */
  cropLeft: number;
  cropTop: number;
  cropWidth: number;
  cropHeight: number;
  /** Placement of the cropped region inside the output image. */
  left: number;
  top: number;
};

/**
 * Tiles intersecting the fixed preview viewport centered on the coordinates,
 * with per-tile crop and placement rectangles ready for server-side
 * compositing. Columns wrap around the antimeridian; rows outside the world
 * are skipped.
 */
export function mapPreviewTiles(
  lat: number,
  lng: number,
  zoom: number = MAP_PREVIEW_ZOOM,
): MapPreviewTile[] {
  const center = latLngToWorldPixel(lat, lng, zoom);
  // Integer viewport origin: sharp extract/composite offsets must be integers.
  const left = Math.round(center.x - MAP_PREVIEW_WIDTH / 2);
  const top = Math.round(center.y - MAP_PREVIEW_HEIGHT / 2);
  const tileCount = 2 ** zoom;

  const firstColumn = Math.floor(left / MAP_PREVIEW_TILE_SIZE);
  const lastColumn = Math.floor((left + MAP_PREVIEW_WIDTH - 1) / MAP_PREVIEW_TILE_SIZE);
  const firstRow = Math.floor(top / MAP_PREVIEW_TILE_SIZE);
  const lastRow = Math.floor((top + MAP_PREVIEW_HEIGHT - 1) / MAP_PREVIEW_TILE_SIZE);

  const tiles: MapPreviewTile[] = [];
  for (let row = firstRow; row <= lastRow; row += 1) {
    if (row < 0 || row >= tileCount) continue;
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const tileLeft = column * MAP_PREVIEW_TILE_SIZE;
      const tileTop = row * MAP_PREVIEW_TILE_SIZE;
      const cropLeft = Math.max(left, tileLeft) - tileLeft;
      const cropTop = Math.max(top, tileTop) - tileTop;
      const cropWidth = Math.min(left + MAP_PREVIEW_WIDTH, tileLeft + MAP_PREVIEW_TILE_SIZE) - Math.max(left, tileLeft);
      const cropHeight = Math.min(top + MAP_PREVIEW_HEIGHT, tileTop + MAP_PREVIEW_TILE_SIZE) - Math.max(top, tileTop);
      if (cropWidth <= 0 || cropHeight <= 0) continue;
      tiles.push({
        x: ((column % tileCount) + tileCount) % tileCount,
        y: row,
        cropLeft,
        cropTop,
        cropWidth,
        cropHeight,
        left: Math.max(left, tileLeft) - left,
        top: Math.max(top, tileTop) - top,
      });
    }
  }
  return tiles;
}

/** Normalizes coordinates to the six decimals used in cache keys and URLs. */
export function parseMapPreviewParams(
  params: URLSearchParams,
): { lat: number; lng: number } | null {
  const rawLat = params.get("lat");
  const rawLng = params.get("lng");
  if (rawLat === null || rawLat.trim() === "" || rawLng === null || rawLng.trim() === "") {
    return null;
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -MAX_MERCATOR_LAT || lat > MAX_MERCATOR_LAT) return null;
  if (lng < -180 || lng > 180) return null;
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

export function buildMapPreviewUrl(lat: number, lng: number): string {
  return `/api/map-preview?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
}