import { handlePlugin } from "@/features/pedidosya/web/plugin";

type Route = { params: Promise<{ remoteId: string; requestId: string }> };

export async function POST(request: Request, route: Route) {
  return handlePlugin(request, { type: "catalog", ...(await route.params) });
}
