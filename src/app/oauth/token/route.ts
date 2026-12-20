import { exchange } from "@/features/agent/application/grants";
import { tokenRequest } from "@/features/agent/domain/oauth";
import { formBody, json } from "@/features/agent/web/http";

export async function POST(request: Request) {
  const form = await formBody(request);
  const parsed = tokenRequest.safeParse(form && Object.fromEntries(form));
  if (!parsed.success) return json({ error: "invalid_request" }, 400);
  try {
    const tokens = await exchange(parsed.data);
    return tokens ? json(tokens) : json({ error: "invalid_grant" }, 400);
  } catch {
    return json({ error: "server_error" }, 500);
  }
}
