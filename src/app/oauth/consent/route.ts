import { z } from "zod";
import { authorize, registeredClient } from "@/features/agent/application/grants";
import { authorization, issuer, redirectUri } from "@/features/agent/domain/oauth";
import { browserContext, formBody, json, noStore, sameOrigin } from "@/features/agent/web/http";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "access_denied" }, 403);
  const form = await formBody(request);
  const parsed = authorization.safeParse(form && Object.fromEntries(form));
  if (!form || !parsed.success) return json({ error: "invalid_request" }, 400);
  const callback = new URL(redirectUri);
  callback.searchParams.set("state", parsed.data.state);
  callback.searchParams.set("iss", issuer());
  if (form.get("decision") === "allow") {
    const tenantId = z.uuid().safeParse(form.get("tenantId"));
    if (!tenantId.success) return json({ error: "invalid_request" }, 400);
    const context = await browserContext(tenantId.data).catch(() => null);
    if (!context) return json({ error: "access_denied" }, 403);
    if (!(await registeredClient(parsed.data))) return json({ error: "invalid_client" }, 400);
    const code = await authorize(context, parsed.data, form.getAll("permission"));
    if (!code) return json({ error: "invalid_scope" }, 400);
    callback.searchParams.set("code", code);
  } else {
    callback.searchParams.set("error", "access_denied");
  }
  return new Response(null, { status: 303, headers: { ...noStore, Location: callback.href } });
}
