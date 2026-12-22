import { readFileSync } from "node:fs";
import { cloudRunCostDifference, summarizeCloudRun } from "./cloud-run-metrics";

function readWindow(path: string) {
  const entries = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(entries)) throw new Error("Expected a Cloud Logging JSON array.");
  return summarizeCloudRun(entries);
}

const [baseline, trial, ...costs] = process.argv.slice(2);
if (!baseline || !trial) {
  throw new Error("Expected baseline.json trial.json [baselineCost trialCost]");
}

const costDifference = cloudRunCostDifference(costs);
process.stdout.write(JSON.stringify({
  baseline: readWindow(baseline),
  trial: readWindow(trial),
  costDifference,
}, null, 2) + "\n");
