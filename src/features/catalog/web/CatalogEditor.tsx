"use client";

import Image from "next/image";
import { useCallback, FormEvent, useEffect, useMemo, useState } from "react";
import { arrayMove, SortableContext, rectSortingStrategy, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CatalogOrdering, SortableEntry } from "./CatalogOrdering";
import { useRouter } from "next/navigation";
import { RiArrowLeftLine, RiTableLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { CatalogImportRow } from "@/features/catalog/domain/catalog-import";
import styles from "./CatalogLayout.module.css";
import { ProductSheet, type SheetPatch } from "./ProductSheet";
import { CatalogSnackbar } from "./CatalogSnackbar";
import { CatalogImportPanel } from "./CatalogImportPanel";
import {
  catalogFetch,
  catalogHeaders,
  CatalogRequestError,
  normalizeMoneyInput,
} from "@/features/catalog/web/catalog-client";

import type { Props, Item, Category } from "./catalog-editor-types";
export type { Props } from "./catalog-editor-types";
import { ItemModal } from "./ItemModal";
import { AddonPanel } from "./AddonPanel";
import { ComboPanel } from "./ComboPanel";
import { inputClass } from "./catalog-form";

const catalogActionButton = "bg-button-primary button-press-motion inline-flex h-9 cursor-pointer items-center justify-center rounded-2lg px-4 text-body-medium text-text-white shadow-xs focus-visible:ring-2 focus-visible:ring-white/50 disabled:cursor-not-allowed disabled:opacity-50";

export function CatalogEditor({
  tenantId,
  initialCategories,
  initialItems,
  initialAddonGroups = [],
  initialCombos = [],
  isReadOnly = false,
  preset = "gastronomy",
}: Props) {
  const isExpress = preset === "express_retail";
  const [categories, setCategories] = useState(initialCategories);
  const [items, setItems] = useState(initialItems);
  const router = useRouter();
  const [groups, setGroups] = useState(initialAddonGroups);
  const [combos, setCombos] = useState(initialCombos);
  const [tab, setTab] = useState<"menu" | "addons" | "combos">("menu");
  const [categoryId, setCategoryId] = useState(
    initialCategories.find((c) => c.status === "active")?.id ??
      initialCategories[0]?.id ??
      "",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [newCategory, setNewCategory] = useState("");

  const [ordering, setOrdering] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pending, setPending] = useState(0);
  const [batchPublishing, setPublishing] = useState(false);
  const publishing = batchPublishing || ordering;
  const dismiss = useCallback(() => setMessage(null), []);
  async function mutate<T>(url: string, init?: RequestInit) {
    setPending(n => n + 1);
    try { return await catalogFetch<T>(url, init); }
    finally { setPending(n => n - 1); }
  }

  async function saveFields(item: Item, patch: Partial<SheetPatch>) {
    if (isReadOnly) return;
    try {
      if (patch.price !== undefined) {
        const price = normalizeMoneyInput(patch.price);
        if (!price) throw new Error("Ingresá un precio válido.");
        patch = { ...patch, price };
      }
      const saved = await mutate<Item>(`/api/v1/tenants/${tenantId}/catalog/items/${item.id}`, {
        method: "PATCH", headers: catalogHeaders(item.version), body: JSON.stringify({ ...patch, version: item.version }),
      });
      updateItem({ ...item, ...saved });
      setMessage("Producto actualizado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo guardar el producto.");
    }
  }

  const visibleItems = useMemo(
    () =>
      items.filter(
        (item) => item.categoryId === categoryId && item.status !== "archived",
      ),
    [items, categoryId],
  );
  const activeCategories = categories.filter(
    (category) => category.status !== "archived",
  );
  const selectedCategory = activeCategories.find((category) => category.id === categoryId);
  const draftItems = visibleItems.filter((item) => item.status === "draft");

  async function reorder(kind: "category" | "item", from: string, to: string) {
    if (isReadOnly || publishing || pending) return;
    const list = kind === "category" ? activeCategories : visibleItems;
    const start = list.findIndex(row => row.id === from);
    const end = list.findIndex(row => row.id === to);
    if (start < 0 || end < 0 || start === end) return;
    const entries = arrayMove<{ id: string; version: number }>(list, start, end)
      .map(({ id, version }) => ({ id, version }));
    type Position = { id: string; version: number; sortOrder: number };
    function apply(positions: Position[]) {
      const order = new Map(positions.map(row => [row.id, row]));
      function ordered<T extends Item | Category>(current: T[]) {
        const affected = current.filter(row => order.has(row.id))
          .map(row => ({ ...row, ...order.get(row.id)! }))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        let index = 0;
        return current.map(row => order.has(row.id) ? affected[index++] : row);
      }
      if (kind === "category") setCategories(ordered);
      else setItems(ordered);
    }

    setOrdering(true);
    apply(entries.map((row, sortOrder) => ({ ...row, sortOrder })));
    try {
      const result = await mutate<{ data: Position[] }>(`/api/v1/tenants/${tenantId}/catalog/reorder`, {
        method: "POST", headers: catalogHeaders(),
        body: JSON.stringify({ entries, categoryId: kind === "item" ? categoryId : undefined }),
      });
      apply(result.data);
      setMessage("Orden guardado.");
    } catch (error) {
      if (kind === "category") setCategories(categories);
      else setItems(items);
      await reloadCatalog();
      setMessage(error instanceof Error ? error.message : "No se pudo guardar el orden.");
    } finally {
      setOrdering(false);
    }
  }

  function openItemModal(item: Item | null) {
    setEditing(item);
    setItemModalOpen(true);
  }

  useEffect(() => {
    function selectLinkedProduct() {
      const hash = window.location.hash;
      if (!hash.startsWith("#producto-")) return;
      const item = initialItems.find(entry => entry.id === hash.slice("#producto-".length));
      if (!item) return;
      setCategoryId(item.categoryId);
      setTab("menu");
    }
    const frame = requestAnimationFrame(selectLinkedProduct);
    window.addEventListener("hashchange", selectLinkedProduct);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", selectLinkedProduct);
    };
  }, [initialItems]);

  useEffect(() => {
    const hash = window.location.hash;
    if (tab !== "menu" || !hash.startsWith("#producto-")) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: "nearest" });
  }, [categoryId, tab]);

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    if (!newCategory.trim()) return;
    try {
      const category = await mutate<Category>(
        `/api/v1/tenants/${tenantId}/catalog/categories`,
        {
          method: "POST",
          headers: catalogHeaders(),
          body: JSON.stringify({
            name: newCategory,
            status: "draft",
            sortOrder: categories.length,
          }),
        },
      );
      setCategories((current) => [...current, category]);
      setCategoryId(category.id);
      setNewCategory("");
      setMessage(
        "Categoría creada como borrador. Agregá productos para subir todo junto.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo crear la categoría.",
      );
    }
  }

  async function publishCategory(category: Category) {
    const updated = await mutate<Category>(
      `/api/v1/tenants/${tenantId}/catalog/categories/${category.id}`,
      {
        method: "PATCH",
        headers: catalogHeaders(category.version),
        body: JSON.stringify({ status: "active" }),
      },
    );
    setCategories((current) =>
      current.map((entry) => (entry.id === updated.id ? updated : entry)),
    );
  }

  async function categoryAction(
    category: Category,
    action: "publish" | "archive",
  ) {
    try {
      if (action === "archive") {
        const categoryItems = items.filter(
          (entry) =>
            entry.categoryId === category.id && entry.status !== "archived",
        );
        for (const entry of categoryItems) {
          await mutate<Item>(
            `/api/v1/tenants/${tenantId}/catalog/items/${entry.id}`,
            {
              method: "PATCH",
              headers: catalogHeaders(entry.version),
              body: JSON.stringify({ status: "archived" }),
            },
          );
        }
        const categoryCombos = combos.filter(
          (entry) =>
            entry.categoryId === category.id && entry.status !== "archived",
        );
        for (const entry of categoryCombos) {
          await mutate<null>(
            `/api/v1/tenants/${tenantId}/catalog/combos/${entry.id}`,
            {
              method: "DELETE",
              headers: { "If-Match": String(entry.version) },
            },
          );
        }
        await mutate<null>(
          `/api/v1/tenants/${tenantId}/catalog/categories/${category.id}`,
          {
            method: "DELETE",
            headers: { "If-Match": String(category.version) },
          },
        );
        setItems((current) =>
          current.filter((entry) => entry.categoryId !== category.id),
        );
        setCombos((current) =>
          current.filter((entry) => entry.categoryId !== category.id),
        );
        setCategories((current) =>
          current.filter((item) => item.id !== category.id),
        );
      } else {
        await publishCategory(category);
      }
      if (action === "archive" && categoryId === category.id)
        setCategoryId(
          activeCategories.find((item) => item.id !== category.id)?.id ?? "",
        );
      setMessage(
        action === "publish" ? "Categoría publicada." : "Categoría borrada.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar la categoría.",
      );
    }
  }

  async function changeItemStatus(item: Item, status: "active" | "unavailable" | "archived") {
    const updated = await mutate<Item>(
      `/api/v1/tenants/${tenantId}/catalog/items/${item.id}`,
      {
        method: "PATCH",
        headers: catalogHeaders(item.version),
        body: JSON.stringify({ status }),
      },
    );
    setItems((current) =>
      status === "archived"
        ? current.filter((entry) => entry.id !== item.id)
        : current.map((entry) =>
            entry.id === updated.id ? { ...entry, ...updated } : entry,
          ),
    );
    return updated;
  }

  async function reloadCatalog() {
    try {
      const [latestItems, latestCategories] = await Promise.all([
        mutate<{ data: Item[] }>(`/api/v1/tenants/${tenantId}/catalog/items`),
        mutate<{ data: Category[] }>(`/api/v1/tenants/${tenantId}/catalog/categories`),
      ]);
      setItems(latestItems.data);
      setCategories(latestCategories.data);
    } catch {
      // Preserve the original, actionable conflict message if refresh fails.
    }
  }

  async function itemAction(
    item: Item,
    action: "publish" | "pause" | "archive",
  ) {
    try {
      const updated = await changeItemStatus(
        item,
        action === "publish" ? "active" : action === "pause" ? "unavailable" : "archived",
      );
      setMessage(
        action === "publish"
          ? "Producto publicado."
          : action === "pause"
            ? "Producto pausado."
            : "Producto borrado.",
      );
      if ((item.status === "active") !== (updated.status === "active") && !items.some(entry => entry.id !== item.id && entry.status === "active")) {
        router.refresh();
      }
    } catch (error) {
      if (error instanceof CatalogRequestError && error.status === 409) {
        await reloadCatalog();
      }
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar el producto.",
      );
    }
  }

  async function publishAll() {
    if (isReadOnly || publishing || pending || !selectedCategory || !draftItems.length) return;
    setPublishing(true);
    setMessage(null);
    try {
      const needsCategory = selectedCategory.status === "draft";
      if (needsCategory) await publishCategory(selectedCategory);

      let published = 0;
      let firstFailure: string | undefined;
      let hasConflict = false;
      for (const item of draftItems) {
        try {
          await changeItemStatus(item, "active");
          published++;
        } catch (error) {
          hasConflict ||= error instanceof CatalogRequestError && error.status === 409;
          firstFailure ??= error instanceof Error ? error.message : "No se pudo publicar el producto.";
        }
      }
      if (hasConflict) await reloadCatalog();
      if (published > 0 && !items.some((item) => item.status === "active")) router.refresh();

      const summary = `${needsCategory ? "Categoría publicada. " : ""}Productos publicados: ${published} de ${draftItems.length}.`;
      setMessage(firstFailure ? `${summary} ${firstFailure}` : summary);
    } catch (error) {
      if (error instanceof CatalogRequestError && error.status === 409) await reloadCatalog();
      setMessage(error instanceof Error ? error.message : "No se pudo publicar la categoría.");
    } finally {
      setPublishing(false);
    }
  }

  function updateItem(item: Item) {
    setItems((current) =>
      current.some((entry) => entry.id === item.id && entry.categoryId === item.categoryId)
        ? current.map((entry) => (entry.id === item.id ? item : entry))
        : [...current.filter(entry => entry.id !== item.id), item],
    );
    if (item.status === "active" && !items.some((entry) => entry.status === "active")) {
      router.refresh();
    }
  }

  async function importRows(rows: CatalogImportRow[]) {
    const result = await mutate<{ categories: Category[]; items: Item[]; skipped: number }>(
      `/api/v1/tenants/${tenantId}/catalog/import`,
      { method: "POST", headers: catalogHeaders(), body: JSON.stringify({ rows }) },
    );
    setCategories((current) => [...current, ...result.categories]);
    setItems((current) => [...current, ...result.items]);
    if (result.items[0]) {
      setCategoryId(result.items[0].categoryId);
      setTab("menu");
    }
    return { imported: result.items.length, skipped: result.skipped };
  }

  return (
    <div id="cargar-productos" className={`${styles.workspace} scroll-mt-6`}>
      <CatalogSnackbar message={message} pending={pending > 0 || publishing} dismiss={dismiss} />
      {!sheet && !isExpress ? (
        <nav
          className="inline-flex flex-wrap gap-1 rounded-2lg bg-background-secondary-default p-1 shadow-card"
          aria-label="Secciones del catálogo"
        >
          {(
            [
              ["menu", "Menú"],
              ["addons", "Adicionales"],
              ["combos", "Combos"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={`cursor-pointer rounded-md px-4 py-1.5 text-body-medium transition ${
                tab === value
                  ? "bg-button-primary text-text-white shadow-xs"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      ) : null}

      {!sheet && tab === "menu" ? (
        <CatalogOrdering onMove={reorder} onTransfer={(id, target) => {
          const item = visibleItems.find(row => row.id === id);
          if (item && item.categoryId !== target && !publishing && !pending) {
            void saveFields(item, { categoryId: target });
          }
        }}>
        <section className={styles.panels}>
          <aside className="liquid-glass-card h-fit rounded-3xl p-5" data-business-tour-area="Categorías" data-business-tour-description="Creá una categoría para organizar los productos que vas a vender.">
            <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h2 className="text-sm font-medium text-[#f4f3f1]">Categorías</h2>
              <span className="rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-0.5 text-xs text-[#c2c2cc] tabular-nums">
                {activeCategories.length}
              </span>
            </div>
            <div className="space-y-1">
              <SortableContext items={activeCategories} strategy={verticalListSortingStrategy}>
              {activeCategories.map((category) => (
                <SortableEntry key={category.id} kind="category" entry={category}
                  readOnly={isReadOnly} disabled={publishing || pending > 0}
                  className={`group flex items-center gap-2 rounded-2xl px-3 py-1.5 ${
                    categoryId === category.id ? "border border-white/15 bg-white/[0.08]" : "hover:bg-white/[0.04]"
                  }`}
                >
                  <button
                     type="button"
                     disabled={publishing}
                     onClick={() => setCategoryId(category.id)}
                    className="min-w-0 flex-1 truncate text-left text-xs font-medium text-[#f4f3f1]"
                  >
                    {category.name}
                  </button>
                  {category.status === "draft" && !isReadOnly ? (
                    <button
                       type="button"
                       disabled={publishing}
                       title="Publicar categoría"
                      onClick={() => void categoryAction(category, "publish")}
                      className="text-[11px] font-medium text-emerald-400 cursor-pointer hover:underline"
                    >
                      Publicar
                    </button>
                  ) : null}
                  {!isReadOnly ? (
                    <button
                       type="button"
                       disabled={publishing}
                       title="Eliminar categoría"
                      aria-label={`Eliminar categoría ${category.name}`}
                      onClick={() => void categoryAction(category, "archive")}
                      className="text-[11px] font-medium text-red-400 transition hover:text-red-300 cursor-pointer"
                    >
                      Borrar
                    </button>
                  ) : null}
                </SortableEntry>
              ))}
              </SortableContext>
            </div>
            {!isReadOnly ? (
              <form
                onSubmit={createCategory}
                className="mt-4 space-y-2.5 border-t border-white/[0.08] pt-4"
              >
                <input
                  value={newCategory}
                  onChange={(event) => setNewCategory(event.target.value)}
                  placeholder="Nueva categoría"
                  className={inputClass}
                />
                 <button disabled={publishing} className="inline-flex h-9 w-full items-center justify-center rounded-full bg-[#f4f3f1] px-4 text-xs font-medium text-[#141416] transition hover:bg-white disabled:opacity-50">
                  Agregar categoría
                </button>
              </form>
            ) : null}
          </aside>
          <div className="liquid-prism-ring liquid-glass-card min-w-0 rounded-3xl p-6 sm:p-7" data-business-tour-area="Productos" data-business-tour-description="Elegí una categoría para cargar un producto, asignarle un precio y publicarlo.">
            <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div>
                <h2 className="mt-1 text-xl font-medium tracking-tight text-[#f4f3f1]">
                   {selectedCategory?.name ?? "Seleccioná una categoría"}
                </h2>
              </div>
               {!isReadOnly && selectedCategory ? (
                 <div className="flex flex-wrap gap-2">
                   <button
                     type="button"
                     disabled={publishing}
                     onClick={() => openItemModal(null)}
                     className={catalogActionButton}
                   >
                     + Nuevo producto
                   </button>
                   {draftItems.length > 0 || publishing ? (
                     <button
                       type="button"
                       disabled={publishing || pending > 0}
                       onClick={() => void publishAll()}
                       className={catalogActionButton}
                     >
                       {publishing ? "Publicando…" : "Subir todo"}
                     </button>
                   ) : null}
                 </div>
              ) : null}
            </header>
            {!isReadOnly && (visibleItems.length > 1 || activeCategories.length > 1) && (
              <p className="mb-3 text-xs text-text-secondary">
                Arrastrá para ordenar. También podés soltar un producto en otra categoría.
              </p>
            )}
            {visibleItems.length ? (
              <div className={styles.cards}>
                <SortableContext items={visibleItems} strategy={rectSortingStrategy}>
                {visibleItems.map((item) => (
                  <SortableEntry key={item.id} kind="item" entry={item}
                    readOnly={isReadOnly} disabled={publishing || pending > 0}
                    className="scroll-mt-4 overflow-hidden rounded-2xl border border-white/12 bg-[#101013]/90"
                  >
                    <div className="relative h-40 bg-[#18181c]">
                      {item.imageUrl ? (
                        <Image
                          fill
                          unoptimized
                          src={item.imageUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-4xl text-[#9b9ba4]">
                          {isExpress ? (
                            <svg
                              className="h-12 w-12 text-[#9b9ba4]"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={1.5}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
                              />
                            </svg>
                          ) : (
                            "🍽"
                          )}
                        </div>
                      )}
                      {item.videoUrl ? (
                        <span className="absolute bottom-2 left-2 rounded-full border border-white/15 bg-black/75 px-2.5 py-0.5 text-[11px] font-medium text-[#f4f3f1]">
                          Video
                        </span>
                      ) : null}
                    </div>
                    <div className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-medium text-[#f4f3f1]">{item.name}</h3>
                            {item.itemType === "weighted" ? (
                              <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-amber-300">
                                Balanza {item.barcode ? `• PLU ${item.barcode}` : ""}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-base font-medium text-[#f4f3f1] tabular-nums">
                            ${item.price}
                            {item.itemType === "weighted" ? (
                              <span className="ml-1 text-xs font-normal text-[#c2c2cc]">
                                / kg ref.
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>
                      {item.description ? (
                        <p className="line-clamp-2 text-xs text-[#c2c2cc]">
                          {item.description}
                        </p>
                      ) : null}
                      {isExpress && item.trackStock ? (
                        <p className="text-xs text-[#c2c2cc]">
                          Stock: {item.stockQuantity ?? 0}
                        </p>
                      ) : null}
                      {!isReadOnly ? (
                        <div className="flex flex-wrap gap-3 border-t border-white/[0.08] pt-3 text-xs font-medium">
                          <button
                             type="button"
                             disabled={publishing}
                             onClick={() => openItemModal(item)}
                            className="text-[#f4f3f1] hover:underline"
                          >
                            Editar
                          </button>
                          {item.status === "draft" ||
                          item.status === "unavailable" ? (
                            <button
                               type="button"
                               disabled={publishing}
                               onClick={() => void itemAction(item, "publish")}
                              className="text-emerald-400 hover:underline"
                            >
                              Publicar
                            </button>
                          ) : (
                            <button
                               type="button"
                               disabled={publishing}
                               onClick={() => void itemAction(item, "pause")}
                              className="text-amber-300 hover:underline"
                            >
                              Pausar
                            </button>
                          )}
                          <button
                             type="button"
                             disabled={publishing}
                             onClick={() => void itemAction(item, "archive")}
                            className="text-red-400 hover:underline"
                          >
                            Borrar
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </SortableEntry>
                ))}
                </SortableContext>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-white/15 bg-[#101013]/90 p-10 text-center">
                <p className="text-sm font-medium text-[#f4f3f1]">
                  Todavía no hay productos en esta categoría.
                </p>
                <p className="mt-1 text-xs text-[#c2c2cc]">
                  Creá el primero y agregale una imagen para que el menú sea más
                  atractivo.
                </p>
              </div>
            )}
          </div>
        </section>
        </CatalogOrdering>
      ) : null}
      {!sheet && tab === "addons" ? (
        <AddonPanel
          mutate={mutate}
          tenantId={tenantId}
          groups={groups}
          setGroups={setGroups}
          readOnly={isReadOnly}
          onMessage={setMessage}
        />
      ) : null}
      {!sheet && tab === "combos" ? (
        <ComboPanel
          mutate={mutate}
          tenantId={tenantId}
          combos={combos}
          setCombos={setCombos}
          categories={activeCategories}
          items={items.filter((item) => item.status !== "archived")}
          groups={groups}
          readOnly={isReadOnly}
          onMessage={setMessage}
        />
      ) : null}
      {sheet && <ProductSheet items={items.filter(i => i.status !== "archived")} categories={activeCategories} save={saveFields} readOnly={isReadOnly} />}
      <footer className={`${styles.actions} liquid-glass-card rounded-2xl`} aria-label="Herramientas del catálogo">
        <span className="mr-auto text-body-medium">Herramientas del catálogo</span>
        {!isReadOnly && <CatalogImportPanel notify={setMessage} importRows={importRows} />}
        <Button variant="secondary" leadingIcon={sheet ? RiArrowLeftLine : RiTableLine} aria-pressed={sheet} onClick={() => {
          setSheet(!sheet);
          document.getElementById("cargar-productos")?.scrollIntoView({ block: "start" });
        }}>
          {sheet ? "Volver al catálogo" : "Editar en planilla"}
        </Button>
      </footer>
      {!isReadOnly ? (
        <ItemModal
          open={itemModalOpen}
          mutate={mutate}
          tenantId={tenantId}
          item={editing}
          categories={activeCategories}
          groups={groups}
          isExpress={isExpress}
          onClose={() => setItemModalOpen(false)}
          defaultCategoryId={categoryId}
          onSaved={(item) => {
            updateItem(item);
            setItemModalOpen(false);
            setMessage(
              editing
                ? "Producto actualizado."
                : "Producto creado como borrador.",
            );
          }}
        />
      ) : null}
    </div>
  );
}
