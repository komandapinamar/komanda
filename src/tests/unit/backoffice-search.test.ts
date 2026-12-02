import { describe, expect, it } from "vitest";
import { getAdminNavItems } from "@/features/tenancy/web/admin-nav-items";
import { searchBackoffice } from "@/features/tenancy/web/backoffice-search";

describe("backoffice search", () => {
  const owner = getAdminNavItems("store-1", "owner");

  it("ranks destinations for an intent without requiring the section name", () => {
    expect(searchBackoffice(owner, "¿Cómo imprimo un ticket?")[0]?.href).toBe(
      "/admin/store-1/integrations/printing",
    );
    expect(searchBackoffice(owner, "Quiero invitar empleados")[0]?.href).toBe(
      "/admin/store-1/members",
    );
  });

  it("keeps searches inside the current store and its authorized sections", () => {
    const employee = getAdminNavItems("store-2", "employee");
    expect(searchBackoffice(employee, "impresora")).toEqual([]);
    expect(searchBackoffice(employee, "comandas")[0]?.href).toBe(
      "/admin/store-2/orders",
    );
  });
});
