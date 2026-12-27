import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { publicOwnerNotice } from "@/features/tenancy/application/public-owner";
import { PublicDirectoryView } from "@/features/directory/web/PublicDirectoryView";

const shop = { id: "aab01234-1234-4234-8234-123456789abc", name: "café Sur" };
const variable = "KOMANDA_PUBLIC_OWNER_AAB01234_1234_4234_8234_123456789ABC";

describe("public owner notice", () => {
  it("requires a nonempty name explicitly configured for the resolved ID", () => {
    vi.stubEnv(variable, "  ");
    expect(publicOwnerNotice(shop)).toBeUndefined();
    vi.stubEnv(variable, "  EMPRESA EJEMPLO  ");
    expect(publicOwnerNotice(shop)).toBe("Titular de Café Sur: EMPRESA EJEMPLO");
    expect(publicOwnerNotice({ ...shop, id: "different" })).toBeUndefined();
  });

  it("renders the notice only in the corresponding public directory card", () => {
    vi.stubEnv(variable, "EMPRESA EJEMPLO");
    const tenants = [shop, { id: "different", name: "Otro local" }].map((tenant, i) => ({
      ...tenant,
      slug: `local-${i}`,
      ownerNotice: publicOwnerNotice(tenant),
      storefrontUrl: `https://local-${i}.example.org/order`,
      currency: "ARS",
      locationName: null,
      locationAddress: null,
      lat: -37,
      lng: -57,
      mapQuery: "-37,-57",
      categoriesCount: 1,
      contactPhone: null,
      openingHours: {},
    }));
    const html = renderToStaticMarkup(createElement(PublicDirectoryView, { tenants }));
    const cards = html.match(/<article\b[\s\S]*?<\/article>/g);
    expect(cards).toHaveLength(2);
    expect(cards?.[0]).toContain("Titular de Café Sur: EMPRESA EJEMPLO");
    expect(cards?.[1]).not.toContain("EMPRESA EJEMPLO");
  });
});
