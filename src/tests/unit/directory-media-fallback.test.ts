import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { LocationMapPreview } from "@/features/location/web/LocationMapPreview";
import { PublicDirectoryView } from "@/features/directory/web/PublicDirectoryView";

describe("public directory media fallbacks", () => {
  it("renders a single same-origin map preview, a marker and attribution without waiting for client JavaScript", () => {
    const html = renderToStaticMarkup(
      createElement(LocationMapPreview, { lat: -37.1075, lng: -56.8614, name: "Pinamar" }),
    );
    expect(html).toContain("Mapa de ubicación de Pinamar");
    expect(html).toContain("/api/map-preview?lat=-37.107500&amp;lng=-56.861400");
    expect(html).not.toContain("tile.openstreetmap.fr");
    expect(html).toContain("Ubicación de Pinamar: -37.107500, -56.861400");
    expect(html).toContain("OpenStreetMap contributors");
    expect(html).not.toContain("Cargando mapa...");
  });

  it("preserves the live dot-matrix background without a hidden video decoder", () => {
    const html = renderToStaticMarkup(createElement(PublicDirectoryView, { tenants: [] }));
    expect(html).toContain("overflow-x-clip");
    expect(html).toContain('id="comercios"');
    expect(html).toContain('aria-label="Principal"');
    expect(html).toContain("Pedí, pagá y disfrutá sin filas.");
    expect(html).toContain("Buscá productos, negocios o ubicaciones...");
    expect(html).toContain("<canvas");
    expect(html).not.toContain("directory-restaurant");
    expect(html).not.toContain("<video");
  });
});
