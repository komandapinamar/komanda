import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { integrationConfig, type Vendor } from "../infrastructure/config";
import { processDueOrders } from "./order-actions";
import { inspectVendor, syncVendor } from "./vendor-sync";
import { verifyMiddlewareLogin } from "../infrastructure/middleware";

function workerContext(vendor: Vendor) {
  return createVerifiedTenantContext({
    tenantId: vendor.tenantId,
    locationId: vendor.locationId,
    source: "background",
    actor: { kind: "service", serviceId: "pedidosya-worker" },
    correlationId: crypto.randomUUID(),
  });
}

export async function checkPedidosYa(login: boolean) {
  const config = integrationConfig();
  if (!config) throw new Error("Faltan credenciales o hay asociaciones u orígenes inválidos.");
  const results = [];
  for (const [index, vendor] of config.vendors.entries()) {
    try {
      const local = await inspectVendor(workerContext(vendor), vendor);
      results.push({
        location: index + 1,
        flow: vendor.flow,
        printVia: vendor.printVia,
        catalog: vendor.catalog,
        availability: vendor.availability,
        ...local,
      });
    } catch {
      throw new Error(
        "Revisá la sede " +
          (index + 1) +
          " de PEDIDOSYA_VENDORS, su estado, carta e impresión y el acceso a la base.",
      );
    }
  }
  if (login) {
    try {
      await verifyMiddlewareLogin(config);
    } catch {
      throw new Error("No se pudo iniciar sesión en POS Middleware.");
    }
  }
  return {
    environment: config.environment,
    pluginUrl: config.pluginUrl,
    login,
    locations: results,
  };
}

export async function runPedidosYaRound() {
  const config = integrationConfig();
  if (!config) throw new Error("Missing or invalid PedidosYa configuration");
  let failed = 0;
  for (let i = 0; i < config.vendors.length; i += 4) {
    const results = await Promise.allSettled(
      config.vendors.slice(i, i + 4).map(async (vendor) => {
        const context = workerContext(vendor);
        await processDueOrders(context, vendor);
        if (vendor.catalog || vendor.availability) await syncVendor(context);
      }),
    );
    failed += results.filter((result) => result.status === "rejected").length;
  }
  if (failed) throw new Error("PedidosYa synchronization failed for " + failed + " location(s)");
}
