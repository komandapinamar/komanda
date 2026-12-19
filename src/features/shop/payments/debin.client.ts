"use client";

import type { CreatePaymentSessionPayload } from "@/types/types";
import type { DebinSession } from "@/features/payments/domain/debin";

export async function createDebinSession(tenant: string, payload: CreatePaymentSessionPayload) {
  const { cartId, ...details } = payload;
  const key = `komanda.debin.${tenant}.${cartId}`;
  const body = JSON.stringify({ ...details, paymentMethod: "debin_spot" });
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))),
  ).join("-");
  let idempotencyKey = crypto.randomUUID();
  try {
    const previous = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (previous?.attemptId) return previous.attemptId as string;
    if (previous?.digest === digest && previous.idempotencyKey) idempotencyKey = previous.idempotencyKey;
    sessionStorage.setItem(key, JSON.stringify({ digest, idempotencyKey }));
  } catch {
    /* The link still works without storage. */
  }
  const response = await fetch(
    `/api/v1/storefronts/${encodeURIComponent(tenant)}/carts/${encodeURIComponent(cartId)}/payment-sessions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body,
    },
  );
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(
      problem?.detail ??
        (response.status === 409
          ? "No se pudo iniciar el DEBIN. Revisá si ya tenés un pago en curso o actualizá el carrito."
          : "No pudimos iniciar el DEBIN. Volvé a intentar."),
    );
  }
  const session = (await response.json()) as DebinSession;
  if (session.method !== "debin_spot" || !session.paymentAttemptId)
    throw new Error("No se pudo identificar el DEBIN.");
  try {
    sessionStorage.setItem(key, JSON.stringify({ attemptId: session.paymentAttemptId }));
  } catch {}
  return session.paymentAttemptId;
}
