import { describe, expect, it } from "vitest";
import { addonGroupInputSchema, addonGroupPatchSchema } from "@/features/catalog/domain/catalog.rules";
import { addonGroupChanges, emptyOption } from "@/features/catalog/web/addon-group-form";
import type { AddonGroup } from "@/features/catalog/web/catalog-editor-types";

const group: AddonGroup = {
  id: "salsas", name: "Salsas", version: 2, status: "active",
  minSelected: 0, maxSelected: 1,
  options: [
    { ...emptyOption("original"), name: "Alioli", priceDelta: "0.00" },
    { ...emptyOption("second"), name: "Barbacoa", priceDelta: "200.00", description: "Ahumada", status: "unavailable" },
  ],
};

describe("catalog add-on groups", () => {
  it("creates multiple named options in their displayed order with individual prices", () => {
    const rows = [
      { ...emptyOption("a"), name: " Alioli " },
      { ...emptyOption("b"), name: "Mostaza", description: " Con miel ", priceDelta: "150,50" },
    ];
    const changes = addonGroupChanges(null, " Salsas ", 0, 2, rows);
    expect(addonGroupInputSchema.parse(changes)).toMatchObject({
      name: "Salsas", minSelected: 0, maxSelected: 2,
      options: [
        { name: "Alioli", priceDelta: "0.00", description: null, sortOrder: 0 },
        { name: "Mostaza", priceDelta: "150.50", description: "Con miel", sortOrder: 1 },
      ],
    });
  });

  it("does not replace stored option IDs when changing only the selection limit", () => {
    expect(addonGroupChanges(group, group.name, 0, 2, group.options))
      .toEqual({ name: group.name, minSelected: 0, maxSelected: 2 });
  });

  it("retains unavailable options when adding another sauce", () => {
    const changes = addonGroupChanges(group, group.name, 0, 2, [
      ...group.options, { ...emptyOption("new"), name: "Kétchup" },
    ]);
    expect(addonGroupPatchSchema.parse({ ...changes, version: group.version }).options).toMatchObject([
      { name: "Alioli", status: "active" },
      { name: "Barbacoa", status: "unavailable", description: "Ahumada", priceDelta: "200.00" },
      { name: "Kétchup", status: "active", sortOrder: 2 },
    ]);
  });

  it("persists a photo-only edit, retains other photos and allows removing one", () => {
    const photo = "91e18918-93c8-46d5-9fc5-2af34c18183a";
    const options = group.options.map(option => ({ ...option, imageAssetId: photo }));
    const added = addonGroupChanges(group, group.name, 0, 1, options);
    expect(addonGroupPatchSchema.parse({ ...added, version: group.version }).options?.[0].imageAssetId).toBe(photo);
    const removed = addonGroupChanges({ ...group, options }, group.name, 0, 1,
      [{ ...options[0], imageAssetId: null }, options[1]]);
    expect(removed.options?.map(row => row.imageAssetId)).toEqual([null, photo]);
  });

  it("rejects an impossible minimum and identifies an invalid option before saving", () => {
    expect(() => addonGroupChanges(group, group.name, 2, 2, group.options)).toThrow("mínimo");
    const bad = { ...emptyOption("bad"), name: "Picante", priceDelta: "-100" };
    expect(() => addonGroupChanges(group, group.name, 0, 2, [...group.options, bad])).toThrow("precio de la opción 3");
  });
});
