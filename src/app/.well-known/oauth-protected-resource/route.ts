import { resourceMetadata } from "@/features/agent/domain/oauth";

export function GET() {
  return Response.json(resourceMetadata());
}
