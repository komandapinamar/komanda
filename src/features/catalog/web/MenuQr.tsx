"use client";

import { RiQrCodeLine } from "@remixicon/react";
import Image from "next/image";
import { useEffect, useState } from "react";

async function brandedMenuQr(menuUrl: string) {
  const { toCanvas } = await import("qrcode");
  const width = 512;
  const headingHeight = 80;
  const qr = await toCanvas(menuUrl, {
    width,
    margin: 4,
    color: { dark: "#ffffff", light: "#000000" },
  });
  const card = document.createElement("canvas");
  card.width = width;
  card.height = width + headingHeight;
  const context = card.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.fillStyle = "#000";
  context.fillRect(0, 0, card.width, card.height);
  context.fillStyle = "#fff";
  context.font = "600 52px sans-serif";
  context.textAlign = "center";
  context.fillText("Komanda", width / 2, 68);
  context.drawImage(qr, 0, headingHeight);
  return card.toDataURL("image/png");
}

export function MenuQr({ menuUrl }: { menuUrl: string }) {
  const [png, setPng] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    brandedMenuQr(menuUrl).then(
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
        {error && <p role="alert" className="p-3 text-sm">No se pudo cargar el QR.</p>}
      </div>
    </details>
  );
}
