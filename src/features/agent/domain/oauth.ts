import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { publicBaseUrl } from "@/lib/config/public-site";
import { scopes } from "./permissions";

export const resource = () => new URL("/utcp", publicBaseUrl()).href;
export const issuer = () => new URL(publicBaseUrl()).origin;
export const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
export const credential = (id: string) => id + "." + randomBytes(32).toString("base64url");
export const accessLifetime = 3600;

// Registration belongs to the deployment. Never discover a client or redirect
// from the request, and never normalize the URI before the exact comparison.
export function registeredClient() {
  const id = process.env.KOMANDA_UTCP_CLIENT_ID?.trim();
  const redirectUri = process.env.KOMANDA_UTCP_REDIRECT_URI?.trim();
  if (!id || !/^[A-Za-z0-9._~-]{1,128}$/.test(id) || !redirectUri) return null;
  if (!/^https?:\/\/[^\s\\#]+$/.test(redirectUri) || !URL.canParse(redirectUri)) return null;
  const url = new URL(redirectUri);
  if (url.username || url.password) return null;
  if (url.protocol !== "https:" && !["127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  if (["code", "error", "iss", "state"].some((key) => url.searchParams.has(key))) return null;
  return { id, redirectUri };
}

const base = {
  client_id: z.string().refine((value) => value === registeredClient()?.id),
  resource: z.string().refine((value) => value === resource()),
};
const redirect = z.string().refine((value) => value === registeredClient()?.redirectUri);
const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
export const authorization = z.object({
  ...base,
  redirect_uri: redirect,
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
    redirect_uri: redirect,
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
