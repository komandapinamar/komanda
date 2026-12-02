"use client";

import { RiQrCodeLine } from "@remixicon/react";
import Image from "next/image";
import { useState } from "react";

export function MenuQr({ menuUrl }: { menuUrl: string }) {
  const [png, setPng] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function generate() {
    setLoading(true);
    setError(false);
    try {
      const { default: QRCode } = await import("qrcode");
      setPng(await QRCode.toDataURL(menuUrl, { width: 512 }));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="rounded-lg border border-separator-border px-4 py-2">
      <summary className="cursor-pointer text-sm font-semibold text-text-primary">
        <RiQrCodeLine size={18} className="shrink-0" aria-hidden /> QR del menú
      </summary>
      <div className="mt-4 space-y-3 text-sm">
        <a href={menuUrl} className="block break-all text-text-primary underline" target="_blank" rel="noreferrer">
          {new URL(menuUrl).hostname}
        </a>
        {png ? (
          <>
            <Image src={png} alt="Código QR del menú público" width={192} height={192} unoptimized />
            <a href={png} download={`menu-${new URL(menuUrl).hostname}.png`} className="inline-block text-text-primary underline">
              Descargar QR en PNG
            </a>
          </>
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={generate}
            className="button-press-motion cursor-pointer rounded-lg bg-button-primary px-3 py-2 font-semibold text-text-white disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? "Generando…" : "Generar QR"}
          </button>
        )}
        {error && <p role="alert" className="text-text-primary">No se pudo generar el QR. Volvé a intentarlo.</p>}
      </div>
    </details>
  );
}
