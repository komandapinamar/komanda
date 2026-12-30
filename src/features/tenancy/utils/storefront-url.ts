export type StorefrontUrlOptions = {
  host?: string | null;
  protocol?: string | null;
  /** Configured public root domain. Server components pass it down so client
   * code never reads environment variables. */
  rootDomain?: string | null;
};

export function buildStorefrontUrl(
  slug: string,
  options?: StorefrontUrlOptions,
): string {
  const rawHost = options?.host?.split(",")[0]?.trim() || "";
  const [hostWithoutPort, port] = rawHost.split(":");
  const portSuffix = port ? `:${port}` : "";
  const rootDomain =
    options?.rootDomain?.trim().toLowerCase() ||
    hostWithoutPort.toLowerCase() ||
    "localhost";

  const isLocal =
    rootDomain === "localhost" ||
    rootDomain.endsWith(".localhost") ||
    hostWithoutPort === "localhost" ||
    hostWithoutPort === "127.0.0.1";

  if (isLocal) {
    const proto = options?.protocol?.replace(/:$/, "") || "http";
    return `${proto}://${slug}.localhost${portSuffix}`;
  }

  const proto = options?.protocol?.replace(/:$/, "") || "https";
  return `${proto}://${slug}.${rootDomain}`;
}

// Business QR codes and directory links use the same publication rule.
export function storefrontEntryUrl(origin: string, hasMenu: boolean) {
  return hasMenu ? new URL("/order", origin).href : origin;
}

export function buildPublicDirectoryUrl(options?: {
  host?: string | null;
  protocol?: string | null;
  tenantSlug?: string | null;
}): string {
  const rawHost =
    options?.host?.split(",")[0]?.trim() ||
    (typeof window !== "undefined" ? window.location.host : "");
  const rawProto =
    options?.protocol ||
    (typeof window !== "undefined" ? window.location.protocol : "");
  if (!rawHost) return "/";

  const [hostWithoutPort, port] = rawHost.split(":");
  const portSuffix = port ? `:${port}` : "";
  const proto = rawProto.replace(/:$/, "") || "http";

  if (
    hostWithoutPort === "localhost" ||
    hostWithoutPort === "127.0.0.1" ||
    hostWithoutPort.endsWith(".localhost")
  ) {
    return `${proto}://localhost${portSuffix}/`;
  }

  if (
    options?.tenantSlug &&
    hostWithoutPort.startsWith(`${options.tenantSlug}.`)
  ) {
    const rootHost = hostWithoutPort.slice(options.tenantSlug.length + 1);
    return `${proto}://${rootHost}${portSuffix}/`;
  }

  const parts = hostWithoutPort.split(".");
  if (parts.length >= 3) {
    return `${proto}://${parts.slice(1).join(".")}${portSuffix}/`;
  }

  return "/";
}
