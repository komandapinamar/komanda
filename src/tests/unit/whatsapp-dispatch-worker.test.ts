import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dispatchReady, dispatchOwnerCash, runWorkerLoop, closePool, initializeTelemetry, shutdownTelemetry } = vi.hoisted(() => ({
  dispatchReady: vi.fn(),
  dispatchOwnerCash: vi.fn(),
  runWorkerLoop: vi.fn(async ({ run }: { run: () => Promise<unknown> }) => ({ last: await run() })),
  closePool: vi.fn(),
  initializeTelemetry: vi.fn(),
  shutdownTelemetry: vi.fn(),
}));

vi.mock("@/workers/runtime/worker-runtime", () => ({ runWorkerLoop }));
vi.mock("@/lib/config", () => ({ loadRuntimeConfig: vi.fn() }));
vi.mock("@/lib/observability/telemetry", () => ({ initializeTelemetry, shutdownTelemetry }));
vi.mock("@/db", () => ({ runtimePool: { end: closePool } }));
vi.mock("@/features/orders/application/dispatch-ready-whatsapp.job", () => ({ dispatchReadyWhatsApp: dispatchReady }));
vi.mock("@/features/orders/application/dispatch-owner-cash-whatsapp.job", () => ({ dispatchOwnerCashWhatsApp: dispatchOwnerCash }));

import { runWhatsAppDispatchScript } from "@/scripts/whatsapp-dispatch";

describe("dedicated WhatsApp delivery worker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("KOMANDA_WHATSAPP_ACCESS_TOKEN", "token");
    vi.stubEnv("KOMANDA_WHATSAPP_PHONE_NUMBER_ID", "123");
    vi.stubEnv("KOMANDA_WHATSAPP_READY_TEMPLATE", "ready");
    vi.stubEnv("KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE", "owner_cash");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("runs both WhatsApp jobs and closes the database connection once", async () => {
    await runWhatsAppDispatchScript(true);

    expect(dispatchReady).toHaveBeenCalledOnce();
    expect(dispatchOwnerCash).toHaveBeenCalledOnce();
    expect(runWorkerLoop).toHaveBeenCalledTimes(2);
    expect(runWorkerLoop).toHaveBeenCalledWith(expect.objectContaining({
      once: true,
      name: "whatsapp-ready",
      shutdownTelemetryOnExit: false,
    }));
    expect(closePool).toHaveBeenCalledOnce();
    expect(initializeTelemetry).toHaveBeenCalledWith("komanda-whatsapp");
    expect(shutdownTelemetry).toHaveBeenCalledOnce();
  });

  it("keeps the queue pending when shared Meta credentials are missing", async () => {
    vi.stubEnv("KOMANDA_WHATSAPP_ACCESS_TOKEN", undefined);
    await expect(runWhatsAppDispatchScript(true)).rejects.toThrow("KOMANDA_WHATSAPP_ACCESS_TOKEN");

    expect(runWorkerLoop).not.toHaveBeenCalled();
  });

  it("only runs the WhatsApp job with a configured template", async () => {
    vi.stubEnv("KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE", undefined);
    await runWhatsAppDispatchScript(true);

    expect(dispatchReady).toHaveBeenCalledOnce();
    expect(dispatchOwnerCash).not.toHaveBeenCalled();
  });
});
