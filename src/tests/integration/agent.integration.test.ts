import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { POST as consent } from "@/app/oauth/consent/route";
import { POST as token } from "@/app/oauth/token/route";
import { GET as orderLookup } from "@/app/utcp/order/route";
import { GET as sales } from "@/app/utcp/sales/route";
import { GET as products } from "@/app/utcp/top-products/route";
import { POST as propose } from "@/app/utcp/product-drafts/route";
import { GET as list, POST as manage } from "@/app/api/v1/tenants/[tenantId]/agent/route";
import { digest, issuer, resource } from "@/features/agent/domain/oauth";
import { coreSessionService } from "@/features/identity/web/authenticated-session";

const cookie = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookie }) }));
const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest(
  "UTCP over HTTP, OAuth, RLS, sanitized reads, approval and revocation across two businesses",
  async () => {
    if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
    const db = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL });
    const a = randomUUID(),
      b = randomUUID(),
      user = randomUUID(),
      second = randomUUID();
    const clientId = "agent-test";
    const redirectUri = "https://client.example/oauth/callback";
    vi.stubEnv("KOMANDA_UTCP_CLIENT_ID", clientId);
    vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", redirectUri);
    const verifier = "x".repeat(48);
    const common = { client_id: clientId, resource: resource() };
    const authorize = async (permissions = ["orders:read", "analytics:read", "catalog:draft"]) => {
      const body = new URLSearchParams({
        ...common,
        redirect_uri: redirectUri,
        code_challenge: digest(verifier),
        code_challenge_method: "S256",
        response_type: "code",
        state: "state",
        tenantId: a,
        decision: "allow",
      });
      for (const permission of permissions) body.append("permission", permission);
      const response = await consent(
        new Request(issuer() + "/oauth/consent", {
          method: "POST",
          headers: { origin: issuer() },
          body,
        }),
      );
      expect(response.status).toBe(303);
      return new URL(response.headers.get("location")!).searchParams.get("code")!;
    };
    const exchange = (data: Record<string, string>) =>
      token(
        new Request(issuer() + "/oauth/token", {
          method: "POST",
          body: new URLSearchParams({ ...common, ...data }),
        }),
      );
    const codeRequest = (code: string) => ({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const get = { sales, "top-products": products, order: orderLookup };
    const call = (
      access: string,
      path: keyof typeof get | "product-drafts",
      args: Record<string, string> = {},
    ) => {
      const url = resource() + "/" + path;
      const headers = { authorization: "Bearer " + access };
      if (path === "product-drafts")
        return propose(
          new Request(url, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify(args),
          }),
        );
      return get[path](new Request(url + "?" + new URLSearchParams(args), { headers }));
    };
    const route = (tenantId: string) => ({ params: Promise.resolve({ tenantId }) });
    const request = (body: object) =>
      new Request(issuer() + "/agent", {
        method: "POST",
        headers: { origin: issuer(), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const links = async (tenantId: string) =>
      (await (await list(new Request(issuer()), route(tenantId))).json()).connections;
    try {
      for (const id of [user, second]) {
        await db.query(
          "insert into users(id,email,normalized_email,status) values ($1,$2,$2,'active')",
          [id, id + "@example.test"],
        );
      }
      for (const id of [a, b]) {
        await db.query(
          "insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')",
          [id, "test-" + id],
        );
        await db.query(
          "insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Test','UTC',true)",
          [id],
        );
        await db.query(
          "insert into tenant_memberships(tenant_id,user_id,role) values ($1,$2,'owner'),($1,$3,'admin')",
          [id, user, second],
        );
        await db.query(
          `insert into tenant_entitlement_snapshots(tenant_id,plan_id,plan_version,entitlements,source_request_id)
        values ($1,'development',1,'{"catalog_management":true}', $2)`,
          [id, randomUUID()],
        );
        await db.query(
          `with cart as (
        insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
        values ($1,$1,'ARS',100,100,now()+interval '1 hour') returning id
      ), sale as (
        insert into orders(tenant_id,location_id,cart_id,purchase_number,source,payment_status,customer_snapshot,
          subtotal,total,currency,idempotency_key,notes,pickup_pin)
        select $1,$1,id,1042,'admin_direct','paid','{"name":"private"}',100,100,'ARS',id::text,'private','8542' from cart returning id
      ) insert into order_lines(tenant_id,order_id,name,quantity,unit_price,line_total,note)
        select $1,id,$2,1,100,100,'private' from sale`,
          [id, id === a ? "Agua" : "Foreign"],
        );
      }
      const login = await coreSessionService().issueVerifiedSession(user);
      cookie.value = login.token;
      const code = await authorize();
      expect((await exchange({ ...codeRequest(code), code_verifier: "y".repeat(48) })).status).toBe(
        400,
      );
      vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", redirectUri + "/changed");
      expect(
        (await exchange({ ...codeRequest(code), redirect_uri: redirectUri + "/changed" })).status,
      ).toBe(400);
      vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", redirectUri);
      const resp = await exchange(codeRequest(code));
      expect(resp.status).toBe(200);
      const { access_token: access, refresh_token: refresh } = await resp.json();
      expect((await exchange(codeRequest(code))).status).toBe(400);
      expect((await call(login.token, "sales")).status).toBe(401);
      const order = await (await call(access, "order", { purchaseNumber: "1042" })).json();
      expect(order.lines).toEqual([{ name: "Agua", quantity: 1, lineTotal: "100.00" }]);
      expect(JSON.stringify(order)).not.toMatch(/8542|private|Foreign|customer|pickupPin|tenantId/);
      expect((await call(access, "order", { purchaseNumber: "1042", tenantId: b })).status).toBe(
        400,
      );
      expect((await call(access, "order", { purchaseNumber: "9223372036854775808" })).status).toBe(
        400,
      );
      expect(await (await call(access, "order", { purchaseNumber: "999" })).json()).toMatchObject({
        found: false,
      });
      expect(
        (await call(access, "sales", { from: "2025-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z" }))
          .status,
      ).toBe(400);
      expect((await (await call(access, "sales")).json()).paidOrdersCount).toBe(1);
      const ranking = await (await call(access, "top-products", { sortBy: "revenue" })).json();
      expect(ranking.sortBy).toBe("revenue");
      expect(ranking.products).toHaveLength(1);
      await db.query(
        `update tenants set analytics_exclusions =
          tstzmultirange(tstzrange(now()-interval '1 hour', null, '[)')) where id=$1`,
        [a],
      );
      expect(await (await call(access, "sales")).json()).toMatchObject({
        analyticsPaused: true,
        paidOrdersCount: 0,
      });
      expect(await (await call(access, "top-products")).json()).toMatchObject({
        analyticsPaused: true,
        products: [],
      });
      const product = { name: "Limonada", category: "Bebidas", price: "4500.00" };
      expect((await call(access, "product-drafts", { ...product, status: "active" })).status).toBe(
        400,
      );
      expect((await call(access, "product-drafts", { ...product, tenantId: b })).status).toBe(400);
      const draft = await (await call(access, "product-drafts", product)).json();
      expect(draft.status).toBe("pending_confirmation");
      const [grant] = await links(a);
      expect(JSON.stringify(grant)).not.toMatch(/digest|refresh|challenge/i);
      expect(await links(b)).toEqual([]);
      const approval = { action: "approve", grantId: grant.id, proposalId: grant.proposal.id };
      expect((await manage(request(approval), route(b))).status).toBe(409);
      cookie.value = (await coreSessionService().issueVerifiedSession(second)).token;
      expect(await links(a)).toEqual([]);
      expect((await manage(request(approval), route(a))).status).toBe(409);
      cookie.value = login.token;
      expect(
        (await db.query("select id from catalog_items where tenant_id=$1", [a])).rows,
      ).toHaveLength(0);
      const decisions = await Promise.all([
        manage(request(approval), route(a)),
        manage(request(approval), route(a)),
      ]);
      expect(decisions.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (await db.query("select status,price from catalog_items where tenant_id=$1", [a])).rows,
      ).toEqual([{ status: "draft", price: "4500.00" }]);
      await db.query(
        "update tenant_memberships set role='employee' where user_id=$1 and tenant_id=$2",
        [user, a],
      );
      expect((await call(access, "sales")).status).toBe(403);
      expect((await call(access, "product-drafts", product)).status).toBe(403);
      const rotation = { grant_type: "refresh_token", refresh_token: refresh };
      const next = await (await exchange(rotation)).json();
      expect(next.scope).toBe("orders:read");
      expect((await call(access, "order", { purchaseNumber: "1042" })).status).toBe(401);
      expect((await call(next.access_token, "order", { purchaseNumber: "1042" })).status).toBe(200);
      expect((await exchange(rotation)).status).toBe(400);
      expect((await call(next.access_token, "order", { purchaseNumber: "1042" })).status).toBe(401);
      await db.query(
        "update tenant_memberships set role='owner' where user_id=$1 and tenant_id=$2",
        [user, a],
      );
      const last = await (await exchange(codeRequest(await authorize(["analytics:read"])))).json();
      const forbidden = await call(last.access_token, "order", { purchaseNumber: "1042" });
      expect(forbidden.status).toBe(403);
      expect(forbidden.headers.get("www-authenticate")).toContain('scope="orders:read"');
      vi.stubEnv("KOMANDA_UTCP_CLIENT_ID", "other-client");
      expect((await call(last.access_token, "sales")).status).toBe(401);
      vi.stubEnv("KOMANDA_UTCP_CLIENT_ID", clientId);
      expect((await call(last.access_token, "sales")).status).toBe(200);
      const [current] = await links(a);
      expect(
        (await manage(request({ action: "revoke", grantId: current.id }), route(a))).status,
      ).toBe(200);
      expect((await call(last.access_token, "sales")).status).toBe(401);
      expect(await links(a)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      await db.end();
    }
  },
  60000,
);
