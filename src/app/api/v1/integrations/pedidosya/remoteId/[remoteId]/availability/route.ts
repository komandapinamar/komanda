import { handlePlugin } from "@/features/pedidosya/web/plugin";

type Route = { params: Promise<{ remoteId: string }> };

export async function PUT(request: Request, route: Route) {
  return handlePlugin(request, { type: "availability", ...(await route.params) });
}
