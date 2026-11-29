import { afterEach, describe, expect, it, vi } from "vitest";
import { requestHost, trustedProxyHost } from "@/lib/http/proxy-host";

function headers(values: Record<string, string>) {
  return new Headers(values);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("trustedProxyHost", () => {
  it("is ignored when no proxy secret is configured", () => {
    const value = headers({
      "x-komanda-original-host": "refill.kda.ar",
      "x-komanda-proxy-secret": "anything",
    });
    expect(trustedProxyHost(value)).toBeNull();
  });

  it("requires the shared secret before trusting the original host", () => {
    vi.stubEnv("KOMANDA_PROXY_SECRET", "s3cret");
    expect(
      trustedProxyHost(
        headers({
          "x-komanda-original-host": "refill.kda.ar",
          "x-komanda-proxy-secret": "wrong",
        }),
      ),
    ).toBeNull();
    expect(
      trustedProxyHost(
        headers({
          "x-komanda-original-host": "refill.kda.ar",
          "x-komanda-proxy-secret": "s3cret",
        }),
      ),
    ).toBe("refill.kda.ar");
  });

  it("rejects malformed hosts", () => {
    vi.stubEnv("KOMANDA_PROXY_SECRET", "s3cret");
    expect(
      trustedProxyHost(
        headers({
          "x-komanda-original-host": "refill.kda.ar/admin?x=1",
          "x-komanda-proxy-secret": "s3cret",
        }),
      ),
    ).toBeNull();
  });
});

describe("requestHost", () => {
  it("prefers the trusted proxy host over Railway's rewritten forwarded host", () => {
    vi.stubEnv("KOMANDA_PROXY_SECRET", "s3cret");
    const value = headers({
      "x-komanda-original-host": "refill.kda.ar",
      "x-komanda-proxy-secret": "s3cret",
      "x-forwarded-host": "komanda-production.up.railway.app",
      host: "komanda-production.up.railway.app",
    });
    expect(requestHost(value)).toBe("refill.kda.ar");
  });

  it("uses the first forwarded value when several proxies append hosts", () => {
    expect(
      requestHost(
        headers({
          "x-forwarded-host": "refill.kda.ar, komanda-production.up.railway.app",
          host: "komanda-production.up.railway.app",
        }),
      ),
    ).toBe("refill.kda.ar");
  });

  it("falls back to the Host header", () => {
    expect(requestHost(headers({ host: "kda.ar:443" }))).toBe("kda.ar:443");
  });
});
