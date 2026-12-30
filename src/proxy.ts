import { NextRequest, NextResponse } from "next/server";
import { publicRootDomain } from "@/lib/config/public-site";
import { requestHost } from "@/lib/http/proxy-host";

const TENANT_HINT_HEADER = "x-komanda-tenant-slug";

function normalizedSlug(value: string | null) {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized) ? normalized : null;
}

function slugFromRequest(request: NextRequest) {
  const pathMatch = request.nextUrl.pathname.match(/^\/storefronts\/([^/]+)/);
  if (pathMatch) return normalizedSlug(pathMatch[1] ?? null);

  const host = requestHost(request.headers)?.split(":")[0].toLowerCase();
  if (!host) return null;

  if (host.endsWith(".localhost")) {
    return normalizedSlug(host.slice(0, -".localhost".length));
  }

  const rootDomain = publicRootDomain();
  if (!rootDomain || host === rootDomain || !host.endsWith(`.${rootDomain}`)) {
    return null;
  }
  return normalizedSlug(host.slice(0, -(rootDomain.length + 1)));
}

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  // A browser-supplied hint is never trusted. Only host/path normalization may
  // attach it; routes still resolve tenant status and authority through Core.
  headers.delete(TENANT_HINT_HEADER);
  const slug = slugFromRequest(request);
  if (slug) headers.set(TENANT_HINT_HEADER, slug);
  const read = request.method === "GET" || request.method === "HEAD";
  // Printed codes point at /. Keep the storefront layout, view query and RSC
  // headers in one request, including the empty-menu and not-found states.
  if (slug && read && request.nextUrl.pathname === "/") {
    const order = request.nextUrl.clone();
    order.pathname = "/order";
    order.searchParams.set("entry", "printed");
    return NextResponse.rewrite(order, { request: { headers } });
  }
  const response = NextResponse.next({ request: { headers } });
  // The root-domain directory is public and identical for every visitor, so
  // let the CDN edge-cache it briefly. Next.js keeps a Cache-Control already
  // set on the response; tenant storefronts and dev hosts stay uncached.
  const host = requestHost(headers)?.split(":")[0].toLowerCase();
  if (
    !slug &&
    read &&
    !request.headers.has("rsc") &&
    !request.nextUrl.searchParams.has("_rsc") &&
    request.nextUrl.pathname === "/" &&
    host === publicRootDomain()
  ) {
    response.headers.set("Cache-Tag", "komanda-directory");
    response.headers.set("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
