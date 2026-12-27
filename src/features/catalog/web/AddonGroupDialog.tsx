import { useRef, useState, type FormEvent } from "react";
import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { IconButton } from "@/components/base/buttons/icon-button";
import { maxAddonOptions } from "../domain/catalog.rules";
import { addonGroupChanges, emptyOption, selectionSummary } from "./addon-group-form";
import type { AddonGroup, AddonOption } from "./catalog-editor-types";
import { CatalogDialog } from "./CatalogDialog";
import { MediaUploader, inputClass } from "./catalog-form";

const fieldClass = "flex min-w-0 flex-col gap-1.5 text-body-2-medium text-text-primary";

type Props = {
  tenantId: string;
  group: AddonGroup | null;
  append: boolean;
  onClose: () => void;
  onSave: (changes: ReturnType<typeof addonGroupChanges>) => Promise<void>;
};

export function AddonGroupDialog({ tenantId, group, append, onClose, onSave }: Props) {
  const [rows, setRows] = useState(() => {
    const existing = group?.options ?? [];
    return append || !existing.length ? [...existing, emptyOption("new-0")] : existing;
  });
  const nextId = useRef(1);
  const [minimum, setMinimum] = useState(group?.minSelected ?? 0);
  const [limit, setLimit] = useState<number | null>(
    !group || (group.minSelected === 0 && group.maxSelected === group.options.length)
      ? null : group.maxSelected,
  );
  const maximum = Math.min(limit ?? rows.length, rows.length);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const busy = saving || uploading;
  const [error, setError] = useState<string | null>(null);

  function updateRow(id: string, patch: Partial<AddonOption>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...patch } : row));
  }

  function removeRow(id: string) {
    const count = rows.length - 1;
    setRows(rows.filter(row => row.id !== id));
    setMinimum(Math.min(minimum, count));
    if (limit !== null) setLimit(Math.min(limit, count));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const name = String(new FormData(event.currentTarget).get("groupName") ?? "");
    setError(null);
    try {
      const changes = addonGroupChanges(group, name, minimum, maximum, rows);
      setSaving(true);
      await onSave(changes);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el grupo.");
      setSaving(false);
    }
  }

  return (
    <CatalogDialog
      wide
      title={group ? `Editar ${group.name}` : "Nuevo grupo"}
      submitLabel={uploading ? "Subiendo foto…" : saving ? "Guardando…" : group ? "Guardar cambios" : "Crear grupo"}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={submit}
    >
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <label className={`${fieldClass} col-span-2 sm:col-span-1`}>
          Nombre del grupo
          <input required name="groupName" maxLength={120} defaultValue={group?.name} placeholder="Ej. Salsas" className={inputClass} />
        </label>
        <label className={fieldClass}>
          Mínimo
          <select className={inputClass} value={minimum} onChange={event => setMinimum(Number(event.target.value))}>
            {Array.from({ length: maximum + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className={fieldClass}>
          Máximo
          <select className={inputClass} value={limit ?? "all"} onChange={event => {
            const next = event.target.value === "all" ? null : Number(event.target.value);
            setLimit(next);
            setMinimum(Math.min(minimum, next ?? rows.length));
          }}>
            <option value="all">Todas ({rows.length})</option>
            {rows.map((row, index) => <option key={row.id} value={index + 1}>{index + 1}</option>)}
          </select>
        </label>
        <p aria-live="polite" className="col-span-full text-body-2-regular text-neutral-400">
          {selectionSummary(minimum, maximum)} por producto.
        </p>
      </fieldset>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <legend className="mb-2 text-body-medium">Opciones <span className="text-xs text-neutral-400">· Foto opcional</span></legend>
        {rows.map((row, index) => (
          <div key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-t border-separator-border pt-3">
            <MediaUploader
              kind="image"
              tenantId={tenantId}
              thumbnailLabel={row.name.trim() || `opción ${index + 1}`}
              value={{ assetId: row.imageAssetId ?? null, publicUrl: row.imageUrl ?? null }}
              onChange={image => updateRow(row.id, { imageAssetId: image.assetId, imageUrl: image.publicUrl })}
              onBusyChange={setUploading}
              disabled={busy}
            />
            <div className="grid min-w-0 grid-cols-1 gap-2 min-[400px]:grid-cols-[minmax(0,1fr)_6rem] sm:grid-cols-[1fr_1.25fr_7rem]">
              <label className={fieldClass}>
                Opción {index + 1}
                <input
                  required
                  maxLength={120}
                  autoFocus={index === rows.length - 1 && (append || index >= (group?.options.length ?? 1))}
                  value={row.name}
                  onChange={event => updateRow(row.id, { name: event.target.value })}
                  placeholder="Nombre"
                  className={inputClass}
                />
              </label>
              <label className={`${fieldClass} col-span-full min-[400px]:row-start-2 sm:col-span-1 sm:row-auto`}>
                Descripción
                <input
                  maxLength={500}
                  value={row.description ?? ""}
                  onChange={event => updateRow(row.id, { description: event.target.value })}
                  placeholder="Opcional"
                  className={inputClass}
                />
              </label>
              <label className={fieldClass}>
                Precio extra
                <input
                  required
                  inputMode="decimal"
                  value={row.priceDelta}
                  onChange={event => updateRow(row.id, { priceDelta: event.target.value })}
                  className={`${inputClass} tabular-nums`}
                />
              </label>
            </div>
            <IconButton
              icon={RiDeleteBinLine}
              aria-label={`Quitar opción ${index + 1}`}
              disabled={rows.length === 1}
              onClick={() => removeRow(row.id)}
              className="mb-0.5 hover:text-status-rose-text"
            />
          </div>
        ))}
        <Button
          variant="secondary"
          leadingIcon={RiAddLine}
          disabled={rows.length >= maxAddonOptions}
          onClick={() => setRows([...rows, emptyOption(`new-${nextId.current++}`)])}
        >
          Agregar opción
        </Button>
      </fieldset>
    </CatalogDialog>
  );
}
