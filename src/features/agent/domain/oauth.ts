import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { publicBaseUrl } from "@/lib/config/public-site";
import { scopes } from "./permissions";

export const clientId = "komanda-chatgpt";
export const chatgptMetadataUrl = "https://chatgpt.com/oauth/client.json";
export const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
export const resource = () => new URL("/mcp", publicBaseUrl()).href;
export const issuer = () => new URL(publicBaseUrl()).origin;
export const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
export const credential = (id: string) => id + "." + randomBytes(32).toString("base64url");
export const accessLifetime = 3600;

const base = {
  client_id: z.enum([clientId, chatgptMetadataUrl]),
  resource: z.string().refine((value) => value === resource()),
};
const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
export const authorization = z.object({
  ...base,
  redirect_uri: z.literal(redirectUri),
  response_type: z.literal("code"),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().min(1).max(2048),
  scope: z.string().max(256).optional(),
});
export type Authorization = z.infer<typeof authorization>;

export function requestedScopes(input: Authorization) {
  if (!input.scope) return scopes;
  const requested = input.scope.split(" ");
  return scopes.filter((scope) => requested.includes(scope));
}

export const tokenRequest = z.discriminatedUnion("grant_type", [
  z.object({
    ...base,
    grant_type: z.literal("authorization_code"),
    code: z.string(),
    redirect_uri: z.literal(redirectUri),
    code_verifier: verifier,
  }),
  z.object({ ...base, grant_type: z.literal("refresh_token"), refresh_token: z.string() }),
]);
export type TokenRequest = z.infer<typeof tokenRequest>;

export function authorizationMetadata() {
  return {
    issuer: issuer(),
    authorization_endpoint: issuer() + "/oauth/authorize",
    token_endpoint: issuer() + "/oauth/token",
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: scopes,
  };
}

export function resourceMetadata() {
  return { resource: resource(), authorization_servers: [issuer()], scopes_supported: scopes };
}
