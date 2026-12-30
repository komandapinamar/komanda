import { beforeEach, describe, expect, it, vi } from "vitest";
import { headers } from "next/headers";
import { getPublicCatalog } from "@/features/shop/menu/services/menu.service";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { storefrontEntryUrl } from "@/features/tenancy/utils/storefront-url";
import { storefrontSeoUrl } from "@/lib/config/public-seo";
import { generateMetadata as menuMetadata } from "@/app/(shop)/order/page";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/features/shop/menu/services/menu.service", () => ({ getPublicCatalog: vi.fn() }));
vi.mock("@/features/tenancy/application/public-tenant.service", () => ({
  PublicTenantNotFoundError: class extends Error {},
}));
vi.mock("@/features/shop/menu/classic/components/ClassicMenuView", () => ({}));
vi.mock("@/features/shop/menu/reels/components/ReelsMenuView", () => ({}));

type Catalog = Awaited<ReturnType<typeof getPublicCatalog>>;
type CatalogItem = Catalog["categories"][number]["items"][number];

const catalog: Catalog = {
  tenant: {
    name: "Refill",
    slug: "refill",
    preset: "gastronomy",
    currency: "ARS",
    orderingAvailable: true,
    menuTheme: "classic",
  },
  categories: [{ id: "coffee", name: "Cafetería", items: [{ name: "Café" } as CatalogItem], combos: [] }],
  orderingAvailable: true,
  menuTheme: "classic",
  preset: "gastronomy",
  revision: 1,
};

function useHost(slug?: string) {
  vi.mocked(headers).mockResolvedValue(new Headers(slug ? { "x-komanda-tenant-slug": slug } : undefined));
}

describe("public search metadata", () => {
  beforeEach(() => {
    vi.stubEnv("KOMANDA_PUBLIC_SITE_URL", "https://kda.ar");
    vi.mocked(getPublicCatalog).mockReset();
    useHost();
    return () => vi.unstubAllEnvs();
  });

  it("sends new Business QR codes and directory links to the published menu", () => {
    const root = storefrontSeoUrl("refill", "/");
    expect(storefrontEntryUrl(root, true)).toBe("https://refill.kda.ar/order");
    expect(storefrontEntryUrl(root, false)).toBe("https://refill.kda.ar/");
  });

  it("advertises only canonical platform pages on the platform host", async () => {
    expect((await robots()).sitemap).toBe("https://kda.ar/sitemap.xml");
    expect(await sitemap()).toEqual([
      { url: "https://kda.ar/" },
      { url: "https://kda.ar/about" },
      { url: "https://kda.ar/para-comercios" },
      { url: "https://kda.ar/privacidad" },
    ]);
    expect(getPublicCatalog).not.toHaveBeenCalled();
  });

  it("advertises a storefront menu only on that storefront's host", async () => {
    useHost("refill");
    vi.mocked(getPublicCatalog).mockResolvedValue(catalog);

    expect((await robots()).sitemap).toBe("https://refill.kda.ar/sitemap.xml");
    expect(await sitemap()).toEqual([{ url: "https://refill.kda.ar/order" }]);
    expect(await menuMetadata()).toMatchObject({
      title: "Menú de Refill | Komanda",
      alternates: { canonical: "https://refill.kda.ar/order" },
    });
  });

  it("opens the menu from the tenant root even when online ordering is paused", async () => {
    useHost("refill");
    vi.mocked(getPublicCatalog).mockResolvedValue({ ...catalog, orderingAvailable: false });

    const request = new NextRequest("https://refill.kda.ar/?view=list", {
      headers: { host: "refill.kda.ar" },
    });
    const response = proxy(request);
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://refill.kda.ar/order?view=list&entry=printed");
    expect(response.headers.has("location")).toBe(false);
    expect(response.headers.has("cache-control")).toBe(false);
    expect(getPublicCatalog).not.toHaveBeenCalled();
    expect((await menuMetadata()).description).toContain("Consultá la carta");
  });

  it("keeps unknown and empty storefronts out of the sitemap", async () => {
    useHost("unknown");
    vi.mocked(getPublicCatalog).mockRejectedValueOnce(new PublicTenantNotFoundError());
    expect(await sitemap()).toEqual([]);

    useHost("refill");
    vi.mocked(getPublicCatalog).mockResolvedValue({ ...catalog, categories: [] });
    expect(await sitemap()).toEqual([]);
    expect(await menuMetadata()).toMatchObject({ robots: { index: false } });
  });

  it("describes express retail catalogs without promising ordering online", async () => {
    useHost("refill");
    vi.mocked(getPublicCatalog).mockResolvedValue({
      ...catalog,
      tenant: { ...catalog.tenant, preset: "express_retail" },
    });
    expect(await menuMetadata()).toMatchObject({
      title: "Catálogo y precios de Refill | Komanda",
      description: "Consultá los productos y precios de Refill antes de comprar en el local.",
    });
  });
});
