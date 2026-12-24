import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  getPublicCatalog,
  transformCatalogToCategories,
} from "@/features/shop/menu/services/menu.service";
import ClassicMenuView from "@/features/shop/menu/classic/components/ClassicMenuView";
import ReelsMenuView from "@/features/shop/menu/reels/components/ReelsMenuView";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import type { TenantPreset } from "@/db/schema/platform";
import { hasPublicMenuProducts, noIndex, publicPageMetadata, storefrontSeoUrl } from "@/lib/config/public-seo";

export const dynamic = "force-dynamic";

const getOrderCatalog = cache(async (slug: string) => {
  try {
    return await getPublicCatalog(slug);
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) notFound();
    throw error;
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const slug = (await headers()).get("x-komanda-tenant-slug")?.trim();
  if (!slug) notFound();

  const { tenant, categories, orderingAvailable } = await getOrderCatalog(slug);
  const isRetail = tenant.preset === "express_retail";
  const title = isRetail
    ? `Catálogo y precios de ${tenant.name} | Komanda`
    : `Menú de ${tenant.name} | Komanda`;
  const description = isRetail
    ? `Consultá los productos y precios de ${tenant.name} antes de comprar en el local.`
    : orderingAvailable === false
      ? `Consultá la carta, los platos y los precios de ${tenant.name} en Komanda.`
      : `Consultá la carta y los precios de ${tenant.name}. Elegí tus platos y hacé tu pedido online con Komanda.`;

  return {
    ...publicPageMetadata(storefrontSeoUrl(tenant.slug, "/order"), title, description),
    ...(!hasPublicMenuProducts(categories) && { robots: noIndex }),
  };
}

interface OrderPageProps {
  searchParams?: Promise<{ view?: string | string[] }>;
}

export default async function Order({
  searchParams,
}: OrderPageProps = {}) {
  const rawTenantSlug = (await headers()).get("x-komanda-tenant-slug");
  const tenantSlug = rawTenantSlug?.trim();
  if (!tenantSlug) notFound();

  const resolvedSearchParams = (await searchParams) ?? {};
  const listView = resolvedSearchParams.view === "list";

  const catalog = await getOrderCatalog(tenantSlug);

  const categories = transformCatalogToCategories(catalog);
  const items = categories.flatMap((category) => category.menu_items ?? []);
  const rawTheme = catalog.menuTheme ?? catalog.tenant?.menuTheme;
  const menuTheme = rawTheme === "reels" ? "reels" : "classic";
  const orderingAvailable =
    catalog.orderingAvailable ?? catalog.tenant?.orderingAvailable ?? true;
  const preset: TenantPreset =
    catalog.preset ?? catalog.tenant?.preset ?? "gastronomy";

  if (menuTheme === "reels" && !listView && preset !== "express_retail") {
    return (
      <ReelsMenuView
        categories={categories}
        items={items}
        tenantSlug={tenantSlug}
        tenantName={catalog.tenant.name}
        ownerNotice={catalog.tenant.ownerNotice}
        orderingAvailable={orderingAvailable}
      />
    );
  }

  return (
    <ClassicMenuView
      categories={categories}
      items={items}
      tenantSlug={tenantSlug}
      tenantName={catalog.tenant.name}
      ownerNotice={catalog.tenant.ownerNotice}
      orderingAvailable={orderingAvailable}
      preset={preset}
      showReelsLink={menuTheme === "reels" && preset !== "express_retail"}
    />
  );
}
