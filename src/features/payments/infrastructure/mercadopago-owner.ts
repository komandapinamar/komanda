import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { isProductionEnvironment } from "@/lib/config/environment";

export type OwnerBinding = {
  kind: "owner";
  userId: string;
  fingerprint: string;
};

// The server provisions exactly one merchant. A slug can change or be reused.
export function ownerCredential(tenantId: string) {
  if (tenantId !== process.env.MERCADOPAGO_OWNER_TENANT_ID?.trim() ||
      !z.uuid().safeParse(tenantId).success) return null;

  const userId = process.env.MERCADOPAGO_OWNER_SELLER_ID?.trim();
  const accessToken = process.env.MERCADOPAGO_OWNER_ACCESS_TOKEN?.trim();
  if (!userId || !/^[1-9]\d*$/.test(userId) || !accessToken ||
      (isProductionEnvironment() && accessToken.startsWith("TEST-"))) return null;

  // Token rotation must never silently change the recipient of an existing link.
  const binding: OwnerBinding = {
    kind: "owner",
    userId,
    fingerprint: createHash("sha256").update(accessToken).digest("hex"),
  };
  return { binding, accessToken };
}

export function matchingOwnerCredential(tenantId: string, sellerId: string, binding: OwnerBinding) {
  const configured = ownerCredential(tenantId);
  return configured && configured.binding.userId === sellerId &&
    binding.userId === sellerId && configured.binding.fingerprint === binding.fingerprint
    ? configured : null;
}

export class InvalidOwnerAccountError extends Error {}
