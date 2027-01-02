import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

describe("catalog tenant isolation", () => {
  it("declares tenant-composite relationships, optimistic versions and forced RLS", async () => {
    const migration = await readFile(
      "drizzle/0000_initial_schema.sql",
      "utf8",
    );
    for (const table of [
      "media_assets",
      "catalog_categories",
      "catalog_items",
      "addon_groups",
      "addon_options",
      "item_addon_groups",
      "catalog_combos",
      "combo_items",
    ]) {
      expect(migration).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(migration).toContain(
      'FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."catalog_categories"("tenant_id","id")',
    );
    expect(migration).toContain(
      'FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."catalog_items"("tenant_id","id")',
    );
    expect(migration).toContain('"version" integer DEFAULT 1 NOT NULL');
  });

  databaseTest(
    "rejects known foreign ids, mixed-tenant relationships and stale versions",
    async () => {
      const directUrl = process.env.DATABASE_DIRECT_URL;
      if (!directUrl) throw new Error("DATABASE_DIRECT_URL is required.");
      const owner = new Pool({ connectionString: directUrl, max: 1 });
      const tenantA = randomUUID();
      const tenantB = randomUUID();
      const suffix = randomUUID();
      const { CatalogConflictError, CatalogNotFoundError, CatalogService } =
        await import("@/features/catalog/application/catalog.service");
      const { createVerifiedTenantContext } = await import(
        "@/lib/tenant-context/types"
      );
      try {
        await owner.query(
          `insert into tenants (id, name, slug, normalized_slug)
           values ($1, 'Catalog A', $3, $3), ($2, 'Catalog B', $4, $4)`,
          [tenantA, tenantB, `catalog-a-${suffix}`, `catalog-b-${suffix}`],
        );
        await owner.query(
          `insert into tenant_entitlement_snapshots
             (tenant_id, plan_id, plan_version, entitlements, source_request_id)
           values
             ($1, 'development', 1, '{"catalog_management":true,"online_payments":true,"printing":true}'::jsonb, $3),
             ($2, 'development', 1, '{"catalog_management":true,"online_payments":true,"printing":true}'::jsonb, $4)`,
          [tenantA, tenantB, `catalog-a-${suffix}`, `catalog-b-${suffix}`],
        );
        const contextA = createVerifiedTenantContext({
          tenantId: tenantA,
          correlationId: randomUUID(),
          source: "administrative",
          actor: { kind: "service", serviceId: "catalog-isolation-test" },
        });
        const contextB = createVerifiedTenantContext({
          tenantId: tenantB,
          correlationId: randomUUID(),
          source: "administrative",
          actor: { kind: "service", serviceId: "catalog-isolation-test" },
        });
        const service = new CatalogService();
        const categoryA = await service.createCategory(contextA, {
          name: "A",
          sortOrder: 0,
          status: "active",
        });
        const categoryB = await service.createCategory(contextB, {
          name: "B",
          sortOrder: 0,
          status: "active",
        });

        const addonGroup = await service.createAddonGroup(contextA, {
          name: "Extras",
          status: "active",
          minSelected: 0,
          maxSelected: 1,
          options: [{ name: "Queso", priceDelta: "1.00" }],
        });
        const product = await service.createItem(contextA, {
          categoryId: categoryA.id,
          name: "Producto",
          price: "10.00",
          currency: "ARS",
          addonGroupIds: [addonGroup.id],
        });
        const combo = await service.createCombo(contextA, {
          categoryId: categoryA.id,
          name: "Combo",
          price: "20.00",
          currency: "ARS",
          items: [{ itemId: product.id, quantity: 2 }],
        });

        const menu = await service.loadEditor(contextA, "gastronomy");
        expect(menu.categories.map(({ id }) => id)).toEqual([categoryA.id]);
        expect(menu.items).toMatchObject([{ id: product.id, addonGroupIds: [addonGroup.id] }]);
        expect(menu.addonGroups).toMatchObject([{ id: addonGroup.id, options: [{ name: "Queso" }] }]);
        expect(menu.combos).toMatchObject([{ id: combo.id, items: [{ itemName: product.name, quantity: 2 }] }]);
        const retail = await service.loadEditor(contextA, "express_retail");
        expect(retail.categories).toEqual(menu.categories);
        expect(retail.items).toMatchObject([{ id: product.id, addonGroupIds: [] }]);
        expect(retail.addonGroups).toEqual([]);
        expect(retail.combos).toEqual([]);

        const meat = await service.createItem(contextA, {
          categoryId: categoryA.id, name: "Colita", barcode: "40007", price: "35000.00", currency: "ARS",
        });
        const expressA = createVerifiedTenantContext({ ...contextA, tenantPreset: "express_retail" });
        const expressB = createVerifiedTenantContext({ ...contextB, tenantPreset: "express_retail" });
        const converted = await service.updateItem(expressA, meat.id, {
          version: meat.version, itemType: "weighted", barcode: "22543224507500",
        });
        const published = await service.updateItem(contextA, meat.id, {
          version: converted.version, status: "active",
        });
        const { BarcodeLookupService } = await import("@/features/catalog/application/barcode-lookup.service");
        const { DiscountService, DiscountRuleViolationError } = await import("@/features/discounts/application/discount.service");
        const scanner = new BarcodeLookupService();
        const discounts = new DiscountService();
        await expect(scanner.lookup(expressA, "2299954420004", true)).resolves.toEqual({
          source: "none", suggestion: null,
        });
        await expect(service.createItem(expressA, {
          categoryId: categoryA.id, name: "Unitario", barcode: "2299954420004", price: "1.00", currency: "ARS",
        })).rejects.toThrow("reservado para etiquetas de balanza");
        const gummies = await service.createItem(expressA, {
          categoryId: categoryA.id, name: "Gomitas", itemType: "weighted", barcode: "2299954420004",
          price: "12000.00", currency: "ARS", status: "active",
        });
        const cheese = await service.createItem(expressA, {
          categoryId: categoryA.id, name: "Queso rallado", itemType: "weighted", barcode: "2278596350009",
          price: "50000.00", currency: "ARS", status: "active",
        });
        for (const [label, id, plu, price] of [
          ["2299954420004", gummies.id, "99954", gummies.price],
          ["2278596350009", cheese.id, "78596", cheese.price],
          ["22785963000004", cheese.id, "78596", cheese.price],
        ] as const) {
          expect(await scanner.lookup(expressA, label, true)).toMatchObject({
            source: "tenant", item: { id, itemType: "weighted", barcode: plu, price },
          });
          expect(await scanner.lookup(expressB, label, true)).toEqual({ source: "none", suggestion: null });
        }
        for (const label of ["2299954420005", "22785960000004"]) {
          expect(await scanner.lookup(expressA, label, true)).toEqual({ source: "none", suggestion: null });
        }
        for (const label of ["22543224507500", "225432212345678"]) {
          await expect(discounts.createDiscount(expressA, {
            name: "Descuento de prueba", code: "TEST", epc: label, discountType: "percentage", discountValue: "5.00",
          })).rejects.toBeInstanceOf(DiscountRuleViolationError);
          expect(await scanner.lookup(expressA, label)).toMatchObject({
            source: "tenant",
            item: { id: meat.id, itemType: "weighted", barcode: "54322", price: "35000.00" },
          });
          expect(await scanner.lookup(expressB, label)).toEqual({ source: "none", suggestion: null });
        }
        const edited = await service.updateItem(contextA, meat.id, {
          version: published.version, price: "35500.00", name: "Colita de cuadril",
        });
        expect(edited).toMatchObject({
          id: meat.id, itemType: "weighted", barcode: "54322", status: "active", price: "35500.00",
        });
        await expect(service.updateItem(contextB, meat.id, {
          version: edited.version, price: "100.00",
        })).rejects.toBeInstanceOf(CatalogNotFoundError);
        await expect(service.updateItem(contextA, meat.id, {
          version: published.version, itemType: "unit",
        })).rejects.toBeInstanceOf(CatalogConflictError);

        const { catalogErrorResponse } = await import("@/features/catalog/web/catalog-http");
        const duplicate = await service.updateItem(contextA, product.id, {
          version: product.version, barcode: "54322",
        }).then(() => null, (error) => catalogErrorResponse(error, "duplicate-plu"));
        expect(duplicate?.status).toBe(409);
        expect(await duplicate?.json()).toMatchObject({ detail: "Duplicate barcode." });

        await expect(
          service.updateCategory(contextA, categoryB.id, {
            name: "foreign",
            version: categoryB.version,
          }),
        ).rejects.toBeInstanceOf(CatalogNotFoundError);
        await expect(
          service.createItem(contextA, {
            categoryId: categoryB.id,
            name: "Mixed tenant item",
            price: "10.00",
            currency: "ARS",
            status: "draft",
            sortOrder: 0,
            addonGroupIds: [],
          }),
        ).rejects.toBeInstanceOf(CatalogNotFoundError);

        await service.updateCategory(contextA, categoryA.id, {
          name: "A updated",
          version: categoryA.version,
        });
        await expect(
          service.updateCategory(contextA, categoryA.id, {
            name: "stale overwrite",
            version: categoryA.version,
          }),
        ).rejects.toBeInstanceOf(CatalogConflictError);

        const rows = [
          { category: "A actualizado", name: "Producto", price: "11.00" },
          { category: "A UPDATED", name: "Limonada", price: "12.50" },
          { category: "B", name: "Café", price: "10.00" },
          { category: "Otro", name: "café", price: "15.00" },
        ];
        const imported = await service.importMenu(contextA, { rows });
        expect(imported.skipped).toBe(2);
        expect(imported.categories).toMatchObject([{ name: "B", status: "draft" }]);
        expect(imported.categories[0].id).not.toBe(categoryB.id);
        expect(imported.items).toMatchObject([
          { name: "Limonada", categoryId: categoryA.id, price: "12.50", status: "draft" },
          { name: "Café", categoryId: imported.categories[0].id, status: "draft" },
        ]);
        expect(await service.importMenu(contextA, { rows })).toEqual({
          categories: [], items: [], skipped: 4,
        });
        expect(await service.listItems(contextB)).toEqual([]);
        expect(await service.listItems(contextA, { includeAddonGroups: true })).toContainEqual(
          expect.objectContaining({ id: product.id, addonGroups: [expect.objectContaining({ id: addonGroup.id })] }),
        );
        const productB = await service.createItem(contextB, {
          categoryId: categoryB.id, name: "Producto B", price: "10.00", currency: "ARS",
        });
        expect(await service.listItems(contextB, { includeAddonGroups: true }))
          .toMatchObject([{ id: productB.id, addonGroups: [] }]);

        expect(() => service.importMenu(contextA, {
          rows: [
            { category: "B", name: "Té", price: "10.00" },
            { category: "B", name: "Agua", price: "0.00" },
          ],
        })).toThrow();
        expect((await service.listItems(contextA)).map(({ name }) => name)).not.toContain("Té");
      } finally {
        await owner.end();
      }
    },
    60_000,
  );
});
