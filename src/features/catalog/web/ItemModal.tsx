import { type FormEvent, useState } from "react";
import type { Item, Category, AddonGroup, MediaValue } from "./catalog-editor-types";
import { catalogHeaders, normalizeMoneyInput, type catalogFetch } from "./catalog-client";
import { inputClass, MediaUploader } from "./catalog-form";
import dynamic from "next/dynamic";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import styles from "./CatalogLayout.module.css";

const ProductBarcodeScanner = dynamic(
  () => import("./ProductBarcodeScanner").then((module) => module.ProductBarcodeScanner),
);
type ItemModalProps = {
  mutate: typeof catalogFetch;
  tenantId: string;
  item: Item | null;
  categories: Category[];
  groups: AddonGroup[];
  isExpress: boolean;
  onClose: () => void;
  defaultCategoryId: string;
  onSaved: (item: Item) => void;
};

export function ItemModal({ open, ...props }: ItemModalProps & { open: boolean }) {
  const [saving, setSaving] = useState(false);
  const title = props.item ? "Editar producto" : "Nuevo producto";

  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
      isDismissable={!saving}
      isKeyboardDismissDisabled={saving}
      className={`${styles.itemOverlay} fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-6`}
    >
      <Modal className={`${styles.itemModal} w-full max-w-3xl overflow-hidden rounded-t-3xl border border-white/12 bg-[#181818] shadow-2xl sm:rounded-3xl`}>
        <Dialog className="outline-none">
          <ItemForm {...props} title={title} saving={saving} setSaving={setSaving} />
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

function ItemForm({
  mutate,
  tenantId,
  item,
  categories,
  groups,
  isExpress,
  onClose,
  defaultCategoryId,
  onSaved,
  title,
  saving,
  setSaving,
}: ItemModalProps & { title: string; saving: boolean; setSaving: (saving: boolean) => void }) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(item?.price ?? "");
  const [selectedCategory, setSelectedCategory] = useState(
    item?.categoryId ?? defaultCategoryId,
  );
  const [image, setImage] = useState<MediaValue>({
    assetId: item?.imageAssetId ?? null,
    publicUrl: item?.imageUrl ?? null,
  });
  const [video, setVideo] = useState<MediaValue>({
    assetId: item?.videoAssetId ?? null,
    publicUrl: item?.videoUrl ?? null,
  });
  const [selectedGroups, setSelectedGroups] = useState(
    item?.addonGroupIds ?? [],
  );
  const [itemType, setItemType] = useState<"unit" | "weighted">(
    item?.itemType ?? "unit",
  );
  const [trackStock, setTrackStock] = useState(item?.trackStock ?? false);
  const [stock, setStock] = useState(String(item?.stockQuantity ?? 0));
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [error, setError] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || imageBusy || videoBusy) return;
    const normalizedPrice = normalizeMoneyInput(price);
    if (!normalizedPrice) {
      setError("Ingresá un precio válido, por ejemplo 3500 o 3500,50.");
      return;
    }
    const rawDigits = barcode.trim().replace(/\D/g, "");
    const normalizedPlu = /^(2[0-9])\d{11}$/.test(rawDigits)
      ? rawDigits.slice(2, 7)
      : rawDigits
        ? rawDigits.slice(-5).padStart(5, "0")
        : "";
    if (isExpress && itemType === "weighted" && !/^(?!00000)\d{5}$/.test(normalizedPlu)) {
      setError("Ingresá un Código PLU numérico válido de hasta 5 dígitos (ej. 00123).");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const normalizedBarcode = isExpress
        ? itemType === "weighted"
          ? normalizedPlu
          : barcode.trim() || null
        : null;
      const body = {
        categoryId: selectedCategory,
        name,
        description: description.trim() || null,
        price: normalizedPrice,
        currency: "ARS",
        itemType: isExpress ? itemType : "unit",
        imageAssetId: image.assetId,
        videoAssetId: video.assetId,
        barcode: normalizedBarcode,
        isGeneric: false,
        genericIcon: null,
        trackStock: isExpress && itemType === "unit" && trackStock,
        stockQuantity:
          isExpress && itemType === "unit" && trackStock
            ? Number(stock) || 0
            : 0,
        status: item?.status ?? "draft",
        addonGroupIds: isExpress ? [] : selectedGroups,
        ...(item ? { version: item.version } : {}),
      };
      const saved = await mutate<Item>(
        item
          ? `/api/v1/tenants/${tenantId}/catalog/items/${item.id}`
          : `/api/v1/tenants/${tenantId}/catalog/items`,
        {
          method: item ? "PATCH" : "POST",
          headers: item ? catalogHeaders(item.version) : catalogHeaders(),
          body: JSON.stringify(body),
        },
      );
      onSaved({
        ...saved,
        imageUrl: image.publicUrl,
        videoUrl: video.publicUrl,
        addonGroupIds: selectedGroups,
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo guardar el producto.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
      <form onSubmit={save} className="flex max-h-[95dvh] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 bg-[#1f1f1f] px-4 py-4 sm:px-6">
          <div>
            <Heading slot="title" className="text-xl font-semibold tracking-tight text-[#f4f3f1]">
              {title}
            </Heading>
            <p className="mt-1 text-sm text-[#c2c2cc]">
              {item ? "Actualizá los datos del catálogo." : "Cargá los datos y guardá el producto como borrador."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="button-press-motion inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-white/5 text-xl text-[#c2c2cc] hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-40"
            aria-label="Cerrar"
          >
            ×
          </button>
        </header>
        <div className="grid min-h-0 gap-6 overflow-y-auto overscroll-contain px-4 py-6 sm:px-6 md:grid-cols-2">
          <div className="space-y-4">
            <label className="block text-xs font-medium text-[#c2c2cc]">
              Nombre
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                className={`${inputClass} mt-1.5`}
              />
            </label>
            <label className="block text-xs font-medium text-[#c2c2cc]">
              Descripción
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                className={`${inputClass} mt-1.5`}
                placeholder="Contale al cliente qué incluye"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-[#c2c2cc]">
                Precio
                <input
                  required
                  inputMode="decimal"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  className={`${inputClass} mt-1.5`}
                  placeholder="$1000"
                />
              </label>
              <label className="block text-xs font-medium text-[#c2c2cc]">
                Categoría
                <select
                  value={selectedCategory}
                  onChange={(event) => setSelectedCategory(event.target.value)}
                  className={`${inputClass} mt-1.5`}
                >
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {isExpress ? (
              <>
                <label className="block text-xs font-medium text-[#c2c2cc]">
                  Tipo de producto
                  <select
                    value={itemType}
                    onChange={(event) =>
                      setItemType(event.target.value as "unit" | "weighted")
                    }
                    className={`${inputClass} mt-1.5`}
                  >
                    <option value="unit">Unidad (código de barras estándar)</option>
                    <option value="weighted">Balanza (PLU 5 dígitos)</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#c2c2cc]">
                  {itemType === "weighted"
                    ? "Código PLU (5 dígitos, ej. 00123)"
                    : "Código de barras"}
                  <input
                    value={barcode}
                    onChange={(event) => setBarcode(event.target.value)}
                    className={`${inputClass} mt-1.5`}
                    placeholder={
                      itemType === "weighted" ? "Ej: 00123" : "Opcional"
                    }
                  />
                </label>
                <ProductBarcodeScanner key={itemType} itemType={itemType} onCode={setBarcode} />
                {itemType === "unit" ? (
                  <>
                    <label className="flex items-center gap-2 text-xs text-[#d4d4dc]">
                      <input
                        type="checkbox"
                        checked={trackStock}
                        onChange={(event) => setTrackStock(event.target.checked)}
                        className="accent-[#f4f3f1]"
                      />{" "}
                      Controlar stock
                    </label>
                    {trackStock ? (
                      <label className="block text-xs font-medium text-[#c2c2cc]">
                        Stock inicial
                        <input
                          type="number"
                          min="0"
                          value={stock}
                          onChange={(event) => setStock(event.target.value)}
                          className={`${inputClass} mt-1.5`}
                        />
                      </label>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="space-y-4">
            <MediaUploader
              tenantId={tenantId}
              kind="image"
              value={image}
              onChange={setImage}
              onBusyChange={setImageBusy}
              allowBackgroundRemoval
              disabled={saving}
            />
            <MediaUploader
              tenantId={tenantId}
              kind="video"
              value={video}
              onChange={setVideo}
              onBusyChange={setVideoBusy}
              disabled={saving}
            />
            {!isExpress ? (
              <div>
                <p className="mb-2 text-xs font-medium text-[#c2c2cc]">
                  Adicionales disponibles
                </p>
                {groups.filter((group) => group.status !== "archived").length ? (
                  <div className="space-y-2 rounded-2xl border border-white/12 bg-[#101013]/90 p-3.5">
                    {groups
                      .filter((group) => group.status !== "archived")
                      .map((group) => (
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
            ) : null}
          </div>
        </div>
        <footer className="shrink-0 space-y-2 bg-[#1f1f1f] px-4 py-4 sm:px-6">
          {error ? <p role="alert" className="text-sm text-amber-300">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="button-press-motion rounded-2lg px-3 py-2 text-base font-semibold text-[#f4f3f1] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-40"
            >
              Cancelar
            </button>
            <button
              disabled={saving || imageBusy || videoBusy}
              className="bg-button-primary button-press-motion rounded-2lg px-3 py-2 text-base font-semibold text-text-white shadow-xs focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-50"
            >
              {saving ? "Guardando…" : "Guardar producto"}
            </button>
          </div>
        </footer>
      </form>
  );
}
