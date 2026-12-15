import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

function request(url: string, host: string, method = "GET") {
  return new NextRequest(url, { method, headers: { host } });
}

describe("proxy directory cache headers", () => {
  it("marks the root-domain directory as publicly cacheable at the edge", () => {
    const response = proxy(request("https://kda.ar/", "kda.ar"));
    expect(response.headers.get("cache-control")).toBe(
      "public, s-maxage=300, stale-while-revalidate=600",
    );
  });

  it("never caches tenant storefront responses", () => {
    const response = proxy(request("https://refill.kda.ar/", "refill.kda.ar"));
    expect(response.headers.get("cache-control")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-komanda-tenant-slug")).toBe("refill");
  });

  it("only caches the directory path, not other public pages", () => {
    expect(proxy(request("https://kda.ar/about", "kda.ar")).headers.get("cache-control")).toBeNull();
    expect(proxy(request("https://kda.ar/login", "kda.ar")).headers.get("cache-control")).toBeNull();
  });

  it("does not cache non-GET requests", () => {
    const response = proxy(request("https://kda.ar/", "kda.ar", "POST"));
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("leaves local development uncached", () => {
    const response = proxy(request("http://localhost:3000/", "localhost:3000"));
    expect(response.headers.get("cache-control")).toBeNull();
  });
});