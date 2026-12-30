"use client";

import { previewUrl } from "@/features/catalog/domain/published-media";
import Image from "next/image";
import { useRef, useState } from "react";
import { RiCameraLine, RiCloseLine, RiLoader4Line } from "@remixicon/react";
import { MEDIA_VIDEO_MAX_BYTES, mediaImageMimeTypes, mediaVideoMimeTypes } from "../domain/catalog.rules";
import { catalogFetch } from "./catalog-client";
import type { MediaValue } from "./catalog-editor-types";
import { optimizeProductImage } from "./product-image";

const progress = {
  optimize: "Optimizando imagen…",
  upload: "Subiendo…",
  background: "Quitando el fondo…",
};

type CompletedMedia = {
  assetId: string;
  publicUrl: string | null;
  status: string;
};

type Props = {
  tenantId: string;
  kind: "image" | "video";
  value: MediaValue;
  onChange: (value: MediaValue) => void;
  disabled?: boolean;
  thumbnailLabel?: string;
  allowBackgroundRemoval?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

async function checksum(file: File) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function MediaUploader({
  tenantId,
  kind,
  value,
  onChange,
  disabled,
  thumbnailLabel,
  allowBackgroundRemoval = false,
  onBusyChange,
}: Props) {
  const preview = value.assetId ? previewUrl(tenantId, value.assetId) : value.publicUrl;
  const inputRef = useRef<HTMLInputElement>(null);
  const [localImage, setLocalImage] = useState<{ assetId: string; file: File } | null>(null);
  const [busy, setBusy] = useState<keyof typeof progress | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [originalImage, setOriginalImage] = useState<MediaValue | null>(null);
  const blocked = disabled || Boolean(busy);
  const types: readonly string[] = kind === "image" ? mediaImageMimeTypes : mediaVideoMimeTypes;
  const label = kind === "image" ? "Imagen" : "Video corto";
  const noun = kind === "image" ? "imagen" : "video";

  async function uploadFile(file: File): Promise<MediaValue> {
    const result = await catalogFetch<{
      assetId: string;
      uploadUrl: string;
      requiredHeaders: Record<string, string>;
    }>(`/api/v1/tenants/${tenantId}/media/uploads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        byteSize: file.size,
        checksumSha256: await checksum(file),
      }),
    });

    const put = await fetch(result.uploadUrl, {
      method: "PUT",
      headers: result.requiredHeaders,
      body: file,
    });
    if (!put.ok)
      throw new Error("No se pudo transferir el archivo al almacenamiento.");

    const completed = await catalogFetch<CompletedMedia>(
      `/api/v1/tenants/${tenantId}/media/${result.assetId}/complete`,
      { method: "POST" },
    );
    return { assetId: completed.assetId, publicUrl: completed.publicUrl };
  }

  async function runMediaAction(action: keyof typeof progress, run: () => Promise<void>) {
    if (blocked) return;
    setDragging(false);
    setBusy(action);
    onBusyChange?.(true);
    setError(null);
    try {
      await run();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo subir el archivo.");
    } finally {
      setBusy(null);
      onBusyChange?.(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files?.length || blocked) return;
    const file = files[0];
    void runMediaAction(kind === "image" ? "optimize" : "upload", async () => {
      if (files.length !== 1) throw new Error("Elegí un solo archivo por vez.");
      if (!types.includes(file.type)) {
        throw new Error(kind === "image" ? "Elegí una imagen JPG, PNG o WebP." : "Elegí un video MP4 o WebM.");
      }
      if (!file.size) throw new Error("El archivo está vacío.");
      if (kind === "video" && file.size > MEDIA_VIDEO_MAX_BYTES) {
        throw new Error("El video no puede superar los 50 MB.");
      }

      const prepared = kind === "image" ? await optimizeProductImage(file) : file;
      setBusy("upload");
      const uploaded = await uploadFile(prepared);
      if (allowBackgroundRemoval && uploaded.assetId) {
        setLocalImage({ assetId: uploaded.assetId, file: prepared });
      }
      setOriginalImage(null);
      onChange(uploaded);
    });
  }

  async function removeBackground() {
    let file: File;
    try {
      let image: Blob;
      if (localImage && localImage.assetId === value.assetId) {
        image = localImage.file;
      } else {
        if (!preview) throw new Error();
        const response = await fetch(preview, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error();
        image = await response.blob();
      }
      const { removeProductBackground } = await import("./product-background");
      file = await removeProductBackground(image);
    } catch {
      throw new Error("No se pudo quitar el fondo. Probá de nuevo o elegí otra imagen.");
    }
    const cropped = await uploadFile(file);
    setOriginalImage(value);
    onChange(cropped);
  }

  if (thumbnailLabel) {
    return (
      <div className="relative w-16 shrink-0" aria-busy={Boolean(busy)}>
        <input
          ref={inputRef}
          type="file"
          accept={types.join(",")}
          aria-label={`Foto de ${thumbnailLabel}`}
          className="hidden"
          disabled={blocked}
          onChange={event => handleFiles(event.target.files)}
        />
        <button
          type="button"
          aria-label={`${value.assetId ? "Cambiar" : "Subir"} foto de ${thumbnailLabel}`}
          disabled={blocked}
          onClick={() => inputRef.current?.click()}
          className="flex size-16 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-white/25 bg-white/5 text-neutral-300 hover:border-white/70"
        >
          {busy ? <RiLoader4Line className="animate-spin" aria-label={progress[busy]} /> :
            preview ? <Image alt="" width={64} height={64} unoptimized className="size-full object-cover" src={preview} /> :
              <RiCameraLine size={22} />}
        </button>
        {value.assetId && (
          <button type="button" aria-label={`Quitar foto de ${thumbnailLabel}`} disabled={blocked}
            className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full border border-white/20 bg-neutral-900 text-white"
            onClick={() => { onChange({ assetId: null, publicUrl: null }); setError(null); }}>
            <RiCloseLine size={17} />
          </button>
        )}
        {error && <p role="alert" className="mt-1 w-40 text-xs text-amber-300">{error}</p>}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={Boolean(busy)}
      className="relative space-y-2"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = blocked ? "none" : "copy";
        setDragging(!blocked);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        handleFiles(event.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="mr-auto text-xs font-medium text-[#c2c2cc]">{label}</span>
        {busy ? <span role="status" className="text-xs text-[#c2c2cc]">{progress[busy]}</span> : null}
        {preview && !busy ? (
          <button
            type="button"
            disabled={blocked}
            onClick={() => inputRef.current?.click()}
            className="text-xs font-medium text-[#f4f3f1] underline underline-offset-4 hover:opacity-80 disabled:opacity-40"
          >
            Cambiar
          </button>
        ) : null}
        {value.assetId && !busy ? (
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              setOriginalImage(null);
              setError(null);
              setLocalImage(null);
              onChange({ assetId: null, publicUrl: null });
            }}
            className="text-xs font-medium text-[#f4f3f1] underline underline-offset-4 transition hover:opacity-80 disabled:opacity-40"
          >
            Quitar
          </button>
        ) : null}
      </div>
      {preview ? (
        kind === "image" ? (
          <div className="relative h-32 w-full">
            <Image
              fill
              unoptimized
              src={preview}
              alt={originalImage ? "Producto sin fondo" : "Vista previa del producto"}
              className={`rounded-2xl border border-white/12 ${allowBackgroundRemoval ? "bg-black/20 object-contain" : "object-cover"}`}
            />
          </div>
        ) : (
          <video
            src={preview}
            controls
            muted
            className="h-32 w-full rounded-2xl border border-white/12 object-cover"
          />
        )
      ) : (
        <button
          type="button"
          disabled={blocked}
          aria-label={`Seleccionar ${noun}`}
          onClick={() => inputRef.current?.click()}
          className="flex h-24 w-full items-center justify-center rounded-2xl border border-dashed border-white/20 bg-[#101013]/90 text-xs font-medium text-[#c2c2cc] transition hover:border-white/40 hover:text-[#f4f3f1] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Arrastrá {kind === "image" ? "una imagen" : "un video"} o hacé clic para elegir
        </button>
      )}
      {dragging && !blocked ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-300 bg-[#101013]/95 text-sm font-medium text-emerald-200">
          Soltá {kind === "image" ? "la imagen" : "el video"} acá
        </div>
      ) : null}
      {allowBackgroundRemoval && kind === "image" && value.assetId && (preview || localImage?.assetId === value.assetId) ? (
        <button
          type="button"
          disabled={blocked}
          onClick={() => {
            if (originalImage) {
              onChange(originalImage);
              setOriginalImage(null);
              setError(null);
            } else {
              void runMediaAction("background", removeBackground);
            }
          }}
          className="button-press-motion rounded-lg bg-white/5 px-3 py-2 text-sm font-semibold text-[#f4f3f1] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-50"
        >
          {originalImage ? "Restaurar original" : "Quitar fondo"}
        </button>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept={types.join(",")}
        className="hidden"
        disabled={blocked}
        onChange={(event) => handleFiles(event.target.files)}
      />
      <p className="text-xs text-[#9b9ba4]">
        {kind === "image"
          ? "JPG, PNG o WebP. Las imágenes grandes se optimizan automáticamente."
          : "MP4 o WebM. Máximo 50 MB."}
      </p>
      {error ? (
        <p role="alert" className="text-xs text-amber-300">{error}</p>
      ) : null}
    </div>
  );
}
