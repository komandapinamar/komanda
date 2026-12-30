import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { getCart } from "@/features/shop/cart/services/cart.service";

describe("storefront cart tenant isolation", () => {
  it("uses tenant-composite catalog and cart relationships with forced RLS", async () => {
    const migration = await readFile("drizzle/0000_initial_schema.sql", "utf8");
    for (const table of ["carts", "cart_lines", "cart_line_options"]) {
      expect(migration).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(migration).toContain(
      'FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."catalog_items"("tenant_id","id")',
    );
    expect(migration).toContain(
      'FOREIGN KEY ("tenant_id","cart_id") REFERENCES "public"."carts"("tenant_id","id")',
    );
  });

  it("resolves the storefront slug before tenant-scoped cart reads", async () => {
    const service = await readFile("features/cart/application/cart.service.ts", "utf8");
    expect(service).toContain("const tenant = await this.tenants.resolve(slug)");
    expect(service).toContain("withTenantTransaction(publicContext(tenant)");
    expect(service).toMatch(/const repository = new CartRepository\(transaction, tenant.id\);\s+let cart = await repository.find\(cartId\)/);
  });

  it("keeps checkout validation on the explicit tenant slug", async () => {
    const http = vi.fn(async () => Response.json({ id: "same-id", lines: [] }));
    vi.stubGlobal("fetch", http);
    try {
      const signal = new AbortController().signal;
      for (const slug of ["store-a", "store-b"]) {
        await getCart(slug, "same-id", signal);
        expect(http).toHaveBeenLastCalledWith(
          `/api/v1/storefronts/${slug}/carts/same-id`,
          expect.objectContaining({ method: "GET", cache: "no-store", signal }),
        );
      }
      await expect(getCart("", "same-id")).rejects.toThrow(/explicit storefront/);
      await expect(getCart("store-a", "")).rejects.toThrow(/explicit storefront/);
      expect(http).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
