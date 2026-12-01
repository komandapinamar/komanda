import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  finishGoogle,
  readGoogleCookie,
  startGoogle,
} from "@/features/identity/web/google-oauth";

describe("Backoffice Google OAuth", () => {
  beforeEach(() => {
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "https://app.example.com");
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("binds the authorization request to the flow cookie with state, nonce and PKCE", async () => {
    const { url, cookie } = await startGoogle();
    const flow = await readGoogleCookie("flow", cookie);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://app.example.com/api/v1/auth/google/callback",
    );
    expect(url.searchParams.get("state")).toBe(flow.state);
    expect(url.searchParams.get("nonce")).toBe(flow.nonce);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(String(flow.verifier)).digest("base64url"),
    );
    await expect(readGoogleCookie("link", cookie)).rejects.toThrow();
  });

  it("rejects an unrelated callback before contacting Google", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const { cookie } = await startGoogle();
    await expect(
      finishGoogle(new URLSearchParams({ code: "test-code", state: "other-flow" }), cookie),
    ).rejects.toThrow("Invalid OAuth return");
    expect(fetch).not.toHaveBeenCalled();
  });
});
