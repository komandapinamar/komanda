import { NextRequest, NextResponse } from "next/server";
import { resolveGoogleAccount } from "@/features/identity/infrastructure/google-account";
import { coreSessionService } from "@/features/identity/web/authenticated-session";
import { getBackofficeEntry } from "@/features/identity/web/backoffice-entry";
import { finishGoogle, googleCookie, signGoogleCookie } from "@/features/identity/web/google-oauth";
import { SESSION_COOKIE_NAME, sessionCookieOptions } from "@/features/identity/web/session-cookie";
import { publicBaseUrl } from "@/lib/config/public-site";

export async function GET(request: NextRequest) {
  const flow = googleCookie("flow");
  const link = googleCookie("link");
  const redirect = (path: string) => {
    const response = NextResponse.redirect(new URL(path, publicBaseUrl()));
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.cookies.set(flow.name, "", { ...flow.options, maxAge: 0 });
    response.cookies.set(link.name, "", { ...link.options, maxAge: 0 });
    return response;
  };
  try {
    const identity = await finishGoogle(request.nextUrl.searchParams, request.cookies.get(flow.name)?.value);
    const account = await resolveGoogleAccount(identity.subject, identity.email);
    if (account.needsLink) {
      const response = redirect("/login?google=link");
      response.cookies.set(link.name, await signGoogleCookie("link", {
        userId: account.id, subject: identity.subject,
      }), link.options);
      return response;
    }
    const service = coreSessionService();
    const session = await service.issueVerifiedSession(account.id, { provider: "google" });
    const memberships = await service.listTenants(session.token);
    const response = redirect(getBackofficeEntry(memberships));
    response.cookies.set(SESSION_COOKIE_NAME, session.token, sessionCookieOptions());
    return response;
  } catch {
    return redirect("/login?google=failed");
  }
}
