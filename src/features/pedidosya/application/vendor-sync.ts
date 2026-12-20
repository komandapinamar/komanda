import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { tenantLocations, tenantSettings, tenants } from "@/db/schema";
import { withTenantTransaction, type TenantTransaction } from "@/db/tenant-transaction";
import type { TenantContext } from "@/lib/tenant-context/types";
import { buildCatalog } from "../domain/catalog";
import type { ChannelView, VendorSync } from "../domain/types";
import { integrationForTenant, type Vendor } from "../infrastructure/config";
import { menuProducts } from "../infrastructure/menu";
import { submitCatalog, updateAvailability } from "../infrastructure/middleware";

type Settings = typeof tenantSettings.$inferSelect;
const nowIso = () => new Date().toISOString();
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

function syncState(vendor: Vendor, settings: Settings): VendorSync {
  return settings.pedidosYaSync?.remoteId === vendor.remoteId
    ? settings.pedidosYaSync
    : { remoteId: vendor.remoteId };
}

function closed(closures: VendorSync["closures"]) {
  return closures?.some(
    (c) => Date.parse(c.start) <= Date.now() && (!c.end || Date.parse(c.end) > Date.now()),
  );
}

export function channelView(settings: Settings, locationId?: string): ChannelView | null {
  const integration = integrationForTenant(settings.tenantId);
  if (!integration || integration.vendor.locationId !== locationId) return null;
  const { vendor, config } = integration;
  const sync = syncState(vendor, settings);
  return {
    flow: vendor.flow,
    catalog: vendor.catalog,
    availability: vendor.availability,
    catalogStatus: sync.catalogStatus,
    changedAt: sync.changedAt,
    environment: config.environment,
    storeStatus:
      sync.closures && !["queued", "updating", "failed"].includes(sync.availability ?? "")
        ? closed(sync.closures)
          ? "closed"
          : "open"
        : sync.availability,
  };
}

async function lockSettings(tx: TenantTransaction, tenantId: string, vendor: Vendor) {
  const [row] = await tx
    .select({ settings: tenantSettings, currency: tenants.defaultCurrency })
    .from(tenantSettings)
    .innerJoin(tenants, eq(tenants.id, tenantSettings.tenantId))
    .innerJoin(tenantLocations, eq(tenantLocations.tenantId, tenants.id))
    .where(
      and(
        eq(tenantSettings.tenantId, tenantId),
        eq(tenants.preset, "gastronomy"),
        eq(tenants.status, "active"),
        eq(tenantLocations.id, vendor.locationId),
        eq(tenantLocations.status, "active"),
        eq(tenantLocations.isPrimary, true),
      ),
    )
    .for("update", { of: tenantSettings });
  return row;
}

export function inspectVendor(context: TenantContext, vendor: Vendor) {
  return withTenantTransaction(context, async (tx) => {
    const row = await lockSettings(tx, context.tenantId, vendor);
    if (!row)
      throw new Error("El negocio y su sede principal deben estar activos y ser de gastronomía.");
    const products = vendor.catalog ? await menuProducts(tx, context.tenantId, row.currency) : [];
    if (vendor.catalog && !products.length) throw new Error("No hay productos para publicar.");
    if (vendor.catalog) buildCatalog(products, row.settings.pedidosYaMarkup);
    if (vendor.printVia === "agent" && !row.settings.printingEnabled) {
      throw new Error("Habilitá la impresión por Desktop o elegí impresión por POS.");
    }
    return {
      enabled: row.settings.pedidosYaEnabled,
      markup: row.settings.pedidosYaMarkup,
      products: products.length,
    };
  });
}

function persist(tx: TenantTransaction, tenantId: string, state: VendorSync) {
  // Integration progress does not change the version of the user's preferences.
  return tx
    .update(tenantSettings)
    .set({ pedidosYaSync: state })
    .where(eq(tenantSettings.tenantId, tenantId));
}

export async function scheduleChanges(
  tx: TenantTransaction,
  tenantId: string,
  patch: { pedidosYaEnabled?: boolean; pedidosYaMarkup?: number },
) {
  const integration = integrationForTenant(tenantId);
  if (!integration || (patch.pedidosYaEnabled === undefined && patch.pedidosYaMarkup === undefined))
    return;
  const { vendor } = integration;
  const row = await lockSettings(tx, tenantId, vendor);
  if (!row) return;
  const { settings } = row;
  const sync = syncState(vendor, settings);
  const enabled = patch.pedidosYaEnabled ?? settings.pedidosYaEnabled;
  const toggled = enabled !== settings.pedidosYaEnabled;
  const repriced =
    patch.pedidosYaMarkup !== undefined && patch.pedidosYaMarkup !== settings.pedidosYaMarkup;
  if (toggled && vendor.availability) {
    sync.availability = "queued";
    sync.availabilityRetryAt = undefined;
    sync.availabilityRequest = undefined;
    sync.closures = undefined;
  }
  if (vendor.catalog && enabled && (toggled || repriced)) {
    sync.checkAfter = undefined;
    if (!isImporting(sync)) sync.catalogStatus = "queued";
  }
  if (toggled || repriced) await persist(tx, tenantId, sync);
}

function isImporting(state: VendorSync) {
  return (
    ["submitting", "submitted", "in_progress"].includes(state.catalogStatus ?? "") &&
    !!state.changedAt &&
    Date.now() - Date.parse(state.changedAt) < 15 * 60_000
  );
}

