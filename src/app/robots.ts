import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { platformUrl, storefrontSeoUrl } from "@/lib/config/public-seo";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const slug = (await headers()).get("x-komanda-tenant-slug");
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: slug ? storefrontSeoUrl(slug, "/sitemap.xml") : platformUrl("/sitemap.xml"),
  };
}
