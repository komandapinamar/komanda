"use client";

import { AliasSettings } from "./AliasSettings";
import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  mercadoPagoProblemMessage,
  type MercadoPagoOutcome,
} from "./mercado-pago-outcome";

export type MercadoPagoIntegrationView = {
  provider: "mercadopago";
  status: "pending" | "active" | "expired" | "revoked" | "error";
  sellerAccountHint: string | null;
  scopes: string[];
  expiresAt: string | null;
  lastVerifiedAt: string | null;
  version: number;
};

type Notice = { tone: "success" | "error"; text: string } | null;

async function jsonOrThrow(response: Response) {
  if (response.ok) return response.status === 204 ? null : response.json();
  const problem = (await response.json().catch(() => null)) as {
    code?: string;
  } | null;
  throw new Error(mercadoPagoProblemMessage(problem));
}

export function MercadoPagoIntegrationPanel({
  tenantId,
  initialStatus,
  outcome,
}: {
  tenantId: string;
  initialStatus: MercadoPagoIntegrationView;
  outcome?: MercadoPagoOutcome | null;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [message, setMessage] = useState<Notice>(
    outcome ? { tone: outcome.kind, text: outcome.message } : null,
  );
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const connected = status.status === "active";

  async function connect() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const session = (await jsonOrThrow(
        await fetch(
          `/api/v1/tenants/${tenantId}/integrations/mercadopago/oauth`,
          { method: "POST" },
        ),
      )) as { authorizationUrl: string };
      window.location.assign(session.authorizationUrl);
    } catch (error) {
      setBusy(false);
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Error inesperado.",
      });
    }
  }

  async function revoke() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = (await jsonOrThrow(
        await fetch(`/api/v1/tenants/${tenantId}/integrations/mercadopago`, {
          method: "DELETE",
          headers: { "If-Match": String(status.version) },
        }),
      )) as { localRevoked?: boolean; remoteConfirmed?: boolean; version?: number } | null;

      const nextVersion = result?.version ?? status.version + 1;
      setStatus({
        provider: "mercadopago",
        status: "revoked",
        sellerAccountHint: null,
        scopes: [],
        expiresAt: null,
        lastVerifiedAt: null,
        version: nextVersion,
      });

      if (result?.remoteConfirmed) {
        setMessage({
          tone: "success",
          text: "Mercado Pago desconectado y autorización remota revocada.",
        });
      } else {
        setMessage({
          tone: "success",
          text: "Mercado Pago desconectado de Komanda (la revocación remota en Mercado Pago no pudo ser confirmada).",
        });
      }
      router.refresh();
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Error inesperado.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={busy}
        onClick={connected ? revoke : connect}
        aria-busy={busy}
        className="flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-border-component-detail-container bg-background-secondary-default p-6 text-left text-title-3-semibold text-text-primary shadow-card transition-colors hover:bg-background-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-70 sm:gap-5 sm:p-7"
      >
        <Image src="/images/mercado-pago.png" alt="" width={60} height={60} className="size-12 shrink-0 sm:size-15" />
        <span className="min-w-0">{connected ? "Desconectar Mercado Pago" : "Conectar Mercado Pago"}</span>
        {busy && <span aria-hidden className="ml-auto size-4 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />}
      </button>
      {connected && <AliasSettings key={tenantId} tenantId={tenantId} />}
      {message ? (
        <p
          role="status"
          className={`rounded-2lg border px-4 py-3 text-body-2-medium ${
            message.tone === "error"
              ? "border-amber-500/30 bg-status-yellow-background text-status-yellow-text"
              : "border-emerald-500/30 bg-status-lime-background text-status-lime-text"
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
