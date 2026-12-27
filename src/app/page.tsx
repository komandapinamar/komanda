import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getPublicCatalog } from "@/features/shop/menu/services/menu.service";
import { PublicTenantService, PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import { buildStorefrontUrl } from "@/features/tenancy/utils/storefront-url";
import { publicOwnerNotice } from "@/features/tenancy/application/public-owner";
import { publicRootDomain } from "@/lib/config/public-site";
import { PublicDirectoryView } from "@/features/directory/web/PublicDirectoryView";
import { noIndex, platformUrl, publicPageMetadata } from "@/lib/config/public-seo";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  if ((await headers()).has("x-komanda-tenant-slug")) return { robots: noIndex };

  return publicPageMetadata(
    platformUrl("/"),
    "Komanda | Cartas y pedidos online de comercios",
    "Encontrá comercios, consultá sus cartas y pedí online para retirar. Explorá los locales que ya reciben pedidos con Komanda.",
  );
}

export default async function Home() {
  const requestHeaders = await headers();
  const tenantSlug = requestHeaders.get("x-komanda-tenant-slug");

  if (!tenantSlug) {
    const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
    const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
    const service = new PublicTenantService();
    const rawTenants = await service.listActiveDirectory();
    const rootDomain = publicRootDomain();
    const directoryTenants = rawTenants.map((tenant) => {
      const origin = buildStorefrontUrl(tenant.slug, { host, protocol, rootDomain });
      return {
        ...tenant,
        ownerNotice: publicOwnerNotice(tenant),
        storefrontUrl: tenant.categoriesCount > 0 ? new URL("/order", origin).href : origin,
      };
    });
    const website = { "@context": "https://schema.org", "@type": "WebSite", name: "Komanda", url: platformUrl("/") };

    return (
      <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{
          __html: JSON.stringify(website).replace(/</g, "\\u003c"),
        }} />
        <PublicDirectoryView tenants={directoryTenants} rootDomain={rootDomain} />
      </>
    );
  }

  let catalog;
  try {
    catalog = await getPublicCatalog(tenantSlug);
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) {
      notFound();
    }
    throw error;
  }

  if (catalog.categories.length > 0) {
    redirect("/order");
  }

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
