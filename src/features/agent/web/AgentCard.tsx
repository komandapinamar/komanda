"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RiArrowRightUpLine,
  RiCheckLine,
  RiFileCopyLine,
  RiRefreshLine,
  RiSparkling2Fill,
} from "@remixicon/react";
import type { Connection, Decision } from "../application/connections";
import { scopeLabels, type Scope } from "../domain/permissions";
import cardStyles from "@/styles/backoffice-card.module.css";

const actions = {
  revoked: "Se desconectó ChatGPT de este negocio.",
  created: "Borrador guardado. Revisalo en Catálogo antes de publicarlo.",
  duplicate: "Ya existe un producto con ese nombre. No se hicieron cambios.",
  discarded: "Propuesta descartada.",
};
const examples: Record<Scope, string> = {
  "analytics:read": "¿Cuánto vendí hoy y qué productos salieron más?",
  "orders:read": "¿En qué estado está el pedido #1042?",
  "catalog:draft": "Prepará una limonada de menta a $4.500 en Bebidas.",
};
const primary =
  "inline-flex items-center justify-center gap-1 rounded-full bg-cyan-200 px-4 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-cyan-100 disabled:opacity-50";
const secondary =
  "inline-flex items-center justify-center gap-2 rounded-full border border-white/25 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-50";
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });

function Copy({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"copied" | "failure" | null>(null);
  return (
    <button
      type="button"
      className={secondary}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          setState("failure");
        }
      }}
    >
      {state === "copied" ? (
        <RiCheckLine size={15} aria-hidden />
      ) : (
        <RiFileCopyLine size={15} aria-hidden />
      )}
      <span aria-live="polite">
        {state === "copied" ? "Copiado" : state === "failure" ? "Copiá el texto manualmente" : label}
      </span>
    </button>
  );
}

