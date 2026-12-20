import "server-only";
import { z } from "zod";
import { isProductionEnvironment } from "@/lib/config/environment";

export const stagingOrigin = "https://integration-middleware.stg.restaurant-partners.com";
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,150}$/);
const vendorSchema = z
  .object({
    tenantId: z.string().uuid(),
    locationId: z.string().uuid(),
    remoteId: identifier,
    platformRestaurantId: identifier,
    chainCode: identifier,
    flow: z.enum(["direct", "indirect"]),
    printVia: z.enum(["pos", "agent"]).default("pos"),
    catalog: z.boolean().default(false),
    availability: z.boolean().default(false),
    platformKey: identifier.optional(),
  })
  .strict()
  .refine((v) => !v.availability || Boolean(v.platformKey));
export type Vendor = z.infer<typeof vendorSchema>;

export type Integration = {
  username: string;
  password: string;
  secret: string;
  origin: string;
  pluginUrl: string;
  environment: "staging" | "production";
  vendors: Vendor[];
};

function httpsOrigin(value: string | undefined) {
  if (!value) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value) return;
  return url.origin;
}

export function integrationConfig(env = process.env): Integration | null {
  if (!env.PEDIDOSYA_VENDORS) return null;
  try {
    const vendors = z.array(vendorSchema).min(1).parse(JSON.parse(env.PEDIDOSYA_VENDORS));
    // One active mapping per business, matching its primary location.
    for (const key of ["tenantId", "locationId", "remoteId", "platformRestaurantId"] as const) {
      if (new Set(vendors.map((v) => v[key])).size !== vendors.length) return null;
    }
    const username = env.PEDIDOSYA_USERNAME?.trim();
    const password = env.PEDIDOSYA_PASSWORD;
    const secret = env.PEDIDOSYA_SECRET;
    const pluginOrigin = httpsOrigin(env.PEDIDOSYA_PUBLIC_ORIGIN);
    const production = isProductionEnvironment();
    const origin = production ? httpsOrigin(env.PEDIDOSYA_API_ORIGIN) : stagingOrigin;
    if (!username || !password?.trim() || !secret?.trim() || !origin || !pluginOrigin) return null;
    if (production && (origin === stagingOrigin || env.PEDIDOSYA_PRODUCTION_ENABLED !== "true"))
      return null;
    return {
      vendors,
      username,
      password,
      secret,
      origin,
      pluginUrl: pluginOrigin + "/api/v1/integrations/pedidosya",
      environment: production ? "production" : "staging",
    };
  } catch {
    // Never expose the JSON or credentials in a validation error.
    return null;
  }
}

export function integrationForTenant(tenantId: string) {
  const config = integrationConfig();
  const vendor = config?.vendors.find((v) => v.tenantId === tenantId);
  return config && vendor ? { config, vendor } : undefined;
}
