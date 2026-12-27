import Image from "next/image";
import styles from "./CatalogLayout.module.css";
import { CatalogIndex } from "./CatalogIndex";
import { type FormEvent, useState, useMemo } from "react";
import type { Category, Item, Combo, AddonGroup, MediaValue } from "./catalog-editor-types";
import { catalogHeaders, normalizeMoneyInput, type catalogFetch } from "./catalog-client";
import { inputClass, MediaUploader } from "./catalog-form";

export function ComboPanel({
  mutate,
  tenantId,
  combos,
  setCombos,
  categories,
  items,
  groups,
  readOnly,
  onMessage,
}: {
  mutate: typeof catalogFetch;
  tenantId: string;
  combos: Combo[];
  setCombos: (value: Combo[]) => void;
  categories: Category[];
  items: Item[];
  groups: AddonGroup[];
  readOnly: boolean;
  onMessage: (value: string) => void;
}) {
  const [editingCombo, setEditingCombo] = useState<Combo | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [comboCategory, setComboCategory] = useState(
    categories.find((c) => c.status === "active")?.id ??
      categories[0]?.id ??
      "",
  );
  const [image, setImage] = useState<MediaValue>({
    assetId: null,
    publicUrl: null,
  });
  const [selectedQuantities, setSelectedQuantities] = useState<
    Record<string, number>
  >({});
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const busy = saving || imageBusy;

  const availableGroups = groups.filter((group) => group.status !== "archived");
  const availableItems = useMemo(
    () => items.filter((item) => item.status !== "archived"),
    [items],
  );

  function resetForm() {
    setEditingCombo(null);
    setName("");
    setDescription("");
    setPrice("");
    setComboCategory(
      categories.find((c) => c.status === "active")?.id ??
        categories[0]?.id ??
        "",
    );
    setImage({ assetId: null, publicUrl: null });
    setSelectedQuantities({});
    setSelectedGroups([]);
  }

  function startEdit(combo: Combo) {
    setEditingCombo(combo);
    setName(combo.name);
    setDescription(combo.description ?? "");
    setPrice(combo.price);
    setComboCategory(combo.categoryId || (categories[0]?.id ?? ""));
    setImage({
      assetId: combo.imageAssetId ?? null,
      publicUrl: combo.imageUrl ?? null,
    });
    const quantities: Record<string, number> = {};
    for (const line of combo.items) {
      quantities[line.itemId] = Math.max(1, line.quantity);
    }
    setSelectedQuantities(quantities);
    setSelectedGroups(combo.addonGroupIds ?? []);
  }

  function toggleItem(itemId: string, checked: boolean) {
    setSelectedQuantities((current) => {
      const next = { ...current };
      if (checked) {
        next[itemId] = next[itemId] ?? 1;
      } else {
        delete next[itemId];
      }
      return next;
    });
  }

  function changeItemQuantity(itemId: string, delta: number) {
    setSelectedQuantities((current) => {
      const currentQty = current[itemId] ?? 1;
      const nextQty = Math.max(1, Math.min(50, currentQty + delta));
      return {
        ...current,
        [itemId]: nextQty,
      };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const normalized = normalizeMoneyInput(price);
    const selectedEntries = Object.entries(selectedQuantities).filter(
      ([, qty]) => qty > 0,
    );
    if (!normalized || selectedEntries.length === 0) {
      onMessage("Un combo necesita un precio válido y al menos un producto.");
      return;
    }
    setSaving(true);
    try {
      const itemsPayload = selectedEntries.map(([itemId, quantity], sortOrder) => ({
        itemId,
        quantity,
        sortOrder,
      }));
      const enrichedLines = itemsPayload.map(({ itemId, quantity }) => ({
        itemId,
        itemName:
          items.find((item) => item.id === itemId)?.name ?? "Producto",
        quantity,
      }));

      if (editingCombo) {
        const updated = await mutate<Combo>(
          `/api/v1/tenants/${tenantId}/catalog/combos/${editingCombo.id}`,
          {
            method: "PATCH",
            headers: catalogHeaders(editingCombo.version),
            body: JSON.stringify({
              version: editingCombo.version,
              categoryId: comboCategory,
              name,
              description: description.trim() || null,
              price: normalized,
              currency: "ARS",
              imageAssetId: image.assetId,
              items: itemsPayload,
              addonGroupIds: selectedGroups,
            }),
          },
        );
        setCombos(
          combos.map((entry) =>
            entry.id === updated.id
              ? {
                  ...entry,
                  ...updated,
                  imageAssetId: image.assetId,
                  imageUrl: image.publicUrl,
                  addonGroupIds: selectedGroups,
                  items: enrichedLines,
                }
              : entry,
          ),
        );
        resetForm();
        onMessage("Combo actualizado.");
      } else {
        const created = await mutate<Combo>(
          `/api/v1/tenants/${tenantId}/catalog/combos`,
          {
            method: "POST",
            headers: catalogHeaders(),
            body: JSON.stringify({
              categoryId: comboCategory,
              name,
              description: description.trim() || null,
              price: normalized,
              currency: "ARS",
              imageAssetId: image.assetId,
              status: "draft",
              items: itemsPayload,
              addonGroupIds: selectedGroups,
            }),
          },
        );
        setCombos([
          ...combos,
          {
            ...created,
            imageAssetId: image.assetId,
            imageUrl: image.publicUrl,
            addonGroupIds: selectedGroups,
            items: enrichedLines,
          },
        ]);
        resetForm();
        onMessage("Combo creado.");
      }
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : editingCombo
            ? "No se pudo actualizar el combo."
            : "No se pudo crear el combo.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function updateComboStatus(
    combo: Combo,
    nextStatus: "active" | "unavailable",
  ) {
    setSaving(true);
    try {
      const updated = await mutate<Combo>(
        `/api/v1/tenants/${tenantId}/catalog/combos/${combo.id}`,
        {
          method: "PATCH",
          headers: catalogHeaders(combo.version),
          body: JSON.stringify({ version: combo.version, status: nextStatus }),
        },
      );
      setCombos(
        combos.map((entry) =>
          entry.id === updated.id ? { ...entry, ...updated } : entry,
        ),
      );
      if (editingCombo?.id === updated.id) {
        setEditingCombo((current) =>
          current ? { ...current, ...updated } : null,
        );
      }
      onMessage(
        nextStatus === "active"
          ? "Combo publicado."
          : "Combo pausado en el menú.",
      );
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : nextStatus === "active"
            ? "No se pudo publicar el combo."
            : "No se pudo pausar el combo.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function archiveCombo(combo: Combo) {
    setSaving(true);
    try {
      await mutate<null>(
        `/api/v1/tenants/${tenantId}/catalog/combos/${combo.id}`,
        {
          method: "DELETE",
          headers: { "If-Match": String(combo.version) },
        },
      );
      setCombos(combos.filter((entry) => entry.id !== combo.id));
      if (editingCombo?.id === combo.id) {
        resetForm();
      }
      onMessage("Combo borrado.");
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar el combo.",
      );
    } finally {
      setSaving(false);
    }
  }

  const visible = combos.filter(entry => entry.status !== "archived");
  return (
    <section className={styles.panels}>
      {!readOnly ? (
        <form
          onSubmit={save}
          className="liquid-glass-card h-fit space-y-3 rounded-3xl p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium text-[#f4f3f1]">
              {editingCombo ? "Editar combo" : "Nuevo combo"}
            </h2>
            {editingCombo ? (
              <button
                type="button"
                onClick={resetForm}
                disabled={busy}
                className="text-xs font-medium text-[#c2c2cc] underline underline-offset-2 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
            ) : null}
          </div>
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nombre del combo"
            className={inputClass}
          />
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            placeholder="Descripción opcional (ej. Ideal para compartir)"
            className={inputClass}
          />
          <input
            required
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="Precio del combo"
            className={inputClass}
          />
          <select
            required
            value={comboCategory}
            onChange={(event) => setComboCategory(event.target.value)}
            className={inputClass}
          >
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <MediaUploader
            tenantId={tenantId}
            kind="image"
            value={image}
            onChange={setImage}
            onBusyChange={setImageBusy}
            disabled={saving}
          />
          <div className="max-h-56 space-y-2 overflow-y-auto rounded-2xl border border-white/12 bg-[#101013]/90 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#c2c2cc]">
              Productos incluidos y cantidades
            </p>
            {availableItems.map((item) => {
              const qty = selectedQuantities[item.id] ?? 0;
              const isSelected = qty > 0;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 py-0.5 text-xs text-[#f4f3f1]"
                >
                  <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(event) =>
                        toggleItem(item.id, event.target.checked)
                      }
                      className="accent-[#f4f3f1]"
                    />
                    <span className="truncate">{item.name}</span>
                  </label>
                  {isSelected ? (
                    <div className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => changeItemQuantity(item.id, -1)}
                        aria-label={`Disminuir cantidad de ${item.name}`}
                        className="flex size-5 items-center justify-center rounded-full text-xs text-[#f4f3f1] hover:bg-white/10 cursor-pointer"
                      >
                        -
                      </button>
                      <span className="min-w-4 text-center text-[11px] font-medium tabular-nums">
                        {qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => changeItemQuantity(item.id, 1)}
                        aria-label={`Aumentar cantidad de ${item.name}`}
                        className="flex size-5 items-center justify-center rounded-full text-xs text-[#f4f3f1] hover:bg-white/10 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-[#c2c2cc]">
              Adicionales disponibles
            </p>
            {availableGroups.length ? (
              <div className="space-y-2 rounded-2xl border border-white/12 bg-[#101013]/90 p-3.5">
                {availableGroups.map((group) => (
                  <label
                    key={group.id}
                    className="flex items-center gap-2 text-xs text-[#f4f3f1]"
                  >
                    <input
                      type="checkbox"
                      checked={selectedGroups.includes(group.id)}
                      onChange={(event) =>
                        setSelectedGroups((current) =>
                          event.target.checked
                            ? [...current, group.id]
                            : current.filter((id) => id !== group.id),
                        )
                      }
                      className="accent-[#f4f3f1]"
                    />
                    {group.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#9b9ba4]">
                Creá grupos desde la pestaña Adicionales.
              </p>
            )}
          </div>
          <button
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center rounded-full bg-[#f4f3f1] px-4 text-xs font-medium text-[#141416] transition hover:bg-white disabled:opacity-50 cursor-pointer"
          >
            {saving
              ? "Guardando..."
              : editingCombo
                ? "Guardar cambios"
                : "Crear combo"}
          </button>
        </form>
      ) : <CatalogIndex title="Combos disponibles" entries={visible} prefix="combo" />}
      <div className="liquid-prism-ring liquid-glass-card rounded-3xl p-6 sm:p-7">
        {visible.length ? (
          <div className={styles.cards}>
            {visible.map((combo) => {
                const categoryName =
                  categories.find((cat) => cat.id === combo.categoryId)?.name ??
                  "Sin categoría";
                return (
                  <article
                    id={`combo-${combo.id}`}
                    key={combo.id}
                    className="flex flex-col justify-between rounded-2xl border border-white/12 bg-[#101013]/90 p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-medium text-[#f4f3f1]">
                              {combo.name}
                            </h3>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                                combo.status === "active"
                                  ? "border border-emerald-400/30 bg-emerald-500/15 text-emerald-300"
                                  : combo.status === "unavailable"
                                    ? "border border-amber-400/30 bg-amber-500/15 text-amber-200"
                                    : "border border-white/15 bg-white/[0.06] text-[#c2c2cc]"
                              }`}
                            >
                              {combo.status === "active"
                                ? "Publicado"
                                : combo.status === "unavailable"
                                  ? "Pausado"
                                  : "Borrador"}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#9b9ba4]">
                            Categoría: {categoryName}
                          </p>
                        </div>
                        {combo.imageUrl ? (
                          <Image
                            width={48}
                            height={48}
                            unoptimized
                            src={combo.imageUrl}
                            alt={combo.name}
                            loading="lazy"
                            decoding="async"
                            className="size-12 shrink-0 rounded-xl object-cover ring-1 ring-white/12"
                          />
                        ) : null}
                      </div>

                      <p className="mt-2 text-base font-medium text-[#f4f3f1] tabular-nums">
                        ${combo.price}
                      </p>

                      {combo.description ? (
                        <p className="mt-1.5 text-xs text-[#c2c2cc]">
                          {combo.description}
                        </p>
                      ) : null}

                      <ul className="mt-3 space-y-1 text-xs text-[#c2c2cc]">
                        {combo.items.map((line) => (
                          <li key={line.itemId}>
                            {line.quantity} × {line.itemName}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {!readOnly ? (
                      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
                        {combo.status !== "active" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void updateComboStatus(combo, "active")
                            }
                            className="rounded-full bg-[#f4f3f1] px-2.5 py-1 text-[11px] font-medium text-[#141416] disabled:opacity-50 cursor-pointer"
                          >
                            Publicar
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void updateComboStatus(combo, "unavailable")
                            }
                            className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-[#f4f3f1] transition hover:bg-white/[0.12] disabled:opacity-50 cursor-pointer"
                          >
                            Pausar
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startEdit(combo)}
                          className="text-xs font-medium text-[#f4f3f1] underline underline-offset-2 transition hover:text-white disabled:opacity-50 cursor-pointer"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Eliminar combo ${combo.name}`}
                          onClick={() => void archiveCombo(combo)}
                          className="ml-auto text-xs font-medium text-red-400 transition hover:text-red-300 disabled:opacity-50 cursor-pointer"
                        >
                          Borrar
                        </button>
                      </div>
                    ) : null}
                  </article>
                );
              })}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-white/15 bg-[#101013]/90 p-8 text-center text-xs text-[#c2c2cc]">
            Aún no hay combos.
          </p>
        )}
      </div>
    </section>
  );
}
