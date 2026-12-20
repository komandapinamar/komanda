import { z } from "zod";
import { connections, decide, decision } from "@/features/agent/application/connections";
import { browserContext, json, readBody, sameOrigin } from "@/features/agent/web/http";
import {
  CatalogEntitlementDeniedError,
  CatalogConflictError,
} from "@/features/catalog/application/catalog.service";
import {
  InvalidSessionError,
  TenantAccessDeniedError,
} from "@/features/identity/application/session.service";

type Route = { params: Promise<{ tenantId: string }> };

async function handle(request: Request, route: Route) {
  const { tenantId } = await route.params;
  if (!z.uuid().safeParse(tenantId).success) return json({ code: "VALIDATION_FAILED" }, 422);
  if (request.method === "POST" && !sameOrigin(request)) return json({ code: "FORBIDDEN" }, 403);
  try {
    const context = await browserContext(tenantId);
    if (!context) return json({ code: "INVALID_SESSION" }, 401);
    if (request.method === "GET") return json({ connections: await connections(context) });
    const parsed = decision.safeParse(
      JSON.parse((await readBody(request, "application/json")) ?? "null"),
    );
    if (!parsed.success) return json({ code: "VALIDATION_FAILED" }, 422);
    const result = await decide(context, parsed.data);
    return result ? json({ result }) : json({ code: "AGENT_CONFLICT" }, 409);
  } catch (error) {
    if (error instanceof InvalidSessionError) return json({ code: "INVALID_SESSION" }, 401);
    if (error instanceof TenantAccessDeniedError || error instanceof CatalogEntitlementDeniedError) {
      return json({ code: "FORBIDDEN" }, 403);
    }
    if (error instanceof SyntaxError) return json({ code: "VALIDATION_FAILED" }, 422);
    if (
      error instanceof CatalogConflictError ||
      (error as { cause?: { code?: string } })?.cause?.code === "23505"
    ) {
      return json({ code: "AGENT_CONFLICT" }, 409);
    }
    return json({ code: "AGENT_UNAVAILABLE" }, 500);
  }
}
export { handle as GET, handle as POST };
