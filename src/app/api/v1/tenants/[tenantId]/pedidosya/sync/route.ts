import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { syncVendor, VendorSyncConflict } from "@/features/pedidosya/application/vendor-sync";
import { TenantSettingsService } from "@/features/tenancy/application/tenant-settings.service";
import {
  settingsVersionFromRequest,
  tenantSettingsErrorResponse,
} from "@/features/tenancy/web/tenant-settings-http";
import { requireOwnerOrAdmin } from "@/lib/authorization/role-guard";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type Route = { params: Promise<{ tenantId: string }> };

export async function POST(request: Request, route: Route) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    requireOwnerOrAdmin(context);
    await syncVendor(context, settingsVersionFromRequest(request));
    const settings = await new TenantSettingsService().get(context);
    return Response.json(settings.pedidosYaChannel, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof VendorSyncConflict) return new Response(null, { status: 409 });
    return tenantSettingsErrorResponse(error, correlationId);
  }
}
