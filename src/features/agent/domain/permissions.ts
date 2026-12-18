import type { Role } from "@/db/schema/platform";
import { canAccess } from "@/lib/authorization/permissions";

export const scopeLabels = {
  "analytics:read": "Consultar ventas y productos más vendidos",
  "orders:read": "Consultar pedidos sin PIN ni datos personales",
  "catalog:draft": "Proponer productos para que los revises en Komanda",
};
export type Scope = keyof typeof scopeLabels;
export const scopes = Object.keys(scopeLabels) as Scope[];

export function allowedScopes(role: Role, requested: string[]) {
  const sections = {
    "analytics:read": "analytics",
    "orders:read": "pedidos",
    "catalog:draft": "catalog",
  } as const;
  return scopes.filter((scope) => requested.includes(scope) && canAccess(role, sections[scope]));
}
