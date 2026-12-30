"use client";

import Image from "next/image";
import { useState } from "react";
import type { ComboMediaSlot } from "@/types/types";

const mediaClassName =
  "pointer-events-none absolute inset-0 h-full w-full object-cover object-center select-none";

export interface ReelMediaProps {
  image: string;
  priority?: boolean;
  videoUrl?: string | null;
  comboMedia?: ComboMediaSlot[];
  alt: string;
  videoRef?: React.Ref<HTMLVideoElement>;
}

export default function ReelMedia({
  image,
  priority = false,
  videoUrl,
  comboMedia,
  alt,
  videoRef,
}: ReelMediaProps) {
  const [hasVideoError, setHasVideoError] = useState(false);
  const [failedSlotVideos, setFailedSlotVideos] = useState<
    Record<string, boolean>
  >({});

  const visibleSlots = (comboMedia ?? []).filter(
    (slot) => Boolean(slot.image) || Boolean(slot.videoUrl),
  );

  if (visibleSlots.length > 1) {
    const slots = visibleSlots.slice(0, 4);
    const gridClass =
      slots.length === 2
        ? "grid-rows-2"
        : "grid-cols-2 grid-rows-2";
    const firstImageIndex = slots.findIndex(
      (slot) => slot.image && (!slot.videoUrl || failedSlotVideos[slot.itemId]),
    );
    const firstVideoIndex = slots.findIndex(
      (slot) => Boolean(slot.videoUrl) && !failedSlotVideos[slot.itemId],
    );

    return (
      <div
        data-testid="reel-combo-split-media"
        className={`absolute inset-0 z-[1] grid h-full w-full overflow-hidden bg-white/15 gap-[1.5px] ${gridClass}`}
      >
        {slots.map((slot, idx) => {
          const spanFullRow = slots.length === 3 && idx === 2;
          const showSlotVideo =
            Boolean(slot.videoUrl) && !failedSlotVideos[slot.itemId];
          const isPrimaryVideo = idx === firstVideoIndex;

          return (
            <div
              key={`${slot.itemId}-${idx}`}
              className={`relative h-full w-full overflow-hidden bg-[#141416] ${
                spanFullRow ? "col-span-2" : ""
              }`}
            >
              {showSlotVideo ? (
                <video
                  ref={isPrimaryVideo ? videoRef : undefined}
                  data-testid={isPrimaryVideo ? "reel-video" : undefined}
                  src={slot.videoUrl!}
                  poster={slot.image ?? undefined}
                  autoPlay
                  muted
                  playsInline
                  loop
                  controls={false}
                  disablePictureInPicture
                  disableRemotePlayback
                  controlsList="nodownload nofullscreen noremoteplayback"
                  preload="metadata"
                  onError={() =>
                    setFailedSlotVideos((prev) => ({
                      ...prev,
                      [slot.itemId]: true,
                    }))
                  }
                  className={mediaClassName}
                />
              ) : slot.image ? (
                <Image
                  fill
                  unoptimized
                  src={slot.image}
                  loading={priority && idx === firstImageIndex ? "eager" : "lazy"}
                  fetchPriority={priority && idx === firstImageIndex ? "high" : "auto"}
                  alt={slot.name}
                  className={mediaClassName}
                />
              ) : null}

              <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-[#f4f3f1] backdrop-blur-md">
                {slot.quantity > 1 ? `${slot.quantity} × ` : ""}
                {slot.name}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-[1] h-full w-full overflow-hidden bg-[#141416]">
      {videoUrl && !hasVideoError ? (
        <video
          ref={videoRef}
          data-testid="reel-video"
          src={videoUrl}
          poster={image || undefined}
          muted
          playsInline
          loop
          controls={false}
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload nofullscreen noremoteplayback"
          preload="none"
          onError={() => setHasVideoError(true)}
          className={mediaClassName}
        />
      ) : image ? (
        <Image
          fill
          unoptimized
          src={image}
          alt={alt}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          className={mediaClassName}
        />
      ) : null}
    </div>
  );
}
