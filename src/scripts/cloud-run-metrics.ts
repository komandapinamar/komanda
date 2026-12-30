// Keep billing amounts exact through subtraction and JSON serialization.
const costScale = 9;

function parseCost(value: string) {
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!parts || (parts[3]?.length ?? 0) > costScale) {
    throw new Error("Expected a decimal cost with up to nine fractional digits.");
  }
  return BigInt(parts[1] + parts[2] + (parts[3] ?? "").padEnd(costScale, "0"));
}

export function cloudRunCostDifference(costs: readonly string[]): string | null {
  if (costs.length === 0) return null;
  if (costs.length !== 2) throw new Error("Provide both billing totals or neither.");
  const delta = parseCost(costs[1]) - parseCost(costs[0]);
  const negative = delta < BigInt(0);
  const digits = (negative ? -delta : delta).toString().padStart(costScale + 1, "0");
  const fraction = digits.slice(-costScale).replace(/0+$/, "");
  return (negative ? "-" : "") + digits.slice(0, -costScale) + (fraction ? "." + fraction : "");
}

type Log = {
  timestamp?: string;
  labels?: { instanceId?: string };
  resource?: { labels?: { revision_name?: string } };
  textPayload?: string;
  httpRequest?: {
    requestMethod?: string;
    requestUrl?: string;
    status?: number;
    latency?: string;
  };
};

const routes = [
  "root307", "root200", "order200", "media307", "thumbnail200", "businessRsc200", "orderDetail200",
] as const;
type Route = (typeof routes)[number];
type Sample = { ms: number; nearStart: boolean | null };

function classify(request: NonNullable<Log["httpRequest"]>): Route | undefined {
  if (request.requestMethod !== "GET" || !request.requestUrl) return;
  let url: URL;
  try {
    url = new URL(request.requestUrl, "https://origin.invalid");
  } catch {
    return;
  }
  const path = url.pathname;
  if (url.searchParams.has("_rsc")) {
    return request.status === 200 && path.startsWith("/admin/") ? "businessRsc200" : undefined;
  }
  if (request.status === 307) {
    if (path === "/") return "root307";
    if (path.startsWith("/api/media/")) return "media307";
  }
  if (request.status !== 200) return;
  if (path === "/") return "root200";
  if (path === "/order") return "order200";
  if (/^\/api\/media\/published\/.+\/(192|320)\.webp$/.test(path)) return "thumbnail200";
  if (/^\/api\/v1\/tenants\/[^/]+\/orders\/[\da-f-]{36}$/i.test(path)) return "orderDetail200";
}

function summarize(samples: Sample[]) {
  const sorted = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const count = sorted.length;
  const slow = samples.filter(({ ms }) => ms > 2000);
  const middle = Math.floor(count / 2);
  return {
    count,
    medianMs: count ? (sorted[middle] + sorted[Math.floor((count - 1) / 2)]) / 2 : null,
    p95Ms: count ? sorted[Math.ceil(count * 0.95) - 1] : null,
    maxMs: sorted.at(-1) ?? null,
    over2s: slow.length,
    over2sPercent: count ? Number((100 * slow.length / count).toFixed(2)) : null,
    over2sNearStart: slow.filter(({ nearStart }) => nearStart === true).length,
    missingInstance: samples.filter(({ nearStart }) => nearStart === null).length,
  };
}

export function summarizeCloudRun(entries: Log[]) {
  const samples = new Map<Route, Sample[]>(routes.map((route) => [route, []]));
  const starts = new Map<string, number[]>();
  let startupCount = 0;
  const revisions = new Set<string>();
  for (const log of entries) {
    if (log.resource?.labels?.revision_name) revisions.add(log.resource.labels.revision_name);
    if (!log.textPayload?.startsWith("Starting new instance.")) continue;
    startupCount++;
    const id = log.labels?.instanceId;
    const timestamp = Date.parse(log.timestamp ?? "");
    if (!id || !Number.isFinite(timestamp)) continue;
    if (!starts.has(id)) starts.set(id, []);
    starts.get(id)!.push(timestamp);
  }
  for (const log of entries) {
    const request = log.httpRequest;
    if (!request || !request.latency || !/^\d+(\.\d+)?s$/.test(request.latency)) continue;
    const route = classify(request);
    if (!route) continue;
    const id = log.labels?.instanceId;
    const timestamp = Date.parse(log.timestamp ?? "");
    const nearStart = id && Number.isFinite(timestamp)
      ? (starts.get(id) ?? []).some((start) => Math.abs(timestamp - start) <= 10_000) : null;
    samples.get(route)!.push({ ms: Number(request.latency.slice(0, -1)) * 1000, nearStart });
  }
  return {
    startupCount,
    revisions: revisions.size,
    routes: Object.fromEntries(routes.map((route) => [route, summarize(samples.get(route)!)])),
  };
}
