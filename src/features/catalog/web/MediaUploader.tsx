"use client";

import { previewUrl } from "@/features/catalog/domain/published-media";
import { useRef, useState } from "react";
import {
  catalogFetch,
  CatalogRequestError,
} from "@/features/catalog/web/catalog-client";
import type { MediaValue } from "./catalog-editor-types";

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
  allowBackgroundRemoval = false,
  onBusyChange,
}: Props) {
  const preview = value.assetId ? previewUrl(tenantId, value.assetId) : value.publicUrl;
  const inputRef = useRef<HTMLInputElement>(null);
  const [localImage, setLocalImage] = useState<{ assetId: string; file: File } | null>(null);
  const [busy, setBusy] = useState<"upload" | "background" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [originalImage, setOriginalImage] = useState<MediaValue | null>(null);
  const accept =
    kind === "image"
      ? "image/jpeg,image/png,image/webp"
      : "video/mp4,video/webm";
  const label = kind === "image" ? "Imagen" : "Video corto";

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

  async function runMediaAction(action: "upload" | "background", run: () => Promise<void>) {
    setBusy(action);
    onBusyChange?.(true);
    setError(null);
    try {
      await run();
    } catch (cause) {
      setError(
        cause instanceof CatalogRequestError || cause instanceof Error
          ? cause.message
          : "No se pudo subir el archivo.",
      );
    } finally {
      setBusy(null);
      onBusyChange?.(false);
      if (inputRef.current) inputRef.current.value = "";
    }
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

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-[#c2c2cc]">{label}</span>
        {value.assetId ? (
          <button
            type="button"
            disabled={disabled || Boolean(busy)}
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
          <img
            src={preview}
            alt={originalImage ? "Producto sin fondo" : "Vista previa del producto"}
            className={`h-32 w-full rounded-2xl border border-white/12 ${allowBackgroundRemoval ? "bg-black/20 object-contain" : "object-cover"}`}
          />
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
          disabled={disabled || Boolean(busy)}
          onClick={() => inputRef.current?.click()}
          className="flex h-24 w-full items-center justify-center rounded-2xl border border-dashed border-white/20 bg-[#101013]/90 text-xs font-medium text-[#c2c2cc] transition hover:border-white/40 hover:text-[#f4f3f1] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy
            ? "Subiendo…"
            : `Seleccionar ${kind === "image" ? "imagen" : "video"}`}
        </button>
      )}
      {allowBackgroundRemoval && kind === "image" && value.assetId && (value.publicUrl || localImage?.assetId === value.assetId) ? (
        <button
          type="button"
          disabled={disabled || Boolean(busy)}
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
      {busy === "background" ? <p role="status" className="text-xs text-[#c2c2cc]">Quitando el fondo…</p> : null}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        disabled={disabled || Boolean(busy)}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void runMediaAction("upload", async () => {
            const uploaded = await uploadFile(file);
            if (allowBackgroundRemoval && uploaded.assetId) {
              setLocalImage({ assetId: uploaded.assetId, file });
            }
            setOriginalImage(null);
            onChange(uploaded);
          });
        }}
      />
      <p className="text-xs text-[#9b9ba4]">
        {kind === "image"
          ? "JPG, PNG o WebP. Máximo 10 MB."
          : "MP4 o WebM. Máximo 50 MB."}
      </p>
      {error ? (
        <p role="alert" className="text-xs text-amber-300">{error}</p>
      ) : null}
    </div>
  );
}
