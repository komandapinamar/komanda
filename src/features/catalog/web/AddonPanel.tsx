import { type FormEvent, useState } from "react";
import type { AddonGroup } from "./catalog-editor-types";
import { catalogHeaders, normalizeMoneyInput, type catalogFetch } from "./catalog-client";
import { inputClass } from "./catalog-form";

export function AddonPanel({
  mutate,
  tenantId,
  groups,
  setGroups,
  readOnly,
  onMessage,
}: {
  mutate: typeof catalogFetch;
  tenantId: string;
  groups: AddonGroup[];
  setGroups: (value: AddonGroup[]) => void;
  readOnly: boolean;
  onMessage: (value: string) => void;
}) {
  const [name, setName] = useState("");
  const [optionName, setOptionName] = useState("");
  const [optionDescription, setOptionDescription] = useState("");
  const [optionPrice, setOptionPrice] = useState("0");
  const [saving, setSaving] = useState(false);
  const [editingOption, setEditingOption] = useState<{
    groupId: string;
    optionId: string;
    name: string;
    description: string;
    priceDelta: string;
  } | null>(null);
  async function create(event: FormEvent) {
    event.preventDefault();
    const price = normalizeMoneyInput(optionPrice);
    if (!price) {
      onMessage("El precio adicional no es válido.");
      return;
    }
    setSaving(true);
    try {
      const group = await mutate<AddonGroup>(
        `/api/v1/tenants/${tenantId}/catalog/addon-groups`,
        {
          method: "POST",
          headers: catalogHeaders(),
          body: JSON.stringify({
            name,
            minSelected: 0,
            maxSelected: 1,
            status: "draft",
            sortOrder: groups.length,
            options: [
              {
                name: optionName,
                description: optionDescription.trim() || null,
                priceDelta: price,
                status: "active",
                sortOrder: 0,
              },
            ],
          }),
        },
      );
      setGroups([...groups, group]);
      setName("");
      setOptionName("");
      setOptionDescription("");
      setOptionPrice("0");
      onMessage("Grupo de adicionales creado.");
    } catch (error) {
      onMessage(
        error instanceof Error ? error.message : "No se pudo crear el grupo.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function publishGroup(group: AddonGroup) {
    setSaving(true);
    try {
      const updated = await mutate<AddonGroup>(
        `/api/v1/tenants/${tenantId}/catalog/addon-groups/${group.id}`,
        {
          method: "PATCH",
          headers: catalogHeaders(group.version),
          body: JSON.stringify({ status: "active" }),
        },
      );
      setGroups(
        groups.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      onMessage("Grupo de adicionales publicado.");
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : "No se pudo publicar el grupo.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function archiveGroup(group: AddonGroup) {
    setSaving(true);
    try {
      await mutate<null>(
        `/api/v1/tenants/${tenantId}/catalog/addon-groups/${group.id}`,
        {
          method: "DELETE",
          headers: { "If-Match": String(group.version) },
        },
      );
      setGroups(groups.filter((entry) => entry.id !== group.id));
      onMessage("Grupo de adicionales eliminado.");
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar el grupo de adicionales.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function removeOption(group: AddonGroup, optionId: string) {
    if (group.options.length <= 1) {
      await archiveGroup(group);
      return;
    }
    setSaving(true);
    try {
      const options = group.options
        .filter((option) => option.id !== optionId)
        .map((option, index) => ({
          name: option.name,
          description: option.description ?? null,
          priceDelta: option.priceDelta,
          status: option.status === "unavailable" ? "unavailable" : "active",
          sortOrder: index,
        }));
      const updated = await mutate<AddonGroup>(
        `/api/v1/tenants/${tenantId}/catalog/addon-groups/${group.id}`,
        {
          method: "PATCH",
          headers: catalogHeaders(group.version),
          body: JSON.stringify({ options, version: group.version }),
        },
      );
      setGroups(
        groups.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      onMessage("Opción adicional eliminada.");
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar la opción adicional.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function saveOption(group: AddonGroup) {
    if (!editingOption) return;
    const price = normalizeMoneyInput(editingOption.priceDelta);
    if (!price) {
      onMessage("El precio adicional no es válido.");
      return;
    }
    setSaving(true);
    try {
      const options = group.options.map((option, index) => {
        const isTarget = option.id === editingOption.optionId;
        return {
          name: isTarget ? editingOption.name : option.name,
          description: isTarget
            ? editingOption.description.trim() || null
            : option.description ?? null,
          priceDelta: isTarget ? price : option.priceDelta,
          status: option.status === "unavailable" ? "unavailable" : "active",
          sortOrder: option.sortOrder ?? index,
        };
      });
      const updated = await mutate<AddonGroup>(
        `/api/v1/tenants/${tenantId}/catalog/addon-groups/${group.id}`,
        {
          method: "PATCH",
          headers: catalogHeaders(group.version),
          body: JSON.stringify({ options, version: group.version }),
        },
      );
      setGroups(
        groups.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      setEditingOption(null);
      onMessage("Adicional actualizado.");
    } catch (error) {
      onMessage(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar el adicional.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="liquid-prism-ring liquid-glass-card rounded-3xl p-6 sm:p-7">
        <header className="mb-5 border-b border-white/[0.08] pb-4">
          <p className="text-xs font-medium uppercase tracking-widest text-[#c2c2cc]">
            Configuración reutilizable
          </p>
          <h2 className="mt-1 text-xl font-medium tracking-tight text-[#f4f3f1]">Adicionales</h2>
          <p className="mt-0.5 text-xs text-[#c2c2cc]">
            Creá opciones como salsas, tamaños o extras y asignalas a cualquier
            producto.
          </p>
        </header>
        {groups.length ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            {groups
              .filter((group) => group.status !== "archived")
              .map((group) => (
                <article
                  key={group.id}
                  className="rounded-2xl border border-white/12 bg-[#101013]/90 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-medium text-[#f4f3f1]">{group.name}</h3>
                    <div className="flex items-center gap-2">
                      {group.status === "draft" && !readOnly ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void publishGroup(group)}
                          className="rounded-full bg-[#f4f3f1] px-2.5 py-1 text-[11px] font-medium text-[#141416] disabled:opacity-50 cursor-pointer"
                        >
                          Publicar
                        </button>
                      ) : (
                        <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-300">
                          {group.status === "active" ? "Publicado" : group.status}
                        </span>
                      )}
                      {!readOnly ? (
                        <button
                          type="button"
                          disabled={saving}
                          aria-label={`Eliminar grupo ${group.name}`}
                          onClick={() => void archiveGroup(group)}
                          className="text-xs font-medium text-red-400 transition hover:text-red-300 disabled:opacity-50 cursor-pointer"
                        >
                          Borrar
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mt-1.5 text-xs text-[#c2c2cc]">
                    Elegir entre {group.minSelected} y {group.maxSelected}
                  </p>
                  <ul className="mt-3 space-y-2 text-xs text-[#d4d4dc]">
                    {(group.options ?? []).map((option) => {
                      const isEditing =
                        editingOption?.groupId === group.id &&
                        editingOption.optionId === option.id;
                      if (isEditing && editingOption) {
                        return (
                          <li
                            key={option.id}
                            className="space-y-2 rounded-2xl border border-white/15 bg-[#141416] p-3"
                          >
                            <input
                              value={editingOption.name}
                              onChange={(event) =>
                                setEditingOption({
                                  ...editingOption,
                                  name: event.target.value,
                                })
                              }
                              placeholder="Nombre"
                              className={inputClass}
                            />
                            <input
                              value={editingOption.description}
                              onChange={(event) =>
                                setEditingOption({
                                  ...editingOption,
                                  description: event.target.value,
                                })
                              }
                              placeholder="Descripción para el cliente"
                              className={inputClass}
                            />
                            <input
                              value={editingOption.priceDelta}
                              onChange={(event) =>
                                setEditingOption({
                                  ...editingOption,
                                  priceDelta: event.target.value,
                                })
                              }
                              placeholder="Precio extra"
                              className={inputClass}
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void saveOption(group)}
                                className="rounded-full bg-[#f4f3f1] px-3 py-1.5 text-xs font-medium text-[#141416] disabled:opacity-50"
                              >
                                Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingOption(null)}
                                className="px-3 py-1.5 text-xs font-medium text-[#c2c2cc]"
                              >
                                Cancelar
                              </button>
                            </div>
                          </li>
                        );
                      }
                      return (
                        <li key={option.id} className="space-y-1">
                          <div className="flex justify-between gap-2">
                            <span className="text-[#f4f3f1]">{option.name}</span>
                            <span className="shrink-0 text-[#c2c2cc] tabular-nums">
                              +${option.priceDelta}
                            </span>
                          </div>
                          {option.description ? (
                            <p className="text-xs text-[#c2c2cc]">
                              {option.description}
                            </p>
                          ) : null}
                          {!readOnly ? (
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingOption({
                                    groupId: group.id,
                                    optionId: option.id,
                                    name: option.name,
                                    description: option.description ?? "",
                                    priceDelta: option.priceDelta,
                                  })
                                }
                                className="text-xs font-medium text-[#f4f3f1] underline underline-offset-2 cursor-pointer"
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void removeOption(group, option.id)}
                                className="text-xs font-medium text-red-400 underline underline-offset-2 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                              >
                                Borrar
                              </button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </article>
              ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-white/15 bg-[#101013]/90 p-8 text-center text-xs text-[#c2c2cc]">
            Aún no hay grupos de adicionales.
          </p>
        )}
      </div>
      {!readOnly ? (
        <form
          onSubmit={create}
          className="liquid-glass-card h-fit space-y-3 rounded-3xl p-6"
        >
          <h2 className="text-base font-medium text-[#f4f3f1]">Nuevo grupo</h2>
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nombre del grupo"
            className={inputClass}
          />
          <input
            required
            value={optionName}
            onChange={(event) => setOptionName(event.target.value)}
            placeholder="Primera opción"
            className={inputClass}
          />
          <input
            value={optionDescription}
            onChange={(event) => setOptionDescription(event.target.value)}
            placeholder="Descripción para el cliente (opcional)"
            className={inputClass}
          />
          <input
            required
            value={optionPrice}
            onChange={(event) => setOptionPrice(event.target.value)}
            placeholder="Precio extra"
            className={inputClass}
          />
          <button
            disabled={saving}
            className="inline-flex h-10 w-full items-center justify-center rounded-full bg-[#f4f3f1] px-4 text-xs font-medium text-[#141416] transition hover:bg-white"
          >
            {saving ? "Creando..." : "Crear grupo"}
          </button>
        </form>
      ) : null}
    </section>
  );
}
