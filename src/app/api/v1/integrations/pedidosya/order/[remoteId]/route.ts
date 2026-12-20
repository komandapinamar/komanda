import { handlePlugin } from "@/features/pedidosya/web/plugin";

type Route = { params: Promise<{ remoteId: string }> };

export async function POST(request: Request, route: Route) {
  return handlePlugin(request, { type: "dispatch", ...(await route.params) });
}