async function modifyState(
  context: TenantContext,
  vendor: Vendor,
  change: (state: VendorSync) => boolean,
) {
  return withTenantTransaction(context, async (tx) => {
    const row = await lockSettings(tx, context.tenantId, vendor);
    if (!row) return;
    const sync = syncState(vendor, row.settings);
    if (change(sync)) await persist(tx, context.tenantId, sync);
  });
}

export class VendorSyncConflict extends Error {}

export async function syncVendor(context: TenantContext, version?: number) {
  const integration = integrationForTenant(context.tenantId);
  if (!integration) throw new VendorSyncConflict();
  const { config, vendor } = integration;
  const manual = version !== undefined;
  const work = await withTenantTransaction(context, async (tx) => {
    const row = await lockSettings(tx, context.tenantId, vendor);
    if (!row || (manual && version !== row.settings.version)) throw new VendorSyncConflict();
    const { settings, currency } = row;
    const sync = syncState(vendor, settings);
    const enabled = settings.pedidosYaEnabled;
    const requestId = crypto.randomUUID();
    let catalog: ReturnType<typeof buildCatalog> | undefined;
    let availability = false;
    let changed = false;
    if (
      manual &&
      vendor.availability &&
      (sync.availability === "failed" || (enabled && !sync.availability && !sync.closures))
    ) {
      sync.availability = "queued";
      changed = true;
    }
    if (
      vendor.catalog &&
      enabled &&
      !isImporting(sync) &&
      (manual || !sync.checkAfter || Date.parse(sync.checkAfter) <= Date.now())
    ) {
      const products = await menuProducts(tx, context.tenantId, currency);
      const payload = buildCatalog(products, settings.pedidosYaMarkup);
      const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      changed = true;
      sync.checkAfter = later(60);
      if (!products.length) {
        // Never replace a live catalog with an empty one.
        sync.catalogStatus = "empty";
        sync.changedAt = nowIso();
      } else if (
        (manual && sync.availability !== "queued") ||
        digest !== sync.digest ||
        sync.catalogStatus !== "done"
      ) {
        catalog = payload;
        sync.catalogStatus = "submitting";
        sync.digest = digest;
        sync.requestId = requestId;
        sync.importId = undefined;
        sync.changedAt = nowIso();
      }
    }
    if (
      vendor.availability &&
      (!enabled || !vendor.catalog || sync.catalogStatus === "done") &&
      (sync.availability === "queued" ||
        (sync.availability === "updating" &&
          sync.availabilityRetryAt &&
          Date.parse(sync.availabilityRetryAt) <= Date.now()))
    ) {
      availability = true;
      changed = true;
      sync.availabilityRequest = requestId;
      sync.availability = "updating";
      sync.availabilityRetryAt = later(60);
    }
    if (changed) await persist(tx, context.tenantId, sync);
    return { requestId, catalog, availability, enabled };
  });
  if (work.catalog) {
    let importId: string | undefined;
    try {
      importId = await submitCatalog(config, vendor, work.requestId, work.catalog);
    } catch {
      // Reflect delivery errors without storing upstream bodies or tokens.
    }
    await modifyState(context, vendor, (state) => {
      if (state.requestId !== work.requestId || state.catalogStatus !== "submitting") return false;
      state.importId = importId;
      state.catalogStatus = importId ? "submitted" : "failed";
      state.changedAt = nowIso();
      if (!importId) state.checkAfter = later(300);
      return true;
    });
  }
  if (work.availability) {
    let success = false;
    try {
      await updateAvailability(config, vendor, work.enabled);
      success = true;
    } catch {
      // The provider may prohibit reopening a location. Never force a change.
    }
    await modifyState(context, vendor, (state) => {
      if (state.availabilityRequest !== work.requestId) return false;
      state.availability = success ? (work.enabled ? "open" : "closed") : "failed";
      state.availabilityRequest = undefined;
      return true;
    });
  }
}

const catalogResult = z.object({
  catalogImportId: z.string().min(1).max(255),
  status: z.enum(["in_progress", "failed", "done", "done_with_errors"]),
});

export async function recordCatalogStatus(
  context: TenantContext,
  vendor: Vendor,
  requestId: string,
  body: unknown,
) {
  const event = catalogResult.parse(body);
  await modifyState(context, vendor, (state) => {
    if (
      state.requestId !== requestId ||
      (state.importId && state.importId !== event.catalogImportId) ||
      ["done", "failed", "done_with_errors"].includes(state.catalogStatus ?? "")
    )
      return false;
    state.importId = event.catalogImportId;
    state.catalogStatus = event.status;
    state.changedAt = nowIso();
    if (event.status === "failed" || event.status === "done_with_errors")
      state.checkAfter = later(300);
    return true;
  });
}

const availabilityEvent = z.object({
  timestamp: z.iso.datetime({ offset: true }),
  closures: z
    .array(
      z.object({
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }).nullish(),
      }),
    )
    .max(100)
    .default([]),
});

export async function recordAvailability(context: TenantContext, vendor: Vendor, body: unknown) {
  const event = availabilityEvent.parse(body);
  await modifyState(context, vendor, (state) => {
    if (state.availabilityAt && Date.parse(state.availabilityAt) >= Date.parse(event.timestamp))
      return false;
    state.availabilityAt = event.timestamp;
    state.closures = event.closures;
    return true;
  });
}
