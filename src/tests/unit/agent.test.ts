import { describe, expect, it, vi } from "vitest";
import { POST, GET } from "@/app/mcp/route";
import { POST as consent } from "@/app/oauth/consent/route";
import { POST as token } from "@/app/oauth/token/route";
import { allowedScopes, scopes } from "@/features/agent/domain/permissions";
import {
  authorization,
  authorizationMetadata,
  chatgptMetadataUrl,
  clientId,
  digest,
  issuer,
  redirectUri,
  resource,
  resourceMetadata,
} from "@/features/agent/domain/oauth";
import { registeredClient } from "@/features/agent/application/grants";
import { dateRange } from "@/features/agent/application/tools";

function request(value: unknown, headers: Record<string, string> = {}) {
  return new Request(resource(), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(value),
  });
}
const params = { name: "get_order", arguments: { purchaseNumber: "1042" } };
const rpc = { jsonrpc: "2.0", method: "tools/call", params, id: 1 };

describe("Komanda MCP", () => {
  it("only exposes the four declared tools, requiring OAuth even with a browser cookie", async () => {
    const init = await POST(
      request({ ...rpc, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
    );
    expect((await init.json()).result.protocolVersion).toBe("2025-06-18");
    const list = await POST(request({ ...rpc, method: "tools/list" }));
    const tools = (await list.json()).result.tools;
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
      "get_sales_metrics",
      "get_top_products",
      "get_order",
      "prepare_product_draft",
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.inputSchema.properties).not.toHaveProperty("tenantId");
      expect(tool.securitySchemes[0].type).toBe("oauth2");
    }
    expect(tools[3].annotations.readOnlyHint).toBe(false);
    const denied = await POST(request(rpc, { cookie: "komanda_session=invalid" }));
    expect(denied.status).toBe(401);
    expect(denied.headers.get("www-authenticate")).toContain(
      "/.well-known/oauth-protected-resource/mcp",
    );
    expect((await POST(request({ ...rpc, id: undefined }))).status).toBe(202);
    expect((await POST(request({ ...rpc, method: "eval" }))).status).toBe(200);
    expect((await POST(request(rpc, { origin: "https://untrusted.example" }))).status).toBe(403);
    expect(GET(request(rpc)).status).toBe(405);
    expect((await POST(request(rpc, { "mcp-protocol-version": "unknown" }))).status).toBe(400);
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
      { resource: "https://other.example/mcp" },
      { code_challenge_method: "plain" },
      { code_challenge: "x" },
      { state: "" },
      { response_type: "token" },
    ]) {
      expect(authorization.safeParse({ ...input, ...change }).success).toBe(false);
    }
    expect((await consent(request({}))).status).toBe(403);
    const body = new URLSearchParams({ ...input, decision: "deny" });
    const denied = await consent(
      new Request(issuer() + "/oauth/consent", { method: "POST", headers: { origin: issuer() }, body }),
    );
    const callback = new URL(denied.headers.get("location")!);
    expect(callback.searchParams.get("state")).toBe(input.state);
    expect(callback.searchParams.get("iss")).toBe(issuer());
    expect(callback.searchParams.get("error")).toBe("access_denied");
    const invalid = await token(new Request(issuer() + "/oauth/token", { method: "POST", body }));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("cache-control")).toBe("no-store");
  });

  it("accepts only the pinned ChatGPT metadata document and its registered callback", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const input = authorization.parse({
      client_id: chatgptMetadataUrl,
      resource: resource(),
      redirect_uri: redirectUri,
      state: "opaque",
      code_challenge: digest("x".repeat(48)),
      code_challenge_method: "S256",
      response_type: "code",
    });
    const metadata = {
      client_id: chatgptMetadataUrl,
      redirect_uris: [redirectUri],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    };
    fetcher.mockResolvedValueOnce(Response.json(metadata));
    expect(await registeredClient(input)).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      chatgptMetadataUrl,
      expect.objectContaining({ redirect: "error", credentials: "omit" }),
    );
    fetcher.mockResolvedValueOnce(
      Response.json({ ...metadata, redirect_uris: ["https://other.example"] }),
    );
    expect(await registeredClient(input)).toBe(false);
    fetcher.mockRejectedValueOnce(new Error("timeout"));
    expect(await registeredClient(input)).toBe(false);
  });

  it("bounds reporting periods and preserves explicit offsets", () => {
    expect(dateRange({ from: "2026-01-01T00:00:00Z", to: "2026-08-01T00:00:00Z" })).toBeNull();
    expect(dateRange({ from: "2026-12-01T08:00:00Z", to: "2026-12-01T04:00:00Z" })).toBeNull();
    expect(dateRange({ to: "2026-12-01T00:00:00-03:00" })?.from.toISOString()).toBe(
      "2026-11-24T03:00:00.000Z",
    );
  });
});
