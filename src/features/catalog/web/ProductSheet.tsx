import { useState, type FormEvent } from "react";
import type { Category, Item } from "./catalog-editor-types";

export type SheetPatch = Pick<Item, "name" | "price" | "categoryId">;

type SheetProps = {
  items: Item[];
  categories: Category[];
  save: (item: Item, patch: SheetPatch) => Promise<void>;
  readOnly: boolean;
};

function ProductRow({ item, categories, save, readOnly }: Omit<SheetProps, "items"> & { item: Item }) {
  const [draft, setDraft] = useState<SheetPatch>({
    name: item.name,
    price: item.price,
    categoryId: item.categoryId,
  });
  const [saving, setSaving] = useState(false);
  const disabled = saving || readOnly;
  const changed = draft.name !== item.name || draft.price !== item.price || draft.categoryId !== item.categoryId;
  const formId = `product-row-${item.id}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || !changed) return;
    setSaving(true);
    try {
      await save(item, draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr className="border-t border-white/10 focus-within:bg-white/5">
      <td><input form={formId} required aria-label={`Nombre de ${item.name}`} disabled={disabled}
        value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></td>
      <td><input form={formId} required aria-label={`Precio de ${item.name}`} disabled={disabled}
        inputMode="decimal" value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value })} /></td>
      <td><select form={formId} aria-label={`Categoría de ${item.name}`} disabled={disabled}
        value={draft.categoryId} onChange={event => setDraft({ ...draft, categoryId: event.target.value })}>
        {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select></td>
      <td><form id={formId} onSubmit={submit}>
        <button disabled={disabled || !changed} className="rounded-lg px-3 py-1.5 font-medium enabled:bg-white/10 disabled:opacity-40">
          {saving ? "Guardando…" : "Guardar"}
        </button>
      </form></td>
    </tr>
  );
}

export function ProductSheet({ items, ...props }: SheetProps) {
  return (
    <div className="overflow-x-auto rounded-xl border border-white/15">
      <table className="w-full min-w-[34rem] text-left text-sm [&_td]:p-1.5 [&_th]:px-3 [&_th]:py-2 [&_input]:w-full [&_input]:min-w-0 [&_input]:rounded-md [&_input]:p-1.5 [&_select]:w-full [&_select]:rounded-md [&_select]:bg-[#202124] [&_select]:p-1.5">
        <caption className="p-3 text-left text-text-secondary">Guardá cada fila con Enter o Guardar.</caption>
        <thead className="bg-white/5"><tr><th>Producto</th><th>Precio</th><th>Categoría</th><th>Acción</th></tr></thead>
        <tbody>{items.map(item => (
          <ProductRow key={`${item.id}:${item.version}`} item={item} {...props} />
        ))}</tbody>
      </table>
    </div>
  );
}
