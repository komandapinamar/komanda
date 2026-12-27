import type { AddonGroup, AddonOption } from "./catalog-editor-types";
import { normalizeMoneyInput } from "./catalog-client";

export function emptyOption(id: string): AddonOption {
  return { id, name: "", description: "", priceDelta: "0", status: "active" };
}

export function selectionSummary(min: number, max: number) {
  if (max === 0) return "Sin opciones disponibles";
  const count = max === 1 ? "1 opción" : `${max} opciones`;
  if (min === 0) return `Opcional · Hasta ${count}`;
  if (min === max) return `Obligatorio · Elegir ${count}`;
  return `Obligatorio · Entre ${min} y ${count}`;
}

export function addonGroupChanges(
  group: AddonGroup | null,
  name: string,
  minSelected: number,
  maxSelected: number,
  rows: AddonOption[],
) {
  if (!name.trim()) throw new Error("Ingresá el nombre del grupo.");
  const options = rows.map((row, index) => {
    if (!row.name.trim()) throw new Error(`Ingresá el nombre de la opción ${index + 1}.`);
    const priceDelta = normalizeMoneyInput(row.priceDelta);
    if (!priceDelta) throw new Error(`Revisá el precio de la opción ${index + 1}.`);
    return {
      name: row.name.trim(),
      description: row.description?.trim() || null,
      imageAssetId: row.imageAssetId ?? null,
      priceDelta,
      status: row.status === "unavailable" ? "unavailable" : "active",
      sortOrder: index,
    };
  });
  if (minSelected > options.filter(option => option.status === "active").length) {
    throw new Error("El mínimo supera la cantidad de opciones disponibles.");
  }
  const changed = !group || group.options.length !== options.length || options.some((option, index) => {
    const original = group.options[index];
    return option.name !== original.name || option.description !== (original.description?.trim() || null)
      || option.imageAssetId !== (original.imageAssetId ?? null)
      || option.priceDelta !== original.priceDelta || option.status !== original.status;
  });
  return { name: name.trim(), minSelected, maxSelected, ...(changed ? { options } : {}) };
}
