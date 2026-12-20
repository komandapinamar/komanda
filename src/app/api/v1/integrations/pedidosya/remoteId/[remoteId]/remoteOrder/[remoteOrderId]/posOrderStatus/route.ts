import { handlePlugin } from "@/features/pedidosya/web/plugin";

type Route = { params: Promise<{ remoteId: string; remoteOrderId: string }> };

export async function PUT(request: Request, route: Route) {
  return handlePlugin(request, { type: "status", ...(await route.params) });
}
