import { describe, expect, it } from "vitest";
import { readMenuFile } from "@/features/catalog/web/read-menu-file";
import { catalogImportSchema } from "@/features/catalog/domain/catalog-import";

describe("menu import", () => {
  it("reads CSV exported with Argentine separators, quoted descriptions and blank lines", async () => {
    const csv = new File([
      "\uFEFF\r\nCategoría;Producto;Precio;Descripción\r\nBebidas;Limonada;3.500,50;\"Limón; menta\"\r\n\r\n",
    ], "menu.csv");

    await expect(readMenuFile(csv)).resolves.toEqual([
      { category: "Bebidas", name: "Limonada", price: "3500.50", description: "Limón; menta" },
    ]);
  });

  it("reports the invalid record before the import is submitted", async () => {
    const csv = new File([
      "Categoría,Producto,Precio\nBebidas,Limonada,3500\nBebidas,Agua,0\n",
    ], "menu.csv");

    await expect(readMenuFile(csv)).rejects.toThrow("Fila 3:");
  });

  it("rejects rows that bypass the file reader with invalid prices or tenant data", () => {
    const row = { category: "Bebidas", name: "Limonada", price: "3500.00" };
    expect(catalogImportSchema.safeParse({ rows: [row] }).success).toBe(true);
    expect(catalogImportSchema.safeParse({ rows: [{ ...row, price: "0.00" }] }).success).toBe(false);
    expect(catalogImportSchema.safeParse({ rows: [{ ...row, tenantId: "another-tenant" }] }).success).toBe(false);
  });
});
