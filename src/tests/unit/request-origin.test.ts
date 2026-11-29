import { afterEach, describe, expect, it, vi } from "vitest";
import { publicOriginFromRequest } from "@/lib/http/request-origin";

function callbackRequest(headers: Record<string, string> = {}) {
  return new Request(
    "http://localhost/api/v1/integrations/mercadopago/oauth/callback?code=1&state=2",
    { headers },
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("publicOriginFromRequest", () => {
  it("uses the forwarded host and protocol instead of Next's internal localhost URL", () => {
    const request = callbackRequest({
      host: "app.komanda.app",
      "x-forwarded-proto": "https",
    });

    expect(publicOriginFromRequest(request)).toBe("https://app.komanda.app");
  });

  it("prefers x-forwarded-host when a proxy rewrites the host header", () => {
    const request = callbackRequest({
      host: "web:3000",
      "x-forwarded-host": "app-staging.komanda.app",
      "x-forwarded-proto": "https",
    });

    expect(publicOriginFromRequest(request)).toBe(
      "https://app-staging.komanda.app",
    );
  });

  it("keeps the local origin during development", () => {
    const request = new Request(
      "http://localhost:3333/api/v1/integrations/mercadopago/oauth/callback",
      { headers: { host: "localhost:3333" } },
    );

    expect(publicOriginFromRequest(request)).toBe("http://localhost:3333");
  });

  it("honours an absolute public request URL", () => {
    const request = new Request(
      "https://app.komanda.app/api/v1/integrations/mercadopago/oauth/callback",
    );

    expect(publicOriginFromRequest(request)).toBe("https://app.komanda.app");
  });


  it("uses the trusted tenant proxy host when the shared secret matches", () => {
    vi.stubEnv("KOMANDA_PROXY_SECRET", "s3cret");

    const request = callbackRequest({
      "x-komanda-original-host": "refill.kda.ar",
      "x-komanda-proxy-secret": "s3cret",
      "x-forwarded-host": "komanda-production.up.railway.app",
      "x-forwarded-proto": "https",
    });

    expect(publicOriginFromRequest(request)).toBe("https://refill.kda.ar");
  });

  it("falls back to the canonical public origin in production without a host", () => {
    vi.stubEnv("KOMANDA_ENV", "prod");
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "https://kda.ar");

    expect(publicOriginFromRequest(callbackRequest())).toBe("https://kda.ar");
  });
});
