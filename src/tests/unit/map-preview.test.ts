import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  MAP_PREVIEW_HEIGHT,
  MAP_PREVIEW_TILE_SIZE,
  MAP_PREVIEW_WIDTH,
  MAP_PREVIEW_ZOOM,
  buildMapPreviewUrl,
  latLngToWorldPixel,
  mapPreviewTiles,
  parseMapPreviewParams,
} from "@/features/location/application/map-preview";

describe("map preview projection", () => {
  it("projects Pinamar coordinates onto the expected zoom-15 tile", () => {
    const pixel = latLngToWorldPixel(-37.1075, -56.8614);
    expect(Math.floor(pixel.x / MAP_PREVIEW_TILE_SIZE)).toBe(11208);
    expect(Math.floor(pixel.y / MAP_PREVIEW_TILE_SIZE)).toBe(20025);
  });

  it("lays out tiles that cover the whole preview viewport without gaps", () => {
    const tiles = mapPreviewTiles(-37.1075, -56.8614);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(24);

    let coveredArea = 0;
    const tileCount = 2 ** MAP_PREVIEW_ZOOM;
    for (const tile of tiles) {
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(tileCount);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeLessThan(tileCount);
      expect(tile.cropLeft).toBeGreaterThanOrEqual(0);
      expect(tile.cropTop).toBeGreaterThanOrEqual(0);
      expect(tile.cropLeft + tile.cropWidth).toBeLessThanOrEqual(MAP_PREVIEW_TILE_SIZE);
      expect(tile.cropTop + tile.cropHeight).toBeLessThanOrEqual(MAP_PREVIEW_TILE_SIZE);
      expect(tile.left).toBeGreaterThanOrEqual(0);
      expect(tile.top).toBeGreaterThanOrEqual(0);
      expect(tile.left + tile.cropWidth).toBeLessThanOrEqual(MAP_PREVIEW_WIDTH);
      expect(tile.top + tile.cropHeight).toBeLessThanOrEqual(MAP_PREVIEW_HEIGHT);
      coveredArea += tile.cropWidth * tile.cropHeight;
    }
    expect(coveredArea).toBe(MAP_PREVIEW_WIDTH * MAP_PREVIEW_HEIGHT);
  });

  it("wraps tile columns around the antimeridian", () => {
    const tiles = mapPreviewTiles(-37.1, 179.9999);
    const tileCount = 2 ** MAP_PREVIEW_ZOOM;
    expect(tiles.some((tile) => tile.x < 100)).toBe(true);
    expect(tiles.some((tile) => tile.x > tileCount - 100)).toBe(true);
    for (const tile of tiles) {
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(tileCount);
    }
  });

  it("builds a stable same-origin preview URL with six decimals", () => {
    expect(buildMapPreviewUrl(-37.1075, -56.8614)).toBe(
      "/api/map-preview?lat=-37.107500&lng=-56.861400",
    );
  });

  it("accepts valid coordinates and normalizes them to six decimals", () => {
    const params = new URLSearchParams({ lat: "-37.1075001", lng: "-56.8614" });
    expect(parseMapPreviewParams(params)).toEqual({ lat: -37.1075, lng: -56.8614 });
  });

  it("rejects missing, non-numeric or out-of-range coordinates", () => {
    expect(parseMapPreviewParams(new URLSearchParams())).toBeNull();
    expect(parseMapPreviewParams(new URLSearchParams({ lat: "abc", lng: "0" }))).toBeNull();
    expect(parseMapPreviewParams(new URLSearchParams({ lat: "91", lng: "0" }))).toBeNull();
    expect(parseMapPreviewParams(new URLSearchParams({ lat: "0", lng: "181" }))).toBeNull();
    expect(parseMapPreviewParams(new URLSearchParams({ lat: "-86", lng: "0" }))).toBeNull();
    expect(parseMapPreviewParams(new URLSearchParams({ lat: "Infinity", lng: "0" }))).toBeNull();
  });
});

describe("map preview route", () => {
  let tilePng: Buffer;

  beforeAll(async () => {
    tilePng = await sharp({
      create: {
        width: MAP_PREVIEW_TILE_SIZE,
        height: MAP_PREVIEW_TILE_SIZE,
        channels: 3,
        background: "#3a6ea5",
      },
    })
      .png()
      .toBuffer();
  });

  beforeEach(() => {
    vi.resetModules();
  });

  async function loadRoute() {
    return import("@/app/api/map-preview/route");
  }

  function stubTiles() {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(new Uint8Array(tilePng), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("composes tiles into a cached webp preview", async () => {
    const fetchMock = stubTiles();
    const { GET } = await loadRoute();

    const response = await GET(
      new Request("http://localhost/api/map-preview?lat=-37.107500&lng=-56.861400"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toContain("s-maxage=");
    const body = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(body).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBe(MAP_PREVIEW_WIDTH);
    expect(metadata.height).toBe(MAP_PREVIEW_HEIGHT);

    expect(fetchMock).toHaveBeenCalled();
    const firstUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(firstUrl).toMatch(/^https:\/\/[abc]\.tile\.openstreetmap\.fr\/osmfr\/15\/\d+\/\d+\.png$/);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(String(init?.headers && (init.headers as Record<string, string>)["User-Agent"])).toContain("Komanda");
  });

  it("serves repeated coordinates from the in-memory cache", async () => {
    const fetchMock = stubTiles();
    const { GET } = await loadRoute();
    const url = "http://localhost/api/map-preview?lat=-37.107500&lng=-56.861400";

    const first = await GET(new Request(url));
    expect(first.status).toBe(200);
    const callsAfterFirst = fetchMock.mock.calls.length;

    const second = await GET(new Request(url));
    expect(second.status).toBe(200);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });

  it("keeps cached maps available during a tile outage", async () => {
    const fetchMock = stubTiles();
    const { GET } = await loadRoute();
    const url = "http://localhost/api/map-preview?lat=-37.107500&lng=-56.861400";
    expect((await GET(new Request(url))).status).toBe(200);
    fetchMock.mockRejectedValue(new Error("offline"));
    expect((await GET(new Request("http://localhost/api/map-preview?lat=0&lng=0"))).status).toBe(502);
    fetchMock.mockClear();
    expect((await GET(new Request(url))).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid coordinates with 400", async () => {
    stubTiles();
    const { GET } = await loadRoute();

    const response = await GET(new Request("http://localhost/api/map-preview?lat=91&lng=0"));
    expect(response.status).toBe(400);
  });

  it("returns a bounded error and opens a circuit breaker when tiles are unavailable", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await loadRoute();

    const response = await GET(
      new Request("http://localhost/api/map-preview?lat=-37.107500&lng=-56.861400"),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "MAP_TILES_UNAVAILABLE" });

    const callsAfterFailure = fetchMock.mock.calls.length;
    const second = await GET(
      new Request("http://localhost/api/map-preview?lat=-37.200000&lng=-56.900000"),
    );
    expect(second.status).toBe(502);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFailure);
  });

  it("rate limits abusive clients", async () => {
    stubTiles();
    const { GET } = await loadRoute();

    let last: Response | undefined;
    for (let index = 0; index < 31; index += 1) {
      last = await GET(
        new Request(`http://localhost/api/map-preview?lat=-37.${String(index).padStart(6, "0")}&lng=-56.861400`, {
          headers: { "x-forwarded-for": "203.0.113.9" },
        }),
      );
    }
    expect(last?.status).toBe(429);
  });
});