import { json } from "@/features/agent/web/http";
import { manual } from "@/features/agent/web/utcp";

export function GET() {
  return json(manual());
}
