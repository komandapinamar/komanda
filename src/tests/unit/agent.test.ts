import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as discover } from "@/app/utcp/route";
import { GET as order } from "@/app/utcp/order/route";
import { GET as sales } from "@/app/utcp/sales/route";
import { GET as products } from "@/app/utcp/top-products/route";
import { POST as draft } from "@/app/utcp/product-drafts/route";
import { GET as protectedResource } from "@/app/.well-known/oauth-protected-resource/utcp/route";
import { POST as consent } from "@/app/oauth/consent/route";
import { POST as token } from "@/app/oauth/token/route";
import { allowedScopes, scopes } from "@/features/agent/domain/permissions";
import {
  authorization,
  authorizationMetadata,
  digest,
  issuer,
  registeredClient,
  tokenRequest,
  resource,
  resourceMetadata,
} from "@/features/agent/domain/oauth";
import { dateRange } from "@/features/agent/application/tools";

const clientId = "agent-test";
const redirectUri = "https://agent.example/callback";

describe("Komanda UTCP", () => {
  beforeEach(() => {
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "https://komanda.example");
    vi.stubEnv("KOMANDA_UTCP_CLIENT_ID", clientId);
    vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", redirectUri);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("publishes four direct HTTP tools with canonical URLs, strict inputs and no credentials", async () => {
    vi.stubEnv("ACCESS_TOKEN", "never-serialize-this");
    const response = discover();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const manual = await response.json();
    expect(manual.utcp_version).toBe("1.1.0");
    expect(manual.manual_version).toBe("1.0.0");
    expect(resource()).toBe("https://komanda.example/utcp");
    expect(await protectedResource().json()).toEqual(resourceMetadata());
    const definitions = [
      ["get_sales_metrics", "sales", "GET", "analytics:read"],
      ["get_top_products", "top-products", "GET", "analytics:read"],
      ["get_order", "order", "GET", "orders:read"],
      ["prepare_product_draft", "product-drafts", "POST", "catalog:draft"],
    ];
    expect(manual.tools).toHaveLength(definitions.length);
    for (const [i, [name, path, method, scope]] of definitions.entries()) {
      const tool = manual.tools[i];
      expect(tool.name).toBe(name);
      expect(tool.tags).toContain(scope);
      expect(tool.inputs.additionalProperties).toBe(false);
      expect(tool.outputs.properties.business.type).toBe("string");
      expect(tool.tool_call_template).toMatchObject({
        call_template_type: "http",
        http_method: method,
        url: resource() + "/" + path,
        auth: {
          auth_type: "api_key",
          location: "header",
          var_name: "Authorization",
          api_key: "Bearer ${ACCESS_TOKEN}",
        },
      });
    }
    expect(manual.tools[2].inputs.required).toEqual(["purchaseNumber"]);
    const draft = manual.tools[3];
    expect(draft.tool_call_template.body_field).toBe("product");
    expect(draft.inputs.required).toEqual(["product"]);
    expect(draft.inputs.properties.product.additionalProperties).toBe(false);
    expect(draft.inputs.properties.product.required.sort()).toEqual(["category", "name", "price"]);
    expect(JSON.stringify(manual)).not.toMatch(
      /tenantId|never-serialize-this|client_secret|jsonrpc|inputSchema/,
    );
  });

  it("challenges browser cookies, rejects foreign origins and bounds inputs", async () => {
    for (const handler of [order, products, sales, draft]) {
      const denied = await handler(
        new Request(resource(), { headers: { cookie: "komanda_session=invalid" } }),
      );
      expect(denied.status).toBe(401);
      expect(denied.headers.get("www-authenticate")).toContain(
        "/.well-known/oauth-protected-resource/utcp",
      );
      expect(denied.headers.get("cache-control")).toBe("no-store");
      expect(
        (await handler(new Request(resource(), { headers: { origin: "https://foreign.example" } })))
          .status,
      ).toBe(403);
    }
    const authorization = "Bearer invalid";
    expect(
      (
        await order(
          new Request(resource() + "/order?purchaseNumber=1&purchaseNumber=2", {
            headers: { authorization },
          }),
        )
      ).status,
    ).toBe(400);
    const post = (body: string, type = "application/json", query = "") =>
      draft(
        new Request(resource() + "/product-drafts" + query, {
          method: "POST",
          body,
          headers: { authorization, "Content-Type": type },
        }),
      );
    expect((await post("{")).status).toBe(400);
    expect((await post("{}", "text/plain")).status).toBe(415);
    expect((await post("x".repeat(32769))).status).toBe(415);
    expect((await post("{}", "application/json", "?tenantId=other")).status).toBe(400);
    expect((await post("{}")).status).toBe(401);
  });

  it("limits permissions by current role and user selection", () => {
    expect(allowedScopes("employee", scopes)).toEqual(["orders:read"]);
    expect(allowedScopes("admin", scopes)).toEqual(["orders:read", "catalog:draft"]);
    expect(allowedScopes("owner", ["catalog:draft"])).toEqual(["catalog:draft"]);
    expect(allowedScopes("owner", ["unknown"])).toEqual([]);
  });

  it("checks discovery, PKCE, resource, client, redirect, state and browser origin", async () => {
    const input = {
      client_id: clientId,
      resource: resource(),
      redirect_uri: redirectUri,
      state: "opaque",
      code_challenge: digest("x".repeat(48)),
      code_challenge_method: "S256",
      response_type: "code",
    };
    expect(authorizationMetadata().issuer).toBe(issuer());
    expect(resourceMetadata().resource).toBe(resource());
    expect(authorization.safeParse(input).success).toBe(true);
    for (const change of [
      { client_id: "other" },
      { redirect_uri: redirectUri + "/bad" },
      { resource: issuer() + "/mcp" },
      { code_challenge_method: "plain" },
      { code_challenge: "x" },
      { state: "" },
      { response_type: "token" },
    ]) {
      expect(authorization.safeParse({ ...input, ...change }).success).toBe(false);
    }
    expect(
      (await consent(new Request(issuer() + "/oauth/consent", { method: "POST" }))).status,
    ).toBe(403);
    const body = new URLSearchParams({ ...input, decision: "deny" });
    const denied = await consent(
      new Request(issuer() + "/oauth/consent", {
        method: "POST",
        headers: { origin: issuer() },
        body,
      }),
    );
    const callback = new URL(denied.headers.get("location")!);
    expect(callback.searchParams.get("state")).toBe(input.state);
    expect(callback.searchParams.get("iss")).toBe(issuer());
    expect(callback.searchParams.get("error")).toBe("access_denied");
    const invalid = await token(new Request(issuer() + "/oauth/token", { method: "POST", body }));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("cache-control")).toBe("no-store");
  });

  it("requires a fixed callback and fails closed if registration is missing or unsafe", () => {
    for (const value of [
      "",
      "javascript:foo",
      "http://agent.example/callback",
      "https://a:b@agent.example/",
      redirectUri + "#fragment",
      redirectUri + "?state=bad",
      "https://invalid host",
    ]) {
      vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", value);
      expect(registeredClient()).toBeNull();
    }
    vi.stubEnv("KOMANDA_UTCP_REDIRECT_URI", "http://127.0.0.1:8910/cb");
    expect(registeredClient()?.id).toBe(clientId);
    const refresh = {
      grant_type: "refresh_token",
      refresh_token: "value",
      client_id: clientId,
      resource: resource(),
    };
    expect(tokenRequest.safeParse(refresh).success).toBe(true);
    vi.stubEnv("KOMANDA_UTCP_CLIENT_ID", "");
    expect(registeredClient()).toBeNull();
    expect(tokenRequest.safeParse(refresh).success).toBe(false);
  });

  it("bounds reporting periods and preserves explicit offsets", () => {
    expect(dateRange({ from: "2026-01-01T00:00:00Z", to: "2026-08-01T00:00:00Z" })).toBeNull();
    expect(dateRange({ from: "2026-12-01T08:00:00Z", to: "2026-12-01T04:00:00Z" })).toBeNull();
    expect(dateRange({ to: "2026-12-01T00:00:00-03:00" })?.from.toISOString()).toBe(
      "2026-11-24T03:00:00.000Z",
    );
  });
});
