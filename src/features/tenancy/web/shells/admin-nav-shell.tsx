"use client";

import { useTenantPreset } from "../tenant-preset-context";
import { TenantAdminNav } from "@/app/(admin)/admin/businesses/[tenantSlug]/TenantAdminNav";
import type { Role } from "@/db/schema/platform";
import { getAdminNavItems } from "../admin-nav-items";

export function AdminNavShell({
  tenantSlug,
  role,
  menuUrl,
  account,
}: {
  tenantSlug: string;
  role: Role;
  menuUrl: string;
  account: string;
}) {
  const { preset } = useTenantPreset();
  if (preset !== "gastronomy" && preset !== "express_retail") {
    throw new Error(`[AdminNavShell] Preset no soportado: ${preset}`);
  }
  return (
    <TenantAdminNav
      menuUrl={menuUrl}
      items={getAdminNavItems(tenantSlug, role, preset)}
      account={account}
    />
  );
}
