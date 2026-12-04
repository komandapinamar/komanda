import { ZodError } from "zod";
import {
  CatalogConflictError,
  CatalogEntitlementDeniedError,
  CatalogNotFoundError,
} from "@/features/catalog/application/catalog.service";
import { CatalogRuleViolationError } from "@/features/catalog/domain/catalog.rules";
import {
  MediaAssetNotFoundError,
  MediaVerificationError,
} from "@/features/catalog/infrastructure/media.repository";
import { InvalidSessionError, TenantAccessDeniedError } from "@/features/identity/application/session.service";
import { nonDisclosingNotFound, problemResponse } from "@/lib/http/problem";

export class InvalidVersionHeaderError extends Error {}

export function versionFromRequest(request: Request) {
  const value = request.headers.get("if-match");
  if (!value || !/^\d+$/.test(value) || Number(value) < 1) {
    throw new InvalidVersionHeaderError("If-Match must be a positive integer.");
  }
  return Number(value);
}

export function catalogErrorResponse(error: unknown, correlationId: string) {
  if (error instanceof InvalidSessionError) {
    return problemResponse({ status: 401, title: "Unauthorized", code: "INVALID_SESSION", correlationId });
  }
  if (
    error instanceof CatalogNotFoundError ||
    error instanceof MediaAssetNotFoundError ||
    error instanceof CatalogEntitlementDeniedError ||
    error instanceof TenantAccessDeniedError ||
    (error instanceof Error && error.message === "INVALID_SESSION")
  ) {
    return nonDisclosingNotFound(correlationId);
  }
  if (error instanceof ZodError || error instanceof InvalidVersionHeaderError) {
    return problemResponse({
      status: 422,
      title: "Validation failed",
      code: "VALIDATION_FAILED",
      correlationId,
    });
  }
  if (
    error instanceof CatalogConflictError ||
    error instanceof CatalogRuleViolationError ||
    error instanceof MediaVerificationError
  ) {
    return problemResponse({
      status: 409,
      title: "Catalog conflict",
      code: "CATALOG_CONFLICT",
      ...(error instanceof CatalogConflictError ||
      error instanceof CatalogRuleViolationError
        ? { detail: error.message }
        : {}),
      correlationId,
    });
  }
  if ((error as { code?: string }).code === "23505") {
    const detail = (error as { detail?: string }).detail ?? "";
    let message = "Item version conflict.";
    if (detail.includes("catalog_items_tenant_name_active_uidx")) {
      message = "Duplicate item name.";
    } else if (detail.includes("catalog_combos_tenant_name_active_uidx")) {
      message = "Duplicate combo name.";
    } else if (detail.includes("catalog_items_tenant_barcode_uidx")) {
      message = "Duplicate barcode.";
    } else if (detail.includes("catalog_categories_tenant_name_active_uidx")) {
      message = "Duplicate category name.";
    }
    return problemResponse({
      status: 409,
      title: "Catalog conflict",
      code: "CATALOG_CONFLICT",
      detail: message,
      correlationId,
    });
  }
  return problemResponse({
    status: 500,
    title: "Internal Server Error",
    code: "INTERNAL_ERROR",
    correlationId,
  });
}
