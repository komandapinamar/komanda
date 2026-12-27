import Image from "next/image";
import { useState } from "react";
import { RiAddLine, RiDeleteBinLine, RiEditLine } from "@remixicon/react";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { IconButton } from "@/components/base/buttons/icon-button";
import { maxAddonOptions } from "../domain/catalog.rules";
import { AddonGroupDialog } from "./AddonGroupDialog";
import { selectionSummary, type addonGroupChanges } from "./addon-group-form";
import { catalogHeaders, type catalogFetch } from "./catalog-client";
import type { AddonGroup } from "./catalog-editor-types";
import styles from "./CatalogLayout.module.css";

type Props = {
  mutate: typeof catalogFetch;
  tenantId: string;
  groups: AddonGroup[];
  setGroups: (value: AddonGroup[]) => void;
  readOnly: boolean;
  onMessage: (value: string) => void;
};

const price = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function AddonPanel({ mutate, tenantId, groups, setGroups, readOnly, onMessage }: Props) {
  const visible = groups.filter(group => group.status !== "archived");
  const [selectedId, setSelectedId] = useState(visible[0]?.id);
  const selected = visible.find(group => group.id === selectedId) ?? visible[0];
  const [dialog, setDialog] = useState<"create" | "edit" | "append" | null>(null);
  const [saving, setSaving] = useState(false);
  const endpoint = `/api/v1/tenants/${tenantId}/catalog/addon-groups`;

  async function update(group: AddonGroup, changes: { status: "active" } | ReturnType<typeof addonGroupChanges>) {
    const result = await mutate<Partial<AddonGroup>>(`${endpoint}/${group.id}`, {
      method: "PATCH",
      headers: catalogHeaders(group.version),
      body: JSON.stringify(changes),
    });
    setGroups(groups.map(entry => entry.id === group.id ? { ...entry, ...result } : entry));
  }

  async function save(changes: ReturnType<typeof addonGroupChanges>) {
    if (dialog === "create") {
      const created = await mutate<AddonGroup>(endpoint, {
        method: "POST",
        headers: catalogHeaders(),
        body: JSON.stringify({ ...changes, status: "draft", sortOrder: groups.length }),
      });
      setGroups([...groups, created]);
      setSelectedId(created.id);
      onMessage("Grupo creado como borrador.");
    } else {
      await update(selected, changes);
      onMessage("Grupo de adicionales actualizado.");
    }
  }

  async function changeStatus(group: AddonGroup, action: "publish" | "archive") {
    if (action === "archive" && !window.confirm(`¿Borrar el grupo «${group.name}» con todas sus opciones?`)) return;
    setSaving(true);
    try {
      if (action === "publish") {
        await update(group, { status: "active" });
        onMessage("Grupo de adicionales publicado.");
      } else {
        await mutate<null>(`${endpoint}/${group.id}`, {
          method: "DELETE",
          headers: { "If-Match": String(group.version) },
        });
        setGroups(groups.filter(entry => entry.id !== group.id));
        onMessage("Grupo de adicionales borrado.");
      }
    } catch (error) {
      onMessage(error instanceof Error ? error.message : "No se pudo actualizar el grupo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.panels}>
      <aside className="liquid-glass-card h-fit rounded-3xl p-5">
        <div className="mb-3 flex items-center justify-between border-b border-separator-border pb-3">
          <h2 className="text-body-medium">Grupos</h2>
          <Chip variant="caption">{visible.length}</Chip>
        </div>
        {visible.length ? (
          <div className="space-y-1">
            {visible.map(group => (
              <button
                key={group.id}
                type="button"
                aria-pressed={selected.id === group.id}
                onClick={() => setSelectedId(group.id)}
                disabled={saving}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-2lg border border-transparent px-3 py-2 text-left text-body-2-medium hover:bg-background-secondary-hover aria-pressed:border-border-button-default aria-pressed:bg-background-tertiary-default"
              >
                <span className="truncate">{group.name}</span>
                <span className="text-neutral-400 tabular-nums">{group.options.length}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-body-2-regular text-neutral-400">Todavía no hay grupos.</p>
        )}
        {!readOnly && (
          <div className="mt-4 border-t border-separator-border pt-4">
            <Button className="w-full" leadingIcon={RiAddLine} disabled={saving} onClick={() => setDialog("create")}>
              Nuevo grupo
            </Button>
          </div>
        )}
      </aside>
      <div className="liquid-glass-card min-w-0 rounded-3xl p-5 sm:p-7">
        {selected ? (
          <>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-medium tracking-tight [overflow-wrap:anywhere]">{selected.name}</h2>
                  <Chip variant="caption" color={selected.status === "active" ? "lime" : "neutral"}>
                    {selected.status === "active" ? "Publicado" : "Borrador"}
                  </Chip>
                </div>
                <p className="mt-1 text-body-2-regular text-neutral-400">
                  {selectionSummary(selected.minSelected, selected.maxSelected)}
                </p>
              </div>
              {!readOnly && (
                <Button leadingIcon={RiAddLine} disabled={saving || selected.options.length >= maxAddonOptions} onClick={() => setDialog("append")}>
                  Agregar opción
                </Button>
              )}
            </header>
            <ul className="divide-y divide-separator-border" aria-label="Opciones">
              {selected.options.map(option => (
                <li key={option.id} className="flex items-center justify-between gap-4 py-4">
                  {option.imageUrl && (
                    <Image alt="" src={option.imageUrl} width={56} height={56} unoptimized className="size-14 shrink-0 rounded-xl object-cover" loading="lazy" />
                  )}
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <p className="text-body-medium">{option.name}</p>
                    {option.description && <p className="mt-0.5 text-body-2-regular text-neutral-400">{option.description}</p>}
                    {option.status === "unavailable" && <Chip variant="caption" color="orange">No disponible</Chip>}
                  </div>
                  <span className="shrink-0 text-body-2-medium text-neutral-400 tabular-nums">
                    {Number(option.priceDelta) ? `+$${price.format(Number(option.priceDelta))}` : "Sin cargo"}
                  </span>
                </li>
              ))}
            </ul>
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2 border-t border-separator-border pt-4">
                <Button variant="secondary" leadingIcon={RiEditLine} disabled={saving} onClick={() => setDialog("edit")}>
                  Editar grupo
                </Button>
                {selected.status === "draft" && (
                  <Button disabled={saving} onClick={() => void changeStatus(selected, "publish")}>Publicar</Button>
                )}
                <IconButton icon={RiDeleteBinLine} aria-label={`Eliminar grupo ${selected.name}`}
                  disabled={saving} onClick={() => void changeStatus(selected, "archive")}
                  className="ml-auto hover:text-status-rose-text" />
              </div>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-border-button-default bg-background-full p-8 text-center">
            <h2 className="text-body-medium">Opciones para tus productos</h2>
            <p className="mx-auto mt-1 max-w-sm text-body-2-regular text-neutral-400">
              Cada grupo reúne opciones como salsas o guarniciones. Podés asignarlo a varios productos.
            </p>
          </div>
        )}
      </div>
      {dialog && !readOnly && (
        <AddonGroupDialog
          tenantId={tenantId}
          group={dialog === "create" ? null : selected}
          append={dialog === "append"}
          onSave={save}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}
