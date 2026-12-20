"use client";

import { useState } from "react";
import type { Authorization } from "../domain/oauth";
import { scopeLabels, type Scope } from "../domain/permissions";

type Business = { id: string; name: string; slug: string; scopes: Scope[] };

export function AgentConsent({
  params,
  businesses,
  email,
}: {
  params: Authorization;
  businesses: Business[];
  email: string;
}) {
  const [tenantId, select] = useState(businesses.length === 1 ? businesses[0].id : "");
  const business = businesses.find((b) => b.id === tenantId);
  const [selected, setSelected] = useState<Scope[]>([]);
  return (
    <form method="post" action="/oauth/consent" className="grid gap-5 text-sm">
      {Object.entries(params).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <p className="break-words text-white/80">
        Ingresaste como {email}. El agente tendrá los permisos que elijas durante un máximo de 30 días.
      </p>
      {businesses.length ? (
        <label className="grid gap-2 font-medium">
          Negocio
          <select
            className="w-full rounded-xl bg-white p-3 text-neutral-950"
            name="tenantId"
            value={tenantId}
            onChange={(event) => {
              select(event.target.value);
              setSelected([]);
            }}
          >
            <option value="" disabled>
              Elegí un negocio
            </option>
            {businesses.map((store) => (
              <option value={store.id} key={store.id}>
                {store.name} · {store.slug}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p role="alert">No hay negocios activos con los permisos solicitados.</p>
      )}
      {business && (
        <fieldset>
          <legend className="pb-1 text-base font-semibold">¿Qué querés permitir?</legend>
          {business.scopes.map((scope) => (
            <label
              key={scope}
              className="flex cursor-pointer items-center gap-3 border-b border-white/15 py-3"
            >
              <input
                type="checkbox"
                name="permission"
                value={scope}
                className="size-5 shrink-0 accent-cyan-200"
                checked={selected.includes(scope)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked ? [...selected, scope] : selected.filter((s) => s !== scope),
                  )
                }
              />
              {scopeLabels[scope]}
            </label>
          ))}
        </fieldset>
      )}
      <p className="text-xs leading-5 text-white/70">
        Cada producto requiere tu confirmación en Komanda y queda como borrador. Podés desconectar
        el agente desde Inicio cuando quieras.
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          name="decision"
          value="allow"
          disabled={!business || !selected.length}
          className="cursor-pointer rounded-full bg-cyan-200 px-5 py-3 font-semibold text-neutral-950 disabled:cursor-default disabled:opacity-50"
        >
          Autorizar acceso
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          className="cursor-pointer rounded-full border border-white/30 px-5 py-3"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
