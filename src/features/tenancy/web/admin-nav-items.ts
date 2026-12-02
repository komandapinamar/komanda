import type { LiveMembership } from "@/features/identity/application/session.service";
import type { Role, TenantPreset } from "@/db/schema/platform";
import { canAccess } from "@/lib/authorization/permissions";
import { backofficePath } from "./backoffice-path";

export function getAdminNavItems(
  tenantSlug: string,
  role: Role,
  preset?: TenantPreset,
) {
  const base = backofficePath(tenantSlug);
  const retail = preset === "express_retail";
  return [
    { href: base, label: "Inicio", exact: true },
    ...(canAccess(role, "analytics")
      ? [{ href: `${base}/analytics`, label: "Analítica" }]
      : []),
    ...(canAccess(role, "pedidos")
      ? [
          {
            href: `${base}/orders`,
            label: retail ? "Ventas / Kiosk" : "Pedidos",
          },
        ]
      : []),
    ...(canAccess(role, "catalog")
      ? [
          {
            href: `${base}/catalog`,
            label: retail ? "Catálogo Retail" : "Catálogo",
          },
        ]
      : []),
    ...(canAccess(role, "promociones")
      ? [{ href: `${base}/discounts`, label: "Promociones" }]
      : []),
    ...(canAccess(role, "configuracion")
      ? [
          {
            href: `${base}/settings`,
            label: "Configuración",
            activePaths: [`${base}/settings`, `${base}/integrations`],
          },
        ]
      : []),
    ...(canAccess(role, "members")
      ? [{ href: `${base}/members`, label: "Miembros" }]
      : []),
  ];
}

export function getBusinessEntryHref(store: Pick<LiveMembership, "tenantSlug" | "tenantStatus" | "role">) {
  const base = backofficePath(store.tenantSlug);
  return store.tenantStatus === "onboarding" && canAccess(store.role, "configuracion")
    ? `${base}/settings`
    : base;
}
