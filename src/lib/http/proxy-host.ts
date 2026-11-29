const ORIGINAL_HOST_HEADER = "x-komanda-original-host";
const PROXY_SECRET_HEADER = "x-komanda-proxy-secret";

function firstValue(value: string | null) {
  return value?.split(",")[0]?.trim().toLowerCase() || null;
}

/**
 * Host the browser used, forwarded by the Cloudflare Worker that fronts tenant
 * subdomains (`*.kda.ar`). Only trusted when it carries the shared secret,
 * because the app also answers on the apex domain where any client could set
 * request headers.
 */
export function trustedProxyHost(headers: Headers): string | null {
  const secret = process.env.KOMANDA_PROXY_SECRET?.trim();
  if (!secret) return null;
  if (headers.get(PROXY_SECRET_HEADER)?.trim() !== secret) return null;
  const host = firstValue(headers.get(ORIGINAL_HOST_HEADER));
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/.test(host)) return null;
  return host;
}

/**
 * Host the current request was addressed to. Forwarded headers can contain
 * several comma-separated values when more than one proxy is involved; the
 * first one is the browser-facing host.
 */
export function requestHost(headers: Headers): string | null {
  return (
    trustedProxyHost(headers) ??
    firstValue(headers.get("x-forwarded-host")) ??
    firstValue(headers.get("host"))
  );
}
