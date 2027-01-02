import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { GET as catalog } from "@/app/api/v1/tenants/[tenantId]/catalog/items/route";
import { POST as preview } from "@/app/api/v1/tenants/[tenantId]/kiosk/discount-preview/route";
import { POST as checkout } from "@/app/api/v1/tenants/[tenantId]/orders/from-items/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { isTestEnvironment } from "@/lib/config/environment";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

vi.mock("@/features/identity/web/tenant-authority", () => ({ administrativeTenantContext: vi.fn() }));

const enabled = isTestEnvironment() && process.env.DATABASE_TEST_INTEGRATION === "1";

it.skipIf(!enabled)("quotes and creates a POS order with the active options of the selected product", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenantId = randomUUID();
  const userId = randomUUID();
  const item = randomUUID();
  const group = randomUUID();
  const extra = randomUUID();
  const inactive = randomUUID();
  const context = createVerifiedTenantContext({
    tenantId, tenantPreset: "gastronomy", correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", userId, role: "owner", membershipId: randomUUID() },
  });
  vi.mocked(administrativeTenantContext).mockResolvedValue(context);
  const params = { params: Promise.resolve({ tenantId }) };
  const url = "https://komanda.test/api/v1/tenants/" + tenantId;
  const list = (query: string) => catalog(new Request(url + "/catalog/items" + query), params)
    .then(response => response.json()).then(body => body.data);
  const orderKey = randomUUID();
  function post(path: string, optionIds?: string[], key = orderKey, secondOption?: string) {
    const lines = [{ quantity: 2, optionIds }];
    if (secondOption) lines.push({ quantity: 1, optionIds: [secondOption] });
    // Use the POS wire format. The preview and direct checkout use different identifiers.
    const cart = path === "/orders/from-items"
      ? { items: lines.map(line => ({ kind: "item", resourceId: item, ...line })), customer: { name: "NN" } }
      : { items: lines.map(line => ({ catalogItemId: item, ...line })), tender: "cash" };
    return new Request(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ ...cart, discountCode: "POS10" }),
    });
  }

  await db.connect();
  try {
    await db.query("insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Demo',$2,$2,'active')",
      [tenantId, "pos-" + tenantId]);
    await db.query(`insert into tenant_entitlement_snapshots(tenant_id,plan_id,plan_version,entitlements,source_request_id)
      values ($1,'development',1,'{"catalog_management":true}',$2)`, [tenantId, randomUUID()]);
    await db.query("insert into users(id,email,normalized_email,status) values ($1,$2,$2,'active')",
      [userId, userId + "@example.test"]);
    await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Local','UTC',true)", [tenantId]);
    await db.query("insert into catalog_categories(id,tenant_id,name,normalized_name,status) values ($1,$1,'Menú','menu','active')", [tenantId]);
    await db.query(`insert into catalog_items(id,tenant_id,category_id,name,normalized_name,status,price,currency)
      values ($1,$2,$2,'Hamburguesa','hamburguesa','active',100,'ARS')`, [item, tenantId]);
    await db.query(`insert into addon_groups(id,tenant_id,name,min_selected,max_selected,status) values
      ($1,$2,'Guarnición',1,1,'active'), ($2,$2,'Borrador',0,1,'draft')`, [group, tenantId]);
    await db.query("insert into item_addon_groups(tenant_id,item_id,addon_group_id) values ($1,$2,$3), ($1,$2,$1)",
      [tenantId, item, group]);
    await db.query(`insert into addon_options(id,tenant_id,group_id,name,price_delta,status) values
      ($1,$2,$3,'Papas',25,'active'), ($4,$2,$3,'Arroz',0,'unavailable')`, [extra, tenantId, group, inactive]);
    await db.query(`insert into discounts(tenant_id,code,name,discount_type,discount_value)
      values ($1,'POS10','Diez','percentage',10)`, [tenantId]);

    expect((await list(""))[0]).not.toHaveProperty("addonGroups");
    expect(await list("?include=addonGroups")).toMatchObject([{ id: item, addonGroups: [{
      id: group, name: "Guarnición", minSelected: 1, maxSelected: 1,
      options: [{ id: extra, name: "Papas", priceDelta: "25.00" }],
    }] }]);
    const create = (ids?: string[]) => checkout(post("/orders/from-items", ids), params);
    const quote = (ids?: string[]) => preview(post("/kiosk/discount-preview", ids), params);
    for (const ids of [undefined, [inactive], [randomUUID()]]) {
      expect((await create(ids)).status).toBe(400);
      expect((await quote(ids)).status).toBe(400);
    }
    const totals = { subtotal: "250.00", discountTotal: "25.00", total: "225.00" };
    expect(await (await quote([extra])).json()).toMatchObject({ eligible: true, ...totals });
    const response = await create([extra]);
    expect(response.status).toBe(201);
    const order = await response.json();
    expect(order).toMatchObject({
      ...totals, lines: [{ quantity: 2, unitPrice: "125.00", options: [{ addonOptionId: extra }] }],
    });
    expect((await (await create([extra])).json()).id).toBe(order.id);
    expect((await db.query("select id from orders where tenant_id=$1", [tenantId])).rowCount).toBe(1);

    await db.query("update addon_options set status='active' where tenant_id=$1 and id=$2", [tenantId, inactive]);
    const mixed = { subtotal: "350.00", discountTotal: "35.00", total: "315.00" };
    const key = randomUUID();
    const mixedQuote = await preview(post("/kiosk/discount-preview", [extra], key, inactive), params);
    expect(await mixedQuote.json()).toMatchObject({ eligible: true, ...mixed });
    const mixedOrder = await checkout(post("/orders/from-items", [extra], key, inactive), params);
    expect(await mixedOrder.json()).toMatchObject({
      ...mixed,
      lines: expect.arrayContaining([
        expect.objectContaining({ quantity: 2, unitPrice: "125.00" }),
        expect.objectContaining({ quantity: 1, unitPrice: "100.00" }),
      ]),
    });
    await db.query("update addon_options set status='unavailable' where tenant_id=$1", [tenantId]);
    expect((await list("?include=addonGroups"))[0].addonGroups).toMatchObject([{ id: group, options: [] }]);
  } finally {
    try {
      await db.query("set app.allow_audit_purge = 'on'");
      for (const table of ["audit_events", "outbox_events", "order_events", "cash_register_movements",
        "billing_documents", "print_jobs", "discount_redemptions", "order_line_options", "order_lines",
        "orders", "cart_line_options", "cart_lines", "carts", "discounts", "item_addon_groups", "addon_options",
        "addon_groups", "catalog_items", "catalog_categories", "tenant_counters", "public_search_tenants",
        "tenant_entitlement_snapshots", "tenant_locations"]) {
        await db.query("delete from " + table + " where tenant_id=$1", [tenantId]);
      }
      await db.query("delete from tenants where id=$1", [tenantId]);
      await db.query("delete from users where id=$1", [userId]);
    } finally {
      await db.end();
    }
  }
});
