import { NextResponse } from "next/server";
import sharp from "sharp";
import {
  MAP_PREVIEW_HEIGHT,
  MAP_PREVIEW_WIDTH,
  MAP_PREVIEW_ZOOM,
  mapPreviewTiles,
  parseMapPreviewParams,
} from "@/features/location/application/map-preview";

export const runtime = "nodejs";

/**
 * Composes the directory card map previews server-side. Each preview fetches
 * its OSM tiles once, stitches them into a single WebP and caches the result
 * in memory; browsers and the CDN cache the response for much longer. This
 * replaces ~21 cross-origin tile requests per card (63 per page) with one
 * cacheable same-origin image per business.
 */

const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;
const PREVIEW_CACHE_LIMIT = 100;
const TILE_CACHE_LIMIT = 600;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
const TILE_TIMEOUT_MS = 10_000;
const BREAKER_MS = 60_000;
const TILE_SUBDOMAINS = ["a", "b", "c"];
const USER_AGENT = "Komanda/1.0 map-preview (+https://kda.ar)";
const PREVIEW_CACHE_CONTROL =
  "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400";

type CacheEntry<T> = { expiresAt: number; value: T };

const previewCache = new Map<string, CacheEntry<Uint8Array<ArrayBuffer>>>();
const tileCache = new Map<string, CacheEntry<Buffer>>();
const previewInflight = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
const tileInflight = new Map<string, Promise<Buffer>>();
const requestWindows = new Map<string, { startedAt: number; count: number }>();
let tilesUnavailableUntil = 0;

function evictExpiredEntries(now: number) {
  for (const [key, entry] of previewCache) {
    if (entry.expiresAt <= now) previewCache.delete(key);
  }
  for (const [key, entry] of tileCache) {
    if (entry.expiresAt <= now) tileCache.delete(key);
  }
  for (const [key, window] of requestWindows) {
    if (now - window.startedAt >= RATE_WINDOW_MS) requestWindows.delete(key);
  }
}

function setWithCap<T>(map: Map<string, CacheEntry<T>>, key: string, entry: CacheEntry<T>, cap: number) {
  if (map.size >= cap && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, entry);
}

function tileUrl(x: number, y: number) {
  const subdomain = TILE_SUBDOMAINS[(x + y) % TILE_SUBDOMAINS.length];
  return `https://${subdomain}.tile.openstreetmap.fr/osmfr/${MAP_PREVIEW_ZOOM}/${x}/${y}.png`;
}

async function fetchTile(x: number, y: number): Promise<Buffer> {
  const key = `${MAP_PREVIEW_ZOOM}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const inflight = tileInflight.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TILE_TIMEOUT_MS);
    try {
      const response = await fetch(tileUrl(x, y), {
        signal: controller.signal,
        headers: { Accept: "image/png", "User-Agent": USER_AGENT },
      });
      if (!response.ok) throw new Error(`Tile upstream returned ${response.status}`);
      const body = Buffer.from(await response.arrayBuffer());
      setWithCap(tileCache, key, { expiresAt: Date.now() + TILE_TTL_MS, value: body }, TILE_CACHE_LIMIT);
      return body;
    } finally {
      clearTimeout(timeout);
      tileInflight.delete(key);
    }
  })();
  tileInflight.set(key, promise);
  return promise;
}

async function composePreview(lat: number, lng: number): Promise<Uint8Array<ArrayBuffer>> {
  const tiles = mapPreviewTiles(lat, lng);
  const sources = await Promise.all(tiles.map((tile) => fetchTile(tile.x, tile.y)));
  const layers = await Promise.all(
    tiles.map(async (tile, index) => ({
      input: await sharp(sources[index])
        .extract({
          left: tile.cropLeft,
          top: tile.cropTop,
          width: tile.cropWidth,
          height: tile.cropHeight,
        })
        .toBuffer(),
      left: tile.left,
      top: tile.top,
    })),
  );
  const body = await sharp({
    create: {
      width: MAP_PREVIEW_WIDTH,
      height: MAP_PREVIEW_HEIGHT,
      channels: 3,
      background: "#141417",
    },
  })
    .composite(layers)
    .webp({ quality: 82 })
    .toBuffer();
  return new Uint8Array(body);
}

function tilesUnavailable() {
  return NextResponse.json(
    { error: "MAP_TILES_UNAVAILABLE" },
    { status: 502, headers: { "Cache-Control": "public, max-age=30" } },
  );
}

export async function GET(request: Request) {
  const now = Date.now();
  evictExpiredEntries(now);

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const current = requestWindows.get(ip);
  const window = !current || now - current.startedAt >= RATE_WINDOW_MS
    ? { startedAt: now, count: 1 }
    : { ...current, count: current.count + 1 };
  requestWindows.set(ip, window);
  if (window.count > RATE_LIMIT) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const coordinates = parseMapPreviewParams(new URL(request.url).searchParams);
  if (!coordinates) {
    return NextResponse.json({ error: "INVALID_COORDINATES" }, { status: 400 });
  }

  const key = `${coordinates.lat},${coordinates.lng}`;
  const cached = previewCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return new NextResponse(cached.value, {
      headers: { "Content-Type": "image/webp", "Cache-Control": PREVIEW_CACHE_CONTROL },
    });
  }

  let inflight = previewInflight.get(key);
  if (!inflight) {
    if (now < tilesUnavailableUntil) return tilesUnavailable();
    inflight = composePreview(coordinates.lat, coordinates.lng).finally(() => {
      previewInflight.delete(key);
    });
    previewInflight.set(key, inflight);
  }

  try {
    const body = await inflight;
    setWithCap(previewCache, key, { expiresAt: Date.now() + PREVIEW_TTL_MS, value: body }, PREVIEW_CACHE_LIMIT);
    return new NextResponse(body, {
      headers: { "Content-Type": "image/webp", "Cache-Control": PREVIEW_CACHE_CONTROL },
    });
  } catch {
    // Fail closed for a minute so an upstream outage does not turn every
    // visitor into a burst of tile requests against the free OSM servers.
    tilesUnavailableUntil = Date.now() + BREAKER_MS;
    return tilesUnavailable();
  }
}