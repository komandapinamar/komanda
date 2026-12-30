import { legacyMedia } from "@/features/catalog/infrastructure/public-media";

export async function GET(_request: Request, route: { params: Promise<{ tenantId: string; filename: string }> }) {
  const { tenantId, filename } = await route.params;
  return legacyMedia(tenantId, filename);
}
