"use client";

import { useState } from "react";
import {
  buildMapPreviewUrl,
  MAP_PREVIEW_HEIGHT,
  MAP_PREVIEW_WIDTH,
  MAP_PREVIEW_TILE_SIZE,
  MAP_PREVIEW_ZOOM,
  mapPreviewTiles,
} from "@/features/location/application/map-preview";

function MapImage({ lat, lng }: { lat: number; lng: number }) {
  const [fallbackWidth, setFallbackWidth] = useState<number | null>(null);
  if (fallbackWidth === null) {
    return (
      // Keep one projected pixel per CSS pixel so street names remain readable.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={buildMapPreviewUrl(lat, lng)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        width={MAP_PREVIEW_WIDTH}
        height={MAP_PREVIEW_HEIGHT}
        className="absolute inset-0 h-full w-full max-w-none select-none object-none object-center"
        onError={(event) => setFallbackWidth(event.currentTarget.clientWidth || MAP_PREVIEW_WIDTH)}
      />
    );
  }

  // Include a margin for resizing while avoiding requests for distant tiles.
  const halfWidth = Math.max(320, fallbackWidth / 2);
  return mapPreviewTiles(lat, lng).filter(({ left, top, cropWidth, cropHeight }) =>
    left < MAP_PREVIEW_WIDTH / 2 + halfWidth &&
    left + cropWidth > MAP_PREVIEW_WIDTH / 2 - halfWidth &&
    top < MAP_PREVIEW_HEIGHT / 2 + 88 &&
    top + cropHeight > MAP_PREVIEW_HEIGHT / 2 - 88
  ).map(({ x, y, left, top, cropLeft, cropTop }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={`${x}:${y}`}
      src={`https://${"abc"[(x + y) % 3]}.tile.openstreetmap.fr/osmfr/${MAP_PREVIEW_ZOOM}/${x}/${y}.png`}
      alt=""
      loading="lazy"
      draggable={false}
      width={MAP_PREVIEW_TILE_SIZE}
      height={MAP_PREVIEW_TILE_SIZE}
      className="absolute max-w-none select-none"
      style={{
        left: `calc(50% + ${left - cropLeft - MAP_PREVIEW_WIDTH / 2}px)`,
        top: `calc(50% + ${top - cropTop - MAP_PREVIEW_HEIGHT / 2}px)`,
      }}
      onError={(event) => { event.currentTarget.hidden = true; }}
    />
  ));
}

export function LocationMapPreview({ lat, lng, name }: { lat: number; lng: number; name: string }) {
  return (
    <div
      className="relative h-44 w-full overflow-hidden bg-[#141417]"
      role="group"
      aria-label={`Mapa de ubicación de ${name}`}
    >
      <span className="sr-only">
        Ubicación de {name}: {lat.toFixed(6)}, {lng.toFixed(6)}
      </span>

      <div className="pointer-events-none absolute inset-0 [filter:invert(1)_hue-rotate(180deg)_saturate(0.35)_brightness(0.88)_contrast(0.95)]">
        <MapImage key={buildMapPreviewUrl(lat, lng)} lat={lat} lng={lng} />
      </div>

      {/* Subtle dark vignette + bottom fade for CTA legibility */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(circle_at_center,transparent_35%,rgba(16,16,19,0.55)_100%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-14 bg-gradient-to-t from-[#101013]/80 via-[#101013]/30 to-transparent"
      />

      {/* Minimalist dark-mode pin with warm accent halo */}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 z-10 size-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#d97757]/20 ring-1 ring-[#d97757]/35"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex size-6 -translate-x-1/2 -translate-y-full rotate-[-45deg] items-center justify-center rounded-[50%_50%_50%_0] border-2 border-[#f4f3f1] bg-[#d97757] shadow-[0_4px_12px_rgba(0,0,0,0.65)]"
      >
        <span className="size-2 rounded-full bg-[#141417]" />
      </span>

      <span className="absolute right-2 top-1.5 z-10 rounded-md border border-white/10 bg-[#101013]/75 px-1.5 py-0.5 text-[9px] leading-tight text-white/50 backdrop-blur-sm">
        ©{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="hover:text-white/80 hover:underline"
        >
          OpenStreetMap contributors
        </a>{" "}
        ·{" "}
        <a
          href="https://www.openstreetmap.fr/"
          target="_blank"
          rel="noreferrer"
          className="hover:text-white/80 hover:underline"
        >
          OpenStreetMap France
        </a>
      </span>
    </div>
  );
}