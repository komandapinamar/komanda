import { expect, it } from "vitest";
import { cloudRunCostDifference, summarizeCloudRun } from "../../scripts/cloud-run-metrics";

it("subtracts decimal billing totals exactly and preserves the direction of the change", () => {
  expect(cloudRunCostDifference(["0.10", "0.30"])).toBe("0.2");
  expect(cloudRunCostDifference(["3", "2.999999999"])).toBe("-0.000000001");
  expect(cloudRunCostDifference(["9007199254740993.009", "9007199254740993.01"])).toBe("0.001");
  expect(cloudRunCostDifference(["-1.2500", "+0.75"])).toBe("2");
  expect(cloudRunCostDifference(["-0.00", "0"])).toBe("0");
  expect(cloudRunCostDifference([])).toBeNull();
});

it("rejects incomplete, imprecise or malformed billing totals", () => {
  expect(() => cloudRunCostDifference(["1"])).toThrow(/both/);
  for (const cost of ["", "NaN", "Infinity", "1e3", "1,2", "0.0000000001"]) {
    expect(() => cloudRunCostDifference(["2", cost])).toThrow(/decimal/);
  }
});

it("compares origin latency without mixing SSE, RSC, unrelated instances or failed requests", () => {
  const request = (path: string, latency: string, status = 200, instanceId = "a") => ({
    timestamp: "2026-12-21T22:53:51Z",
    labels: { instanceId },
    httpRequest: { requestMethod: "GET", requestUrl: path, status, latency },
  });
  const result = summarizeCloudRun([
    request("/order", "3.82s"),
    request("/order", "6.93s", 200, "b"),
    request("/order?view=list", "0.068s"),
    request("/order?_rsc=abc", "9s"),
    request("/order", "9s", 500),
    request("/api/v1/tenants/store/orders/events", "300s"),
    request("/api/v1/tenants/store/orders/48ed8143-7c2a-4a79-9efe-46860d9c8df8", "2s"),
    request("/api/media/tenants/key", "1s", 307),
    request("/api/media/published/key/192.webp", "0.04s"),
    request("/admin/businesses/store/orders?_rsc=abc", "0.025s"),
    request("/", "5s", 307),
    request("/", "0.02s"),
    { timestamp: "2026-12-21T22:53:50Z", textPayload: "Starting new instance. Reason: AUTOSCALING", labels: { instanceId: "a" } },
    { timestamp: "2026-12-21T22:53:40Z", textPayload: "Starting new instance. Reason: DEPLOYMENT_ROLLOUT", labels: { instanceId: "b" } },
  ]);
  expect(result.startupCount).toBe(2);
  expect(result.routes.order200).toMatchObject({
    count: 3, medianMs: 3820, p95Ms: 6930, over2s: 2, over2sPercent: 66.67, over2sNearStart: 1,
  });
  expect(result.routes.orderDetail200).toMatchObject({ count: 1, over2s: 0 });
  expect(result.routes.thumbnail200.medianMs).toBe(40);
  expect(result.routes.media307.medianMs).toBe(1000);
  expect(result.routes.root307.medianMs).toBe(5000);
  expect(result.routes.root200.medianMs).toBe(20);
  expect(result.routes.businessRsc200.medianMs).toBe(25);
  expect(JSON.stringify(result)).not.toContain("48ed8143");
});
