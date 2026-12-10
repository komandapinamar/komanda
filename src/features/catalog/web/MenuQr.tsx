"use client";

import { RiQrCodeLine } from "@remixicon/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

async function brandedMenuQr(menuUrl: string, wordmark: HTMLSpanElement) {
  const { default: QRCode } = await import("qrcode");
  const width = 512;
  const headingHeight = 80;
  const inset = 12;
  const qr = await QRCode.toCanvas(menuUrl, {
    width: width - 2 * inset,
    margin: 4,
    color: { dark: "#000000", light: "#ffffff" },
  });
  const card = document.createElement("canvas");
  card.width = width;
  card.height = width + headingHeight;
  const context = card.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.fillStyle = "#000";
  context.fillRect(0, 0, card.width, card.height);
  context.fillStyle = "#fff";
  const style = getComputedStyle(wordmark);
  const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  await document.fonts?.load(font, "Komanda").catch(() => {});
  context.font = font;
  context.letterSpacing = style.letterSpacing;
  context.textAlign = "center";
  context.fillText("Komanda", width / 2, 68);
  context.drawImage(qr, inset, headingHeight + inset);
  // Match the conic edge of the directory's liquid-prism-ring cards.
  if (typeof context.createConicGradient === "function" && typeof context.roundRect === "function") {
    const border = context.createConicGradient((140 - 90) * Math.PI / 180, width / 2, card.height / 2);
    border.addColorStop(0, "rgba(255,255,255,.42)");
    border.addColorStop(55 / 360, "rgba(154,179,213,.6)");
    border.addColorStop(120 / 360, "rgba(217,119,87,.6)");
    border.addColorStop(185 / 360, "rgba(227,184,120,.5)");
    border.addColorStop(250 / 360, "rgba(158,196,181,.55)");
    border.addColorStop(310 / 360, "rgba(181,165,199,.5)");
    border.addColorStop(1, "rgba(255,255,255,.42)");
    context.strokeStyle = border;
    context.lineWidth = 5;
    context.beginPath();
    context.roundRect(4, 4, card.width - 8, card.height - 8, 24);
    context.stroke();
  }
  return card.toDataURL("image/png");
}

export function MenuQr({ menuUrl }: { menuUrl: string }) {
  const wordmark = useRef<HTMLSpanElement>(null);
  const [png, setPng] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    if (!wordmark.current) return;
    brandedMenuQr(menuUrl, wordmark.current).then(
      image => { if (active) setPng(image); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [menuUrl]);

  return (
    <details name="backoffice-rail">
      <summary className="cursor-pointer text-sm font-semibold text-text-primary">
        <RiQrCodeLine size={18} className="shrink-0" aria-hidden /> QR del menú
      </summary>
      <span ref={wordmark} aria-hidden="true" className="komanda-logo sr-only text-[52px]">Komanda</span>
      <div className="mt-2 overflow-hidden rounded-xl bg-black text-center text-white">
        {png && (
          <>
            <Image src={png} alt="Komanda · Código QR del menú" width={512} height={592} unoptimized className="block h-auto w-full" />
            <a href={png} download={`menu-${new URL(menuUrl).hostname}.png`}
              className="block border-t border-white/15 py-2 text-sm font-medium hover:bg-white/10">
              Descargar
            </a>
          </>
        )}
        {!png && !error && <p role="status" className="p-3 text-sm">Generando QR…</p>}
        {error && <p role="alert" className="p-3 text-sm">No se pudo cargar el QR.</p>}
        <a href={menuUrl} target="_blank" rel="noreferrer"
          className="block border-t border-white/15 py-2 text-sm font-medium hover:bg-white/10">
          Abrir menú
        </a>
      </div>
    </details>
  );
}
