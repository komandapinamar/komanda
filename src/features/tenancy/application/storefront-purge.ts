import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, or } from "drizzle-orm";
import { tenants } from "@/db/schema";
import { withPlatformServiceTransaction } from "@/db/tenant-transaction";
import { mediaTag } from "@/features/catalog/domain/published-media";
import { emitMetric } from "@/lib/observability/metrics";

function purgeConfig() {
  const zone = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const token = process.env.CLOUDFLARE_CACHE_PURGE_TOKEN?.trim();
  return zone && token ? { zone, token } : null;
}

export async function purgeStorefrontTags(ids: string[]) {
  const config = purgeConfig();
  if (!config || !ids.length) return false;
  let success = false;
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(config.zone)}/purge_cache`,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + config.token, "Content-Type": "application/json" },
        body: JSON.stringify({ tags: ["komanda-directory", ...ids.map(mediaTag)] }),
        redirect: "error",
        signal: AbortSignal.timeout(2500),
      },
    );
    success = response.ok && (await response.json()).success === true;
  } catch {
    // Leave the request pending. Do not export remote error bodies or headers.
  }
  emitMetric("storefront.purge", { count: ids.length, result: success ? "ok" : "failed" });
  return success;
}

export async function flushStorefrontPurges() {
  if (!purgeConfig()) return;
  const context = { serviceId: "storefront-purge", correlationId: randomUUID() };
  const pending = await withPlatformServiceTransaction(context, (tx) =>
    tx.select({ id: tenants.id, token: tenants.storefrontPurgeToken }).from(tenants)
      .where(isNotNull(tenants.storefrontPurgeToken)).orderBy(asc(tenants.id)).limit(24),
  );
  if (!(await purgeStorefrontTags(pending.map(({ id }) => id)))) return;

  // A simultaneous edit replaces the token. Acknowledge only what was sent.
  await withPlatformServiceTransaction(context, (tx) =>
    tx.update(tenants).set({ storefrontPurgeToken: null }).where(or(...pending.map(({ id, token }) =>
      and(eq(tenants.id, id), eq(tenants.storefrontPurgeToken, token!)),
    ))),
  );
}
