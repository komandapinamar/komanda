import { useEffect, useState } from "react";
import type { KitchenSnapshot } from "@/features/orders/domain/kitchen-pace";

const STALE_MS = 30_000;

export function useKitchenPace(tenantSlug?: string) {
  const [snapshot, setSnapshot] = useState<(KitchenSnapshot & { slug: string }) | null>(null);

  useEffect(() => {
    if (!tenantSlug || typeof EventSource === "undefined") return;
    const slug = tenantSlug;
    let source: EventSource | undefined;
    let timeout: number | undefined;
    let previous: string | undefined;

    function clear() {
      previous = undefined;
      setSnapshot(null);
    }

    function disconnect() {
      window.clearTimeout(timeout);
      source?.close();
      source = undefined;
    }

    function connect() {
      if (document.hidden || !navigator.onLine || source) return;
      const stream = new EventSource(`/api/v1/storefronts/${encodeURIComponent(slug)}/kitchen/events`);
      source = stream;
      timeout = window.setTimeout(reconnect, STALE_MS);
      stream.addEventListener("kitchen", event => {
        if (source !== stream) return;
        window.clearTimeout(timeout);
        timeout = window.setTimeout(reconnect, STALE_MS);
        if (previous === event.data) return;
        try {
          const { items } = JSON.parse(event.data) as KitchenSnapshot;
          if (!items || typeof items !== "object" ||
              !Object.values(items).every(value => value === "fast" || value === "delayed")) {
            return clear();
          }
          previous = event.data;
          setSnapshot(Object.keys(items).length ? { slug, items } : null);
        } catch {
          clear();
        }
      });
      stream.onerror = () => {
        if (source === stream) clear();
      };
    }

    function reconnect() {
      disconnect();
      clear();
      connect();
    }

    connect();
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("offline", reconnect);
    window.addEventListener("online", reconnect);
    return () => {
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("offline", reconnect);
      window.removeEventListener("online", reconnect);
      disconnect();
    };
  }, [tenantSlug]);

  return snapshot && snapshot.slug === tenantSlug ? snapshot.items : undefined;
}
