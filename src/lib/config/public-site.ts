const FALLBACK_PUBLIC_SITE_URL = "https://kda.ar";

function normalizeOrigin(value: string): string {
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  return withProtocol.replace(/\/+$/, "");
}

/**
 * Canonical public origin of the application, shared by Mercado Pago
 * back_urls/webhooks, email links, tenant subdomains and problem type URIs.
 *
 * `KOMANDA_PUBLIC_BASE_URL` is the single source of truth. It is read at
 * runtime (not inlined at build) so the same Docker image works on staging and
 * production; client code receives it as a prop instead of reading env vars.
 */
export function publicBaseUrl(): string {
  const configured = process.env.KOMANDA_PUBLIC_BASE_URL?.trim();
  if (configured) return normalizeOrigin(configured);
  return FALLBACK_PUBLIC_SITE_URL;
}

/**
 * Root domain used to compose storefront URLs as `<slug>.<rootDomain>` and to
 * resolve tenant subdomains in the proxy. The menu slug is a subdomain label,
 * so this is the bare host of the public URL — never a path or port.
 */
export function publicRootDomain(): string {
  try {
    return new URL(publicBaseUrl()).hostname.toLowerCase();
  } catch {
    return "localhost";
  }
}
