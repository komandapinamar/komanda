import type { Metadata } from "next";
import { AboutView } from "@/features/directory/web/AboutView";

export const metadata: Metadata = {
  title: "Sobre Komanda · Carta, caja y cocina",
  description:
    "Conocé cómo Komanda conecta la carta por QR, el mostrador y la cocina de tu local para seguir cada pedido hasta la entrega.",
};

export default function AboutPage() {
  return <AboutView />;
}
