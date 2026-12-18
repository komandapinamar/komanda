import { randomInt, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { IntegrationRepository } from "@/features/payments/infrastructure/integration.repository";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import { KioskPaymentService } from "@/features/payments/application/kiosk-payment.service";
import { PaymentSessionService } from "@/features/payments/application/payment-session.service";
import {
  AliasReconciler,
  aliasAvailable,
  scanAliasTransfers,
} from "@/features/payments/application/alias-reconciliation.service";
import {
  AliasOriginUnclear,
  aliasSettings,
  changeAliasSettings,
} from "@/features/payments/application/alias-settings.service";
import type { TransferPayment } from "@/features/payments/domain/alias-transfer";

// Run only on a freshly migrated, disposable local database with the runtime role.
it.runIf(process.env.ALIAS_TEST_OWNER_URL)(
  "reserves, reconciles and fulfills MP transfers atomically under RLS",
  async () => {
    const pool = new Pool({ connectionString: process.env.ALIAS_TEST_OWNER_URL });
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
    const seller = String(randomInt(10000000, 99999999));
    const movements: TransferPayment[] = [];
    function credit(amount: string) {
      const date = new Date().toISOString();
      const payment = {
        id: randomInt(10000000, 99999999),
        collector_id: seller,
        status: "approved",
        status_detail: "accredited",
        operation_type: "money_transfer",
        live_mode: true,
        date_created: date,
        date_approved: date,
        transaction_amount: amount,
        currency_id: "ARS",
      };
      movements.push(payment);
      return payment;
    }
    function unidentifiedBankCredit(amount: string) {
      return Object.assign(credit(amount), {
        operation_type: "account_fund",
        payment_method_id: "cvu",
        payment_type_id: "bank_transfer",
        payer: { id: seller },
      });
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, options: RequestInit) => {
        const url = new URL(input);
        expect(url.origin).toBe("https://api.mercadopago.com");
        expect(options.headers).toEqual({ Authorization: "Bearer fake-test-token" });
        if (url.pathname === "/v1/payments/search") {
          expect(url.searchParams.get("collector.id")).toBe(seller);
          return Response.json({ results: movements, paging: { total: movements.length, offset: 0 } });
        }
        return Response.json(movements.find((row) => url.pathname === "/v1/payments/" + row.id));
      }),
    );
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
      await withTenantTransaction(context, (tx) =>
        new IntegrationRepository(tx, tenantId).saveMercadoPago({
          accessToken: "fake-test-token",
          refreshToken: "fake",
          userId: seller,
          expiresIn: 7200,
          scopes: ["read"],
        }),
      );
      const initial = await changeAliasSettings(context, {
        action: "start",
        alias: "local.mp",
        holder: "Local SRL",
      });
      if (!initial.config || !("challenge" in initial.config)) throw new Error("Missing challenge");
      expect(await aliasAvailable(slug, randomUUID())).toBe(false);
      unidentifiedBankCredit(initial.config.challenge.amount);
      await expect(changeAliasSettings(context, { action: "verify" })).rejects.toBeInstanceOf(
        AliasOriginUnclear,
      );
      expect(await aliasAvailable(slug, randomUUID())).toBe(false);
      movements.length = 0;
      credit(initial.config.challenge.amount);
      await changeAliasSettings(context, { action: "verify" });
      expect(await aliasAvailable(slug, randomUUID())).toBe(true);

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
          body: { customer: { name: "Ana" }, cartVersion: cart!.version, paymentMethod: "mp_alias" },
        };
      }
      const service = new PaymentSessionService();
      const carts = await Promise.all([newCart(), newCart(), newCart(), newCart()]);
      const [a, b, c, d] = await Promise.all(carts.map((cart) => service.create(cart)));
      expect(new Set([a.amount, b.amount, c.amount, d.amount]).size).toBe(4);
      expect(await service.create(carts[0])).toEqual(a);
      await expect(service.create({ ...carts[0], idempotencyKey: randomUUID() })).rejects.toThrow();
      const bank = await service.create(await newCart());
      unidentifiedBankCredit(bank.amount);
      const payment = credit(a.amount);
      credit(b.amount);
      credit(b.amount);
      const wrongSeller = credit(c.amount);
      wrongSeller.collector_id = "0";
      const reconciler = new AliasReconciler();
      await Promise.all([reconciler.scan(context), reconciler.scan(context)]);
      expect(await reconciler.status(slug, a.paymentAttemptId, randomUUID())).toMatchObject({
        status: "approved",
        tenantId,
      });
      expect(await reconciler.status(slug, randomUUID(), randomUUID())).toBeNull();
      expect(await reconciler.status(slug, b.paymentAttemptId, randomUUID())).toEqual({
        status: "verification_required",
      });
      expect(await reconciler.status(slug, bank.paymentAttemptId, randomUUID())).toEqual({
        status: "verification_required",
      });
      expect((await aliasSettings(context)).reviews).toHaveLength(2);
      expect(await reconciler.status(slug, c.paymentAttemptId, randomUUID())).toMatchObject({
        status: "pending",
      });
      const paid = await pool.query(
        `select o.tender, o.total, o.payment_status, f.mp_payment_id
      from orders o join mp_financial_records f on f.order_id=o.id where o.tenant_id=$1`,
        [tenantId],
      );
      expect(paid.rows).toEqual([
        { tender: "mp_alias", total: a.amount, payment_status: "paid", mp_payment_id: String(payment.id) },
      ]);
      const duplicate = credit(c.amount);
      await pool.query(
        `insert into provider_resource_routes
        (provider,resource_type,external_id,tenant_id,integration_account_id,local_resource_id)
        select 'mercadopago','payment',$1,tenant_id,id,$2 from integration_accounts where tenant_id=$3`,
        [String(duplicate.id), randomUUID(), tenantId],
      );
      await pool.query("update integration_accounts set alias_scanned_at=null where tenant_id=$1", [
        tenantId,
      ]);
      await scanAliasTransfers();
      expect(await reconciler.status(slug, c.paymentAttemptId, randomUUID())).toEqual({
        status: "verification_required",
      });
      const late = new AliasReconciler(undefined, () => new Date(Date.now() + 750000));
      await late.scan(context);
      expect(await reconciler.status(slug, d.paymentAttemptId, randomUUID())).toEqual({ status: "expired" });
      const kiosk = new KioskPaymentService();
      expect(await kiosk.aliasEnabled(context)).toBe(true);
      const session = await kiosk.createSession({
        context,
        body: { items: [{ catalogItemId: itemId, quantity: 1 }], paymentMethod: "mp_alias" },
        idempotencyKey: randomUUID(),
        baseUrl: "https://example.test",
      });
      expect(session).toMatchObject({
        alias: "local.mp",
        holder: "Local SRL",
        timeoutSeconds: 300,
        qrData: "",
      });
      credit(session.total);
      await pool.query("update integration_accounts set alias_scanned_at=null where tenant_id=$1", [
        tenantId,
      ]);
      expect(await kiosk.getAttemptStatus({ context, attemptId: session.paymentAttemptId })).toMatchObject({
        status: "approved",
        total: session.total,
      });
      await changeAliasSettings(context, { action: "disable" });
      expect(await kiosk.aliasEnabled(context)).toBe(false);
      expect(await aliasAvailable(slug, randomUUID())).toBe(false);
    } finally {
      await pool.end();
    }
  },
  30000,
);
