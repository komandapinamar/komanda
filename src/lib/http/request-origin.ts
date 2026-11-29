import { publicBaseUrl } from "@/lib/config/public-site";
import { trustedProxyHost } from "@/lib/http/proxy-host";
import { isProductionEnvironment } from "@/lib/config/environment";

function firstForwardedValue(value: string | null) {
  return value?.split(",")[0]?.trim() || null;
}

function isLoopbackHost(host: string) {
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * Origin the browser used to reach a route handler.
 *
 * Next.js builds `request.url` against `http://localhost` when the request is
 * not served with `experimental.trustHostHeader`, so redirects built from it
 * send production users to localhost (the Mercado Pago OAuth callback was
 * affected). Prefer the real URL/host headers and fall back to the canonical
 * public origin when the proxy hides the original host.
 */
export function publicOriginFromRequest(request: Request): string {
  const headers = request.headers;
  const trustedHost = trustedProxyHost(headers);
  if (trustedHost) {
    const forwardedProto = firstForwardedValue(headers.get("x-forwarded-proto"));
    const protocol = forwardedProto === "http" ? "http" : "https";
    return `${protocol}://${trustedHost}`;
  }
  const forwardedHost = firstForwardedValue(headers.get("x-forwarded-host"));
  const host = forwardedHost ?? firstForwardedValue(headers.get("host"));

  let requestOrigin: string | null = null;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    requestOrigin = null;
  }

  // Absolute, public URL: Next already resolved the real origin (or the caller
  // built the request with it, as the tests do).
  if (requestOrigin && !isLoopbackHost(new URL(requestOrigin).host)) {
    return requestOrigin;
  }

  if (host) {
    const forwardedProto = firstForwardedValue(headers.get("x-forwarded-proto"));
    const protocol =
      forwardedProto === "http" || forwardedProto === "https"
        ? forwardedProto
        : isLoopbackHost(host)
          ? "http"
          : "https";
    return `${protocol}://${host}`;
  }

  // Inside Docker/Caddy Next only knows `http://localhost`. Production must
  // never redirect users there, so fall back to the configured public origin.
  if (!isProductionEnvironment() && requestOrigin) {
    return requestOrigin;
  }
  return publicBaseUrl();
}
