import type { Metadata } from "next";
import { headers } from "next/headers";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { buildStorefrontUrl, storefrontEntryUrl } from "@/features/tenancy/utils/storefront-url";
import { publicOwnerNotice } from "@/features/tenancy/application/public-owner";
import { publicRootDomain } from "@/lib/config/public-site";
import { PublicDirectoryView } from "@/features/directory/web/PublicDirectoryView";
import { platformUrl, publicPageMetadata } from "@/lib/config/public-seo";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return publicPageMetadata(
    platformUrl("/"),
    "Komanda | Cartas y pedidos online de comercios",
    "Encontrá comercios, consultá sus cartas y pedí online para retirar. Explorá los locales que ya reciben pedidos con Komanda.",
  );
}

export default async function Home() {
  const requestHeaders = await headers();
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
      storefrontUrl: storefrontEntryUrl(origin, tenant.categoriesCount > 0),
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
