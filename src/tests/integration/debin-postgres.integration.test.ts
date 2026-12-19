import { randomInt, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import { KioskPaymentService } from "@/features/payments/application/kiosk-payment.service";
import { PaymentSessionService } from "@/features/payments/application/payment-session.service";
import { debinAvailable, debinSettings, handleDebin, scanDebins } from "@/features/payments/application/debin.service";
import { DebinConflict, DebinInvalidAccount } from "@/features/payments/domain/debin";

it.runIf(process.env.DEBIN_TEST_OWNER_URL)(
  "handles exact DEBIN totals, cancellation and concurrent approvals under RLS",
  async () => {
    const pool = new Pool({ connectionString: process.env.DEBIN_TEST_OWNER_URL });
    const tenantId = randomUUID(),
      userId = randomUUID(),
      locationId = randomUUID(),
      itemId = randomUUID();
    const slug = "prueba-" + tenantId.slice(0, 8);
    const context = createVerifiedTenantContext({
      tenantId,
      correlationId: randomUUID(),
      source: "administrative",
      actor: { kind: "user", role: "owner", membershipId: randomUUID(), userId },
    });
    vi.stubEnv("APP_ENCRYPTION_KEY_BASE64", Buffer.alloc(32, 1).toString("base64"));
    vi.stubEnv("APP_ENCRYPTION_KEY_VERSION", "1");
    const buyerCbu = "1".repeat(22);
    const sellerCbu = String(randomInt(1000000, 9999999)).padStart(22, "0");
    const sellerCuit = "2".repeat(11);
    const seller = { username: "test", password: randomUUID(), merchant: "Local", sellerCbu,
      bankId: "322", accountId: "vendor", viewId: "owner", sellerCuit };
    vi.stubEnv("BIND_DEBIN_ACCOUNTS", JSON.stringify({ [tenantId]: seller }));
    vi.stubEnv("BIND_DEBIN_API_URL", "https://sandbox.bind.com.ar/v1");
    const payments = new Map<string, { origin: string; status: string; amount: number }>();
    const bankRequests: string[] = [];
    let loseResponse = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/v1/login/jwt") return Response.json({ token: "test" });
      expect(init.headers).toMatchObject({ Authorization: "JWT test" });
      if (path === "/v1/accounts/alias/mi.cuenta") return Response.json({
        owners: [{ id: "20123456789", display_name: "Ana" }], type: "CA", is_active: true,
        currency: "ARS", account_routing: { address: buyerCbu }, bank_routing: { address: "123" },
      });
      const from = { bank_id: "322", account_id: "vendor" };
      expect(path).toContain("/banks/322/accounts/vendor/owner/transaction-request-types/DEBIN/");
      if (init.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({ to: { cbu: buyerCbu }, value: { currency: "ARS", amount: 18500 },
          expiration: 10, concept: "VAR" });
        expect(body).not.toHaveProperty("provision");
        bankRequests.push(body.origin_id);
        const id = "debin-" + body.origin_id;
        if (!payments.has(id)) payments.set(id, { origin: body.origin_id, status: "PENDING", amount: 18500 });
        if (loseResponse) {
          loseResponse = false;
          throw new Error("lost response");
        }
        return Response.json({ id, type: "DEBIN", from, details: { origin_id: body.origin_id } });
      }
      const id = path.split("/").pop()!;
      const payment = payments.get(id)!;
      if (init.method === "DELETE") payment.status = "CANCELED";
      return Response.json({
        id, type: "DEBIN", from, status: payment.status,
        status_description: payment.status === "PENDING" ? "AWAITING_CONFIRMATION" : payment.status,
        details: { origin_id: payment.origin, sellerAccountCBU: sellerCbu, sellerCuit, buyerAccountCBU: buyerCbu },
        charge: { value: { currency: "ARS", amount: payment.amount } },
      });
    }));
    try {
      await pool.query("insert into users (id,email,normalized_email) values ($1,$2,$2)", [
        userId,
        slug + "@example.test",
      ]);
      await pool.query(
        "insert into tenants (id,name,slug,normalized_slug,status) values ($1,$2,$2,$2,'active')",
        [tenantId, slug],
      );
      await pool.query(
        "insert into tenant_locations (id,tenant_id,name,timezone,is_primary) values ($1,$2,'Local','America/Argentina/Buenos_Aires',true)",
        [locationId, tenantId],
      );
      await pool.query(
        `insert into tenant_entitlement_snapshots (tenant_id,plan_id,plan_version,entitlements,source_request_id)
      values ($1,'development',1,'{"online_payments":true}',$2)`,
        [tenantId, slug],
      );
      await pool.query(
        `with cat as (insert into catalog_categories(tenant_id,name,normalized_name,status)
      values ($1,'Comida','comida','active') returning id)
      insert into catalog_items (id,tenant_id,category_id,name,normalized_name,price,currency,status)
      select $2,$1,cat.id,'Pizza','pizza',18500,'ARS','active' from cat`,
        [tenantId, itemId],
      );
      expect(await debinAvailable(slug, randomUUID())).toBe(false);
      await debinSettings(context, { enabled: true });
      expect(await debinAvailable(slug, randomUUID())).toBe(true);
      async function newCart() {
        const cart = await withTenantTransaction(context, (tx) =>
          new CartRepository(tx, tenantId).create({
            locationId,
            currency: "ARS",
            subtotal: "18500.00",
            total: "18500.00",
            expiresAt: new Date(Date.now() + 1800000),
            lines: [
              {
                kind: "item",
                resourceId: itemId,
                quantity: 1,
                name: "Pizza",
                unitPrice: "18500.00",
                lineTotal: "18500.00",
                imageUrl: null,
                options: [],
              },
            ],
          }),
        );
        return {
          tenantSlug: slug,
          cartId: cart!.id,
          idempotencyKey: randomUUID(),
          baseUrl: "https://example.test",
          body: { customer: { name: "Ana" }, cartVersion: cart!.version, paymentMethod: "debin_spot" },
        };
      }
      const service = new PaymentSessionService();
      const secondTenant = randomUUID();
      const otherSlug = "prueba-" + secondTenant.slice(0, 8);
      await pool.query("insert into tenants (id,name,slug,normalized_slug,status) values ($1,$2,$2,$2,'active')",
        [secondTenant, otherSlug]);
      await pool.query("insert into tenant_locations (tenant_id,name,timezone,is_primary) values ($1,'Otro','America/Argentina/Buenos_Aires',true)",
        [secondTenant]);
      const command = (id: string, body: unknown = { action: "status" }) => handleDebin(slug, id, body, randomUUID());
      const identify = { action: "identify", alias: "mi.cuenta", document: "12345678" };
      async function confirm(id: string) {
        const result = await command(id, identify);
        if (!result || !("confirmationId" in result)) throw new Error("Missing account");
        expect(result.account.name).toBe("Ana");
        return { action: "confirm", confirmationId: result.confirmationId };
      }
      async function due(id: string) {
        await pool.query("update payment_attempts set debin_next_check_at=now() where tenant_id=$1 and id=$2", [tenantId, id]);
      }
      const first = await newCart();
      const [web, other] = await Promise.all([service.create(first), service.create(await newCart())]);
      expect(web.amount).toBe("18500.00");
      expect(other.amount).toEqual(web.amount);
      expect(await service.create(first)).toEqual(web);
      await expect(service.create({ ...first, idempotencyKey: randomUUID() })).rejects.toThrow();
      const id = web.paymentAttemptId;
      expect(await command(id)).toMatchObject({ status: "ready" });
      expect(await command(randomUUID())).toBeNull();
      expect(await handleDebin(otherSlug, id, { action: "status" }, randomUUID())).toBeNull();
      expect(await handleDebin(otherSlug, id, { action: "cancel" }, randomUUID())).toBeNull();
      const unused = (await service.create(await newCart())).paymentAttemptId;
      await pool.query("update payment_attempts set debin_expires_at=now(), debin_next_check_at=now() where tenant_id=$1 and id=$2", [tenantId, unused]);
      expect(await command(unused)).toMatchObject({ status: "expired" });
      await expect(command(id, { ...identify, document: "99999999" })).rejects.toThrow(DebinInvalidAccount);
      const confirmation = await confirm(id);
      expect(payments.size).toBe(0);
      await expect(command(other.paymentAttemptId, confirmation)).rejects.toThrow(DebinConflict);
      await Promise.all([command(id, confirmation), command(id, confirmation)]);
      expect(bankRequests).toHaveLength(1);
      expect(await command(id)).toMatchObject({ status: "pending" });
      const [payment] = payments.values();
      payment.status = "COMPLETED";
      await due(id);
      await Promise.all([scanDebins(), command(id), command(id)]);
      expect(await command(id)).toMatchObject({ status: "approved", pickupPin: expect.any(String), tenantId });
      const paid = await pool.query(
        `select o.tender, o.total, o.payment_status, f.mp_payment_id
         from orders o left join mp_financial_records f on f.order_id=o.id where o.tenant_id=$1`, [tenantId]);
      expect(paid.rows).toEqual([{ tender: "debin_spot", total: web.amount, payment_status: "paid", mp_payment_id: null }]);
      const second = other.paymentAttemptId;
      await command(second, await confirm(second));
      expect(await command(second, { action: "cancel" })).toMatchObject({ status: "failed" });
      expect(Array.from(payments.values())[1].status).toBe("CANCELED");
      const mismatch = (await service.create(await newCart())).paymentAttemptId;
      await command(mismatch, await confirm(mismatch));
      Object.assign(Array.from(payments.values())[2], { status: "COMPLETED", amount: 18500.01 });
      expect(await scanDebins()).toMatchObject({ failures: 0 });
      expect(await command(mismatch)).toMatchObject({ status: "verification_required" });
      expect((await debinSettings(context)).reviews).toHaveLength(1);
      const lost = (await service.create(await newCart())).paymentAttemptId;
      loseResponse = true;
      await expect(command(lost, await confirm(lost))).rejects.toThrow();
      await due(lost);
      await scanDebins();
      expect(bankRequests).toHaveLength(5);
      expect(bankRequests[4]).toBe(bankRequests[3]);
      expect(await command(lost)).toMatchObject({ status: "pending" });

      const kiosk = new KioskPaymentService();
      expect(await kiosk.debinEnabled(context)).toBe(true);
      const session = await kiosk.createSession({
        context, body: { items: [{ catalogItemId: itemId, quantity: 1 }], paymentMethod: "debin_spot" },
        idempotencyKey: randomUUID(), baseUrl: "https://example.test",
      });
      const attemptId = session.paymentAttemptId;
      expect(session).toMatchObject({ timeoutSeconds: 600, method: "debin_spot",
        qrData: "https://" + slug + ".example.test/checkout/pay/debin#" + slug + "/" + attemptId });
      await command(attemptId, await confirm(attemptId));
      await debinSettings(context, { enabled: false });
      expect(await kiosk.debinEnabled(context)).toBe(false);
      expect(await debinAvailable(slug, randomUUID())).toBe(false);
      Array.from(payments.values()).at(-1)!.status = "COMPLETED";
      expect(await kiosk.getAttemptStatus({ context, attemptId })).toMatchObject({ status: "approved", method: "debin_spot", total: session.total });
      const mobile = await command(attemptId);
      expect(mobile).toMatchObject({ status: "approved", channel: "kiosk" });
      expect(mobile).not.toHaveProperty("pickupPin");
      expect(mobile).not.toHaveProperty("orderId");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await pool.end();
    }
  }, 30000,
);
