"use client";

import { useHydrated } from "@/components/useHydrated";
import { buildPublicDirectoryUrl } from "@/features/tenancy/utils/storefront-url";

export function usePublicDirectoryUrl(tenantSlug?: string) {
  return useHydrated() ? buildPublicDirectoryUrl({ tenantSlug }) : "/";
}
