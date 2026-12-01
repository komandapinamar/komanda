import type { Metadata } from "next";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { AboutView } from "@/features/directory/web/AboutView";
import { platformUrl, publicPageMetadata } from "@/lib/config/public-seo";

export function generateMetadata(): Metadata {
  return publicPageMetadata(
    platformUrl("/about"),
    "Sobre Komanda | Carta QR, caja y cocina",
    "Conocé cómo Komanda conecta la carta por QR, el mostrador y la cocina de tu local para seguir cada pedido hasta la entrega.",
  );
}

export default async function AboutPage() {
  if ((await headers()).has("x-komanda-tenant-slug")) {
    permanentRedirect(platformUrl("/about"));
  }
  return <AboutView />;
}
