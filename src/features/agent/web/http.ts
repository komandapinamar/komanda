import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { coreSessionService } from "@/features/identity/web/authenticated-session";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { issuer } from "../domain/oauth";

export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });
export const sameOrigin = (request: Request) => request.headers.get("origin") === issuer();

export async function readBody(request: Request, type: string) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== type) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return body + decoder.decode();
    bytes += value.byteLength;
    if (bytes > 32_768) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
}

export async function formBody(request: Request) {
  const body = await readBody(request, "application/x-www-form-urlencoded");
  if (!body) return null;
  const form = new URLSearchParams(body);
  for (const key of form.keys()) {
    if (key !== "permission" && form.getAll(key).length > 1) return null;
  }
  return form;
}

// Never let an agent credential, a mobile token or an Authorization header
// stand in for the browser session during consent, approval or revocation.
export async function browserContext(tenantId: string) {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const { session, membership } = await coreSessionService().authorizeTenant(token, tenantId);
  if (membership.tenantStatus !== "active") return null;
  return createVerifiedTenantContext({
    tenantId: membership.tenantId,
    correlationId: crypto.randomUUID(),
    source: "administrative",
    actor: { kind: "user", membershipId: membership.id, role: membership.role, userId: session.userId },
  });
}
