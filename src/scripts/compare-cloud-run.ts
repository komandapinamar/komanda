import { readFileSync } from "node:fs";
import { summarizeCloudRun } from "./cloud-run-metrics";

function readWindow(path: string) {
  const entries = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(entries)) throw new Error("Expected a Cloud Logging JSON array.");
  return summarizeCloudRun(entries);
}

const [baseline, trial, ...costs] = process.argv.slice(2);
if (!baseline || !trial || ![0, 2].includes(costs.length) ||
    costs.some((s) => !s.trim() || !Number.isFinite(Number(s)))) {
  throw new Error("Expected baseline.json trial.json [baselineCost trialCost]");
}

process.stdout.write(JSON.stringify({
  baseline: readWindow(baseline),
  trial: readWindow(trial),
  costDifference: costs.length ? Number((Number(costs[1]) - Number(costs[0])).toFixed(6)) : null,
}, null, 2) + "\n");
