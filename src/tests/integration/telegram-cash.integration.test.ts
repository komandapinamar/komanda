import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { AnalyticsRepository } from "@/features/analytics/infrastructure/analytics.repository";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import { CollectCashService } from "@/features/orders/application/collect-cash.service";
import { CreateOrderService } from "@/features/orders/application/create-order.service";
import {
  changeTelegramLink,
  consumeTelegramLink,
  queueTelegramTest,
  TelegramTestRateLimitError,
  TelegramUnavailableError,
} from "@/features/tenancy/application/telegram-cash-alerts.service";
import {
  TenantSettingsService, TenantSettingsConflictError, TenantSettingsNotFoundError,
} from "@/features/tenancy/application/tenant-settings.service";
import { isTestEnvironment } from "@/lib/config/environment";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { dispatchTelegramCashAlerts } from "@/workers/outbox/telegram-cash.consumer";

const enabled = isTestEnvironment() && process.env.DATABASE_TEST_INTEGRATION === "1" && !!process.env.DATABASE_DIRECT_URL;

describe.skipIf(!enabled)("Express Telegram alerts with PostgreSQL RLS", () => {
  const owner = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL, max: 1 });
  const userId = randomUUID();
  const tenantId = randomUUID();
  const otherId = randomUUID();
  const locationId = randomUUID();
  const item = randomUUID();
  const category = randomUUID();
  const context = createVerifiedTenantContext({
    tenantId, tenantPreset: "express_retail", correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", userId, membershipId: randomUUID(), role: "admin" },
  });
  const settings = new TenantSettingsService();
  const orders = new CreateOrderService();
  const fetchTelegram = vi.fn();
  const chatId = 4294967297;
  const create = (
    key = randomUUID(), paymentStatus: "pending" | "paid" | "verification_required" = "pending",
  ) => orders.createDirectFromItems(context, {
    items: [{ catalogItemId: item, quantity: 2 }], tender: "cash", paymentStatus,
    customer: { name: "Private customer" }, notes: "Private notes",
  }, key);
  const collect = (orderId: string) => new CollectCashService().collect({
    context, orderId, idempotencyKey: randomUUID(), body: { authMethod: "account_auth" },
  });
  const summary = () => withTenantTransaction(context, tx =>
    new AnalyticsRepository(tx, tenantId).getFinancialSummary({
      from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000),
    }),
  );
  const start = async (code: string, id = chatId) => (await consumeTelegramLink({
    message: { chat: { type: "private", id }, from: { id, is_bot: false }, text: `/start ${code}` },
  }))?.chatId ?? null;
  const link = async () => {
    const result = await changeTelegramLink(context, (await settings.get(context)).version, "link");
    if (!result.url) throw new Error("Missing Telegram URL");
    const code = new URL(result.url).searchParams.get("start")!;
    expect(code).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    return code;
  };
  const unlink = async () => changeTelegramLink(context, (await settings.get(context)).version, "unlink");
  const eventFor = async (id: string) => (await owner.query(
    `select payload, attempts, published_at, leased_until, last_error, dead_letter_at, available_at > now() as delayed
     from outbox_events where tenant_id = $1 and aggregate_id = $2 and event_type = 'order.telegram_owner_cash_created'`,
    [tenantId, id],
  )).rows;

  beforeEach(async () => {
    await owner.query("insert into users (id, email, normalized_email, status) values ($1, $2, $2, 'active')",
      [userId, `${userId}@example.test`]);
    for (const id of [tenantId, otherId]) {
      await owner.query(
        "insert into tenants (id, slug, normalized_slug, name, status, preset) values ($1, $2, $2, 'Almacén', 'active', 'express_retail')",
        [id, `test-${id}`]);
      await owner.query("insert into tenant_settings (tenant_id) values ($1)", [id]);
    }
    await owner.query("insert into tenant_locations (id, tenant_id, name, timezone, is_primary) values ($1, $2, 'Caja', 'UTC', true)", [locationId, tenantId]);
    await owner.query("insert into catalog_categories (id, tenant_id, name, normalized_name, status) values ($1, $2, 'Té', 'te', 'active')", [category, tenantId]);
    await owner.query(`insert into catalog_items (id, tenant_id, category_id, name, normalized_name, status, price, currency)
      values ($1, $2, $3, 'Yerba', 'yerba', 'active', 625, 'ARS')`, [item, tenantId, category]);
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_TOKEN", "stub-token");
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_USERNAME", "tienda_bot");
    vi.stubEnv("KOMANDA_TELEGRAM_WEBHOOK_SECRET", "z".repeat(40));
    vi.stubGlobal("fetch", fetchTelegram);
    fetchTelegram.mockReset().mockImplementation(async () => Response.json({ ok: true, result: { message_id: 5 } }));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    const client = await owner.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.allow_audit_purge', 'on', true)");
      for (const table of [
        "audit_events", "outbox_events", "idempotency_records", "cash_register_movements", "order_events",
        "billing_documents", "print_jobs", "order_lines", "orders", "cart_lines", "carts", "catalog_items", "catalog_categories",
        "tenant_counters", "tenant_locations", "tenant_settings",
      ]) {
        await client.query(`delete from ${table} where tenant_id in ($1, $2)`, [tenantId, otherId]);
      }
      await client.query("delete from tenants where id in ($1, $2)", [tenantId, otherId]);
      await client.query("delete from users where id = $1", [userId]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  });

  afterAll(() => owner.end());

  it("rejects cross-tenant, superseded, revoked, expired and reused links", async () => {
    const initial = await settings.get(context);
    expect(initial.ownerCashAlertTelegram).toEqual({ available: true, connected: false, pendingUntil: null });
    expect(() => settings.update(context, initial.version, { ownerCashAlertTelegramChatId: "42" })).toThrow();
    const first = await link();
    expect((await settings.get(context)).ownerCashAlertTelegram.pendingUntil).toBeTruthy();
    await expect(changeTelegramLink(context, initial.version, "link")).rejects.toThrow(TenantSettingsConflictError);
    const current = await link();
    expect(await start(first)).toBeNull();
    expect(await start(otherId.replaceAll("-", "") + current.slice(32))).toBeNull();
    await unlink();
    expect(await start(current)).toBeNull();
    const expired = await link();
    await owner.query("update tenant_settings set telegram_link_expires_at = now() where tenant_id = $1", [tenantId]);
    expect(await start(expired)).toBeNull();
    const valid = await link();
    expect(await Promise.all([start(valid), start(valid)])).toEqual(expect.arrayContaining([chatId, null]));
    expect(await start(valid, chatId + 1)).toBeNull();
    const updated = await settings.get(context);
    expect(updated.ownerCashAlertTelegram.connected).toBe(true);
    expect(updated.ownerCashAlertTelegram.pendingUntil).toBeNull();
    await expect(link()).rejects.toThrow(TenantSettingsConflictError);
    expect(JSON.stringify(updated)).not.toContain("telegramLinkDigest");
    expect(JSON.stringify(updated)).not.toContain(String(chatId));
    expect(JSON.stringify(updated)).not.toContain(valid);
    await unlink();
    vi.stubEnv("KOMANDA_TELEGRAM_WEBHOOK_SECRET", "");
    await expect(link()).rejects.toThrow(TelegramUnavailableError);
    await owner.query("update tenants set preset = 'gastronomy' where id = $1", [otherId]);
    await expect(changeTelegramLink(createVerifiedTenantContext({ ...context, tenantId: otherId }), 1, "link"))
      .rejects.toThrow(TenantSettingsNotFoundError);
  });

  it("sends one test to the linked business without creating a sale or exposing the chat", async () => {
    const initial = await settings.get(context);
    await expect(queueTelegramTest(context, initial.version)).rejects.toThrow(TenantSettingsConflictError);
    await start(await link());
    const { version } = await settings.get(context);
    await expect(queueTelegramTest(context, initial.version)).rejects.toThrow(TenantSettingsConflictError);
    const results = await Promise.allSettled([queueTelegramTest(context, version), queueTelegramTest(context, version)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results).toContainEqual({ status: "rejected", reason: expect.any(TelegramTestRateLimitError) });
    expect((await settings.get(context)).version).toBe(version);
    expect(fetchTelegram).not.toHaveBeenCalled();
    const tests = await owner.query("select payload from outbox_events where tenant_id = $1", [tenantId]);
    expect(tests.rows).toEqual([{ payload: {} }]);
    await dispatchTelegramCashAlerts(10);
    expect(fetchTelegram).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchTelegram.mock.calls[0][1].body);
    expect(body).toMatchObject({ chat_id: String(chatId), text: expect.stringContaining("Aviso de prueba de Almacén") });
    expect(body).not.toHaveProperty("reply_markup");
    expect((await owner.query("select id from orders where tenant_id = $1", [tenantId])).rowCount).toBe(0);
    expect(await summary()).toMatchObject({ cashLedger: { movementsCount: 0 } });
  });

  it("discards tests after a change of recipient, expiry or suspension", async () => {
    await start(await link());
    await queueTelegramTest(context, (await settings.get(context)).version);
    await unlink();
    await start(await link(), chatId + 1);
    await dispatchTelegramCashAlerts(10);
    await queueTelegramTest(context, (await settings.get(context)).version);
    await owner.query("update tenant_settings set owner_cash_alert_telegram_linked_at = now() - interval '1 hour' where tenant_id = $1", [tenantId]);
    await owner.query("update outbox_events set created_at = now() - interval '6 minutes' where tenant_id = $1", [tenantId]);
    await dispatchTelegramCashAlerts(10);
    await queueTelegramTest(context, (await settings.get(context)).version);
    await owner.query("update tenants set status = 'suspended', suspended_at = now() where id = $1", [tenantId]);
    await expect(queueTelegramTest(context, (await settings.get(context)).version)).rejects.toThrow(TenantSettingsNotFoundError);
    await dispatchTelegramCashAlerts(10);
    expect(fetchTelegram).not.toHaveBeenCalled();
  });

  it("notifies once for paid cash orders even when ready, without a second deposit", async () => {
    await start(await link());
    const key = randomUUID();
    const order = await create(key, "paid");
    expect((await create(key, "paid")).id).toBe(order.id);
    expect(await eventFor(order.id)).toHaveLength(1);
    const revenue = {
      paidOrdersCount: 1, totalRevenue: "1250.00", cashLedger: { depositsAmount: "1250.00", movementsCount: 1 },
    };
    expect(await summary()).toMatchObject(revenue);
    await owner.query("update orders set fulfillment_status = 'ready' where tenant_id = $1 and id = $2", [tenantId, order.id]);
    await dispatchTelegramCashAlerts(10);
    await dispatchTelegramCashAlerts(10);
    expect(fetchTelegram).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchTelegram.mock.calls[0][1].body);
    expect(body.chat_id).toBe(String(chatId));
    expect(body.text).toContain("Nuevo pedido en efectivo");
    expect(body.text).toContain("Total: 1250.00 ARS");
    expect(body.text).not.toMatch(/pendiente|a cobrar|confirmá/i);
    expect(await summary()).toMatchObject(revenue);
  });

  it("also alerts when a direct cash order is created from an existing cart", async () => {
    await start(await link());
    const cart = await withTenantTransaction(context, tx => new CartRepository(tx, tenantId).create({
      locationId, currency: "ARS", subtotal: "625.00", total: "625.00", expiresAt: new Date(Date.now() + 60_000),
      lines: [{
        kind: "item", resourceId: item, quantity: 1, name: "Yerba", unitPrice: "625.00",
        lineTotal: "625.00", imageUrl: null, options: [],
      }],
    }));
    if (!cart) throw new Error("Failed to create the test cart");
    const order = await orders.createDirect(context, { cartId: cart.id, customer: { name: "NN" } }, randomUUID());
    expect(await eventFor(order.id)).toHaveLength(1);
    await dispatchTelegramCashAlerts(10);
    expect(fetchTelegram).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchTelegram.mock.calls[0][1].body).text).toContain("1 × Yerba");
  });

  it("excludes orders under verification and businesses outside Express", async () => {
    await start(await link());
    expect(await eventFor((await create(randomUUID(), "verification_required")).id)).toHaveLength(0);
    await owner.query("update tenants set preset = 'gastronomy' where id = $1", [tenantId]);
    expect(await eventFor((await create(randomUUID(), "paid")).id)).toHaveLength(0);
  });

  it("queues a pending order once and records revenue only after cash collection", async () => {
    expect(await start(await link())).toBe(chatId);
    const key = randomUUID();
    const order = await create(key);
    expect((await create(key)).id).toBe(order.id);
    expect(await eventFor(order.id)).toEqual([expect.objectContaining({ payload: { orderId: order.id }, attempts: 0 })]);
    expect(fetchTelegram).not.toHaveBeenCalled();
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_TOKEN", "");
    await dispatchTelegramCashAlerts(10);
    expect((await eventFor(order.id))[0].attempts).toBe(0);
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_TOKEN", "stub-token");
    await Promise.all([dispatchTelegramCashAlerts(10), dispatchTelegramCashAlerts(10)]);
    expect(fetchTelegram).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchTelegram.mock.calls[0][1].body);
    expect(body.chat_id).toBe(String(chatId));
    expect(body.text).toContain("2 × Yerba");
    expect(body.text).toContain("1250.00 ARS");
    expect(body.text).not.toContain("Private");
    expect(await summary()).toMatchObject({ paidOrdersCount: 0, cashLedger: { movementsCount: 0 } });
    await collect(order.id);
    expect(await summary()).toMatchObject({
      paidOrdersCount: 1, totalRevenue: "1250.00", cashLedger: { depositsAmount: "1250.00", movementsCount: 1 },
    });
    await unlink();
  });

  it("skips refunded, cancelled, expired, unlinked and previous-chat orders", async () => {
    expect(await start(await link())).toBe(chatId);
    const refunded = await create(randomUUID(), "paid");
    await owner.query("update orders set payment_status = 'refunded' where tenant_id = $1 and id = $2", [tenantId, refunded.id]);
    const cancelled = await create();
    const expired = await create();
    await owner.query("update orders set fulfillment_status = 'cancelled' where tenant_id = $1 and id = $2", [tenantId, cancelled.id]);
    await owner.query("update orders set payment_expires_at = now() where tenant_id = $1 and id = $2", [tenantId, expired.id]);
    await dispatchTelegramCashAlerts(10);
    for (const order of [refunded, cancelled, expired]) expect((await eventFor(order.id))[0].published_at).toBeTruthy();
    const previous = await create();
    await unlink();
    expect(await eventFor((await create()).id)).toHaveLength(0);
    expect(await start(await link(), chatId + 1)).toBe(chatId + 1);
    await dispatchTelegramCashAlerts(10);
    expect((await eventFor(previous.id))[0].published_at).toBeTruthy();
    expect(fetchTelegram).not.toHaveBeenCalled();
    await unlink();
  });

  it("retries the same alert when a pending order is paid during Telegram's rate limit", async () => {
    expect(await start(await link())).toBe(chatId);
    const order = await create();
    fetchTelegram.mockResolvedValueOnce(Response.json({
      ok: false, parameters: { retry_after: 60 },
    }, { status: 429 }));
    await dispatchTelegramCashAlerts(1);
    const delayed = await owner.query(
      `select available_at > now() + interval '55 seconds' as delayed
       from outbox_events where tenant_id = $1 and aggregate_id = $2 and event_type = 'order.telegram_owner_cash_created'`,
      [tenantId, order.id],
    );
    expect(delayed.rows[0].delayed).toBe(true);
    await collect(order.id);
    await owner.query("update outbox_events set available_at = now() where tenant_id = $1 and aggregate_id = $2", [tenantId, order.id]);
    await dispatchTelegramCashAlerts(1);
    expect(await eventFor(order.id)).toEqual([expect.objectContaining({ published_at: expect.any(Date) })]);
    expect(fetchTelegram).toHaveBeenCalledTimes(2);
    expect(fetchTelegram.mock.calls[1][1].body).toBe(fetchTelegram.mock.calls[0][1].body);
  });

  it("releases failed leases, backs off and dead-letters on the fifth failed delivery", async () => {
    expect(await start(await link())).toBe(chatId);
    const order = await create();
    fetchTelegram.mockRejectedValue(new Error("private provider response"));
    for (let attempt = 1; attempt <= 5; attempt++) {
      await dispatchTelegramCashAlerts(1);
      const [event] = await eventFor(order.id);
      expect(event).toMatchObject({ attempts: attempt, last_error: "Telegram request failed.", leased_until: null, published_at: null });
      if (attempt < 5) {
        expect(event.delayed).toBe(true);
        expect(event.dead_letter_at).toBeNull();
        await owner.query("update outbox_events set available_at = now() where tenant_id = $1 and aggregate_id = $2", [tenantId, order.id]);
      } else {
        expect(event.dead_letter_at).toBeTruthy();
      }
    }
    await dispatchTelegramCashAlerts(1);
    expect(fetchTelegram).toHaveBeenCalledTimes(5);
    await unlink();
  });
});
