import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { getPublicCatalog } from "@/features/shop/menu/services/menu.service";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import { hasPublicMenuProducts, platformSitemapPaths, platformUrl, storefrontSeoUrl } from "@/lib/config/public-seo";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const slug = (await headers()).get("x-komanda-tenant-slug");
  if (!slug) return platformSitemapPaths.map((path) => ({ url: platformUrl(path) }));

  try {
    const catalog = await getPublicCatalog(slug);
    return hasPublicMenuProducts(catalog.categories)
      ? [{ url: storefrontSeoUrl(catalog.tenant.slug, "/order") }]
      : [];
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) return [];
    throw error;
  }
}