export function AgentCard({
  tenantId,
  business,
  scopes,
  endpoint,
  pluginUrl,
  active,
}: {
  tenantId: string;
  business: string;
  scopes: Scope[];
  endpoint: string;
  pluginUrl: string | null;
  active: boolean;
}) {
  const api = "/api/v1/tenants/" + tenantId + "/agent";
  const [links, setLinks] = useState<Connection[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [setup, setSetup] = useState(false);
  const [disconnect, setDisconnect] = useState("");
  const [requested, setRequested] = useState("");
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const response = await fetch(api, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (current === generation.current) {
        setLinks(data.connections);
        setError("");
      }
    } catch {
      if (current === generation.current)
        setError("No pudimos consultar las conexiones. Volvé a intentar.");
    }
  }, [api]);

  useEffect(() => {
    if (!active) return;
    const load = () => {
      setRequested(new URLSearchParams(window.location.search).get("agentDraft") ?? "");
      void refresh();
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener("focus", load);
    };
  }, [refresh, active]);

  async function respond(input: Decision) {
    if (saving) return;
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (response.ok) {
        const data: { result: keyof typeof actions } = await response.json();
        setNotice(actions[data.result]);
        setDisconnect("");
        if ("proposalId" in input && requested === input.proposalId) {
          const url = new URL(window.location.href);
          url.searchParams.delete("agentDraft");
          window.history.replaceState(null, "", url);
          setRequested("");
        }
      } else {
        setNotice(
          response.status === 409
            ? "La solicitud cambió o venció. Revisá las propuestas actuales."
            : "No se pudo completar la acción. Revisá tus permisos y volvé a intentar.",
        );
      }
      await refresh();
    } catch {
      setError("Se interrumpió la conexión. Actualizá antes de volver a intentar.");
    } finally {
      setSaving(false);
    }
  }

  const connected = Boolean(links?.length);
  const prompts = connected
    ? scopes.filter((s) => links?.some((link) => link.scopes.includes(s)))
    : scopes;
  const showSetup = !connected && setup;
  return (
    <article
      id="komanda-agent"
      tabIndex={0}
      aria-labelledby="agent-title"
      className={`${cardStyles.surface} flex min-h-64 min-w-0 scroll-mt-8 flex-col gap-4 bg-[#2d2b2d] p-5 text-sm text-white sm:p-6`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="agent-title" className="flex items-center gap-2 text-xl font-semibold">
            <RiSparkling2Fill size={19} className="text-cyan-200" aria-hidden /> AI Agent
          </h2>
          <p className="mt-1 break-words text-xs text-white/70">{business}</p>
        </div>
        {active && (
          <button
            className={secondary}
            type="button"
            disabled={saving}
            aria-label="Actualizar conexiones y propuestas"
            onClick={() => void refresh()}
          >
            <RiRefreshLine size={16} aria-hidden /> Actualizar
          </button>
        )}
      </header>
      {!active ? (
        <p>Activá tu negocio para conectar ChatGPT.</p>
      ) : (
        <>
          {notice && (
            <p className="text-cyan-100" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="text-rose-200" role="alert">
              {error}
            </p>
          )}
          {!links && !error && <p role="status">Consultando conexiones…</p>}
          {links && requested && !links.some((link) => link.proposal?.id === requested) && (
            <p role="alert">Esta propuesta venció, fue reemplazada o pertenece a otra cuenta.</p>
          )}
          {links?.map(({ id, scopes, createdAt, expiresAt, proposal }) => (
            <div key={id} className="grid min-w-0 gap-3">
              {proposal && (!requested || requested === proposal.id) && (
                <section className="grid min-w-0 gap-2 rounded-2xl border border-cyan-200/30 bg-white/5 p-4">
                  <span className="text-xs font-medium text-cyan-200">
                    Propuesta de ChatGPT · Vence a las{" "}
                    {new Date(proposal.expiresAt).toLocaleTimeString("es-AR", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <div className="flex flex-wrap justify-between gap-1 text-base font-semibold">
                    <h3 className="break-all">{proposal.product.name}</h3>
                    <span>{money.format(Number(proposal.product.price))}</span>
                  </div>
                  <p className="break-words">{proposal.product.category} · Por unidad</p>
                  {proposal.product.description && (
                    <p className="whitespace-pre-wrap break-words">{proposal.product.description}</p>
                  )}
                  <p className="text-xs leading-5 text-white/75">
                    Si falta la categoría, también se creará como borrador. Nada se publicará en el menú.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={primary}
                      disabled={saving || !!error}
                      onClick={() =>
                        respond({ action: "approve", grantId: id, proposalId: proposal.id })
                      }
                    >
                      Guardar borrador
                    </button>
                    <button
                      type="button"
                      className={secondary}
                      disabled={saving}
                      onClick={() =>
                        respond({ action: "discard", grantId: id, proposalId: proposal.id })
                      }
                    >
                      Descartar
                    </button>
                  </div>
                </section>
              )}
              <details className="rounded-2xl bg-white/5 p-3">
                <summary className="cursor-pointer font-medium">
                  ChatGPT conectado · Ver permisos
                </summary>
                <p className="my-2 text-xs text-white/70">
                  Desde {new Date(createdAt).toLocaleString("es-AR")} hasta{" "}
                  {new Date(expiresAt).toLocaleDateString("es-AR")}
                </p>
                <ul className="mb-3 grid gap-1">
                  {scopes.map((scope) => (
                    <li key={scope} className="flex gap-2">
                      <RiCheckLine size={16} aria-hidden className="shrink-0 text-cyan-200" />
                      {scopeLabels[scope]}
                    </li>
                  ))}
                </ul>
                {disconnect === id ? (
                  <div className="flex flex-wrap gap-2">
                    <p className="w-full">
                      Se revocará el acceso y se descartará la propuesta pendiente.
                    </p>
                    <button
                      type="button"
                      className={secondary}
                      disabled={saving}
                      onClick={() => respond({ action: "revoke", grantId: id })}
                    >
                      Confirmar desconexión
                    </button>
                    <button type="button" className={secondary} onClick={() => setDisconnect("")}>
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="text-rose-200 underline"
                    onClick={() => setDisconnect(id)}
                  >
                    Desconectar
                  </button>
                )}
              </details>
            </div>
          ))}
          {links && !showSetup && !connected && (
            <p>
              Conectá tu cuenta para consultar este negocio desde ChatGPT. Vos elegís los permisos y
              confirmás cada alta.
            </p>
          )}
          {links && !showSetup && !links.some((link) => link.proposal) && prompts.length > 0 && (
            <div className="grid gap-2">
              <p className="text-xs text-white/70">Probá en ChatGPT</p>
              {prompts.map((scope) => (
                <div
                  key={scope}
                  className="ml-auto max-w-[95%] rounded-2xl rounded-tr-sm bg-cyan-200/90 px-3.5 py-2 text-neutral-950"
                >
                  {examples[scope]}
                </div>
              ))}
            </div>
          )}
          {showSetup && (
            <div className="grid min-w-0 gap-3">
              <h3 className="text-base font-semibold">Conexión personalizada</h3>
              <p>
                En ChatGPT, agregá un servidor MCP desde Plugins. Si tu cuenta permite conexiones
                personalizadas, elegí OAuth y el registro automático de ChatGPT (CIMD).
              </p>
              <div className="grid gap-1 rounded-xl bg-white/10 p-3">
                <span className="text-xs text-white/70">URL del servidor</span>
                <code className="select-all break-all">{endpoint}</code>
                <span className="mt-2 text-xs text-white/70">ID de cliente si elegís configuración manual</span>
                <code className="select-all">komanda-chatgpt</code>
              </div>
              <p>
                Iniciá sesión en Komanda, elegí {business} y autorizá solo los permisos que necesitás.
              </p>
              <div className="flex flex-wrap gap-2">
                <Copy label="Copiar URL" text={endpoint} />
                <button type="button" className={secondary} onClick={() => setSetup(false)}>
                  Volver
                </button>
              </div>
            </div>
          )}
          {links && (
            <div className="mt-auto flex flex-wrap items-center gap-2">
              {connected || pluginUrl || showSetup ? (
                <a
                  className={primary}
                  href={connected || showSetup ? "https://chatgpt.com/" : pluginUrl!}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {connected || showSetup ? "Abrir ChatGPT" : "Conectar ChatGPT"}{" "}
                  <RiArrowRightUpLine size={16} aria-hidden />
                </a>
              ) : (
                <button type="button" className={primary} onClick={() => setSetup(true)}>
                  Conectar ChatGPT <RiArrowRightUpLine size={16} aria-hidden />
                </button>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}
