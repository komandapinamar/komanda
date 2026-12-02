import { describe, expect, it } from "vitest";
import { getAdminNavItems } from "@/features/tenancy/web/admin-nav-items";
import { searchBackoffice } from "@/features/tenancy/web/backoffice-search";

describe("backoffice search", () => {
  const owner = getAdminNavItems("store-1", "owner");

  it("ranks destinations for an intent without requiring the section name", () => {
    expect(searchBackoffice(owner, "¿Cómo imprimo un ticket?")[0]?.href).toBe(
      "/admin/businesses/store-1/integrations/printing",
    );
    expect(searchBackoffice(owner, "Quiero invitar empleados")[0]?.href).toBe(
      "/admin/businesses/store-1/members",
    );
  });

  it("opens the exact Mercado Pago section and the product catalog", () => {
    for (const query of ["mercadopago", "Mercado Pago"]) {
      expect(searchBackoffice(owner, query)[0]?.href).toBe(
        "/admin/businesses/store-1/settings#mercado-pago",
      );
    }
    expect(searchBackoffice(owner, "productos")[0]?.href).toBe(
      "/admin/businesses/store-1/catalog",
    );
  });

  it("keeps searches inside the current store and its authorized sections", () => {
    const employee = getAdminNavItems("store-2", "employee");
    expect(searchBackoffice(employee, "impresora")).toEqual([]);
    expect(searchBackoffice(employee, "comandas")[0]?.href).toBe(
      "/admin/businesses/store-2/orders",
    );
  });

  it("suggests destinations from partial words and shows what can be searched", () => {
    expect(searchBackoffice(owner, "pr")).toEqual(expect.arrayContaining([
      expect.objectContaining({ href: "/admin/businesses/store-1/catalog" }),
    ]));
    expect(searchBackoffice(owner, "mercado p")[0]?.href).toBe(
      "/admin/businesses/store-1/settings#mercado-pago",
    );
    expect(searchBackoffice(owner, "")).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Catálogo", hint: "Nombre o código de barras de un producto" }),
    ]));
    expect(searchBackoffice(getAdminNavItems("store-2", "employee"), "impr")).toEqual([]);
  });
});
