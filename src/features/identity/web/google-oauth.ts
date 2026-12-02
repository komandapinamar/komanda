import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { publicBaseUrl } from "@/lib/config/public-site";
import { sessionCookieOptions } from "./session-cookie";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const callback = () => new URL("/api/v1/auth/google/callback", publicBaseUrl()).href;
const random = () => randomBytes(32).toString("base64url");
const flow = z.object({ state: z.string(), nonce: z.string(), verifier: z.string() });
export const googleLink = z.object({ subject: z.string(), userId: z.string().uuid() });

function credentials() {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Google OAuth unavailable");
  return { id, secret };
}

export function googleCookie(kind: "flow" | "link") {
  const options = { ...sessionCookieOptions(), maxAge: 600 };
  const name = `${options.secure ? "__Host-" : ""}komanda_google_${kind}`;
  return { name, options };
}

export function signGoogleCookie(kind: "flow" | "link", data: Record<string, string>) {
  return new SignJWT(data).setProtectedHeader({ alg: "HS256" }).setAudience(`google:${kind}`)
    .setExpirationTime("10m").sign(new TextEncoder().encode(credentials().secret));
}

export async function readGoogleCookie(kind: "flow" | "link", value?: string) {
  if (!value) throw new Error("Missing Google cookie");
  const { payload } = await jwtVerify(value, new TextEncoder().encode(credentials().secret), {
    audience: `google:${kind}`, algorithms: ["HS256"],
  });
  return payload;
}

export async function startGoogle() {
  const data = { state: random(), nonce: random(), verifier: random() };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: credentials().id, redirect_uri: callback(), response_type: "code",
    scope: "openid email", prompt: "select_account", state: data.state, nonce: data.nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(data.verifier).digest("base64url"),
  }).toString();
  return { url, cookie: await signGoogleCookie("flow", data) };
}

export async function finishGoogle(params: URLSearchParams, cookie?: string) {
  const data = flow.parse(await readGoogleCookie("flow", cookie));
  const code = params.get("code");
  if (!code || params.get("state") !== data.state) throw new Error("Invalid OAuth return");
  const { id, secret } = credentials();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: id, client_secret: secret, code, code_verifier: data.verifier,
      grant_type: "authorization_code", redirect_uri: callback(),
    }),
  });
  if (!response.ok) throw new Error("Google exchange failed");
  const { id_token } = z.object({ id_token: z.string() }).parse(await response.json());
  const { payload } = await jwtVerify(id_token, keys, {
    algorithms: ["RS256"], audience: id, issuer: ["accounts.google.com", "https://accounts.google.com"],
    requiredClaims: ["exp", "iat", "sub"],
  });
  if (payload.nonce !== data.nonce || payload.email_verified !== true ||
      (payload.azp !== undefined && payload.azp !== id)) throw new Error("Invalid Google identity");
  return {
    subject: z.string().min(1).max(255).parse(payload.sub),
    email: z.string().email().max(320).parse(payload.email).toLowerCase(),
  };
}
