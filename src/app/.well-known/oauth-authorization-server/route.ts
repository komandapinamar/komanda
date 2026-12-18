import { authorizationMetadata } from "@/features/agent/domain/oauth";

export function GET() {
  return Response.json(authorizationMetadata());
}
