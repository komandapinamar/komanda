"use client";

import { useTenantPreset } from "../tenant-preset-context";
import { TenantAdminNav } from "@/app/(admin)/admin/[tenantId]/TenantAdminNav";
import type { Role } from "@/db/schema/platform";
import { getAdminNavItems } from "../admin-nav-items";

export function AdminNavShell({
  tenantId,
  role,
  menuUrl,
  email,
}: {
  tenantId: string;
  role: Role;
  menuUrl: string;
  email: string;
}) {
  const { preset } = useTenantPreset();
  if (preset !== "gastronomy" && preset !== "express_retail") {
    throw new Error(`[AdminNavShell] Preset no soportado: ${preset}`);
  }
  return (
    <TenantAdminNav
      menuUrl={menuUrl}
      items={getAdminNavItems(tenantId, role, preset)}
      email={email}
    />
  );
}
