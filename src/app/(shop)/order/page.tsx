import type { Metadata } from "next";
import { cache } from "react";
import { startMenuRender } from "@/lib/observability/menu-render";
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
  searchParams?: Promise<{ view?: string | string[]; entry?: string | string[] }>;
}

export default async function Order({
  searchParams,
}: OrderPageProps = {}) {
  const requestHeaders = await headers();
  const rawTenantSlug = requestHeaders.get("x-komanda-tenant-slug");
  const tenantSlug = rawTenantSlug?.trim();
  if (!tenantSlug) notFound();

  const resolvedSearchParams = (await searchParams) ?? {};
  const listView = resolvedSearchParams.view === "list";

  const catalog = await getOrderCatalog(tenantSlug);
  const recordRender = startMenuRender(catalog.tenant.id);

  if (resolvedSearchParams.entry === "printed" && catalog.categories.length === 0) {
    recordRender("empty", 0);
    return (
      <main className="flex min-h-screen flex-col items-center bg-[var(--color-accent-tertiary)] text-center text-[var(--color-accent-primary)]">
        <section className="flex w-full max-w-6xl flex-grow flex-col items-center justify-center px-6 py-24">
          <p className="mb-5 text-lg font-black uppercase tracking-[0.3em]">
            {catalog.tenant.slug}
          </p>
          <h1 className="mb-8 text-6xl font-black uppercase leading-[0.85] tracking-tighter md:text-8xl">
            {catalog.tenant.name}
          </h1>
          <p className="mb-12 max-w-2xl text-xl font-bold">
            {catalog.orderingAvailable === false ? (
              <span className="inline-block rounded-lg bg-black/10 px-4 py-2 text-sm font-semibold text-black">
                Pedidos online no disponibles temporalmente. Consultá nuestra carta.
              </span>
            ) : (
              "El menú todavía se está preparando."
            )}
          </p>
        </section>
      </main>
    );
  }

  const categories = transformCatalogToCategories(catalog);
  const items = categories.flatMap((category) => category.menu_items ?? []);
  const rawTheme = catalog.menuTheme ?? catalog.tenant?.menuTheme;
  const menuTheme = rawTheme === "reels" ? "reels" : "classic";
  const orderingAvailable =
    catalog.orderingAvailable ?? catalog.tenant?.orderingAvailable ?? true;
  const preset: TenantPreset =
    catalog.preset ?? catalog.tenant?.preset ?? "gastronomy";

  const reels = menuTheme === "reels" && !listView && preset !== "express_retail";
  recordRender(reels ? "reels" : "list", items.length);

  if (reels) {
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
