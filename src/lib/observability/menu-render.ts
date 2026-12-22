import "server-only";
import { after } from "next/server";
import { databaseLoggingEnabled, recordDatabaseLog } from "./telemetry";

// Starts once the committed catalog is available. Next runs after() when it
// finishes the response, so this includes server streaming, not browser LCP.
export function startMenuRender(tenantId?: string) {
  const started = performance.now();
  return (view: "reels" | "list" | "empty", itemCount: number) => {
    if (!databaseLoggingEnabled()) return;
    const prepared = performance.now();
    after(() => {
      recordDatabaseLog("storefront.render", {
        "komanda.menu.view": view,
        "komanda.menu.items": itemCount,
        "komanda.menu.prepare_ms": prepared - started,
        "komanda.menu.render_stream_ms": performance.now() - prepared,
      }, { tenantId });
    });
  };
}
