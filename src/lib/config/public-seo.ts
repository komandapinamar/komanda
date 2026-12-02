import type { Metadata } from "next";
import { buildStorefrontUrl } from "@/features/tenancy/utils/storefront-url";
import { publicBaseUrl } from "./public-site";

export const platformSitemapPaths = ["/", "/about", "/para-comercios", "/privacidad"] as const;
export const noIndex: Metadata["robots"] = { index: false };

export function platformUrl(path: string): string {
  return new URL(path, publicBaseUrl()).href;
}

export function storefrontSeoUrl(slug: string, path: string): string {
  const base = new URL(publicBaseUrl());
  const origin = buildStorefrontUrl(slug, {
    host: base.host,
    protocol: base.protocol,
    rootDomain: base.hostname,
  });
  return new URL(path, origin).href;
}

export function hasPublicMenuProducts(
  categories: ReadonlyArray<{ items: ReadonlyArray<unknown>; combos: ReadonlyArray<unknown> }>,
): boolean {
  return categories.some(({ items, combos }) => items.length > 0 || combos.length > 0);
}

export function publicPageMetadata(url: string, title: string, description: string): Metadata {
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: "Komanda", locale: "es_AR", url, title, description },
  };
}
