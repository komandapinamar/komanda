export type KitchenPace = "fast" | "delayed";
export type KitchenSnapshot = { items: Record<string, KitchenPace> };

export type KitchenSample = {
  productId: string;
  elapsedSeconds: number;
  // null means the order is still in the kitchen.
  readySecondsAgo: number | null;
};

const FAST_SECONDS = 10 * 60;
const DELAY_SECONDS = 20 * 60;
const RECENT_SECONDS = 30 * 60;
const FRESH_SECONDS = 10 * 60;

function productPace(samples: KitchenSample[]): KitchenPace | undefined {
  const pending = samples.filter(sample => sample.readySecondsAgo === null);
  if (pending.filter(sample => sample.elapsedSeconds >= DELAY_SECONDS).length >= 2) {
    return "delayed";
  }

  const recent = samples
    .filter(sample => sample.readySecondsAgo !== null &&
      sample.readySecondsAgo >= 0 && sample.readySecondsAgo <= RECENT_SECONDS)
    .sort((a, b) => a.readySecondsAgo! - b.readySecondsAgo!)
    .slice(0, 3);
  if (recent.length < 3 || recent[0].readySecondsAgo! > FRESH_SECONDS) return;

  if (recent.every(sample => sample.elapsedSeconds <= FAST_SECONDS) &&
      pending.every(sample => sample.elapsedSeconds < FAST_SECONDS)) {
    return "fast";
  }
  if (recent[0].elapsedSeconds >= DELAY_SECONDS &&
      recent.filter(sample => sample.elapsedSeconds >= DELAY_SECONDS).length >= 2) {
    return "delayed";
  }
}

export function kitchenSnapshot(samples: KitchenSample[]): KitchenSnapshot {
  const byProduct = new Map<string, KitchenSample[]>();
  for (const sample of samples) {
    if (sample.elapsedSeconds <= 0) continue;
    const group = byProduct.get(sample.productId) ?? [];
    group.push(sample);
    byProduct.set(sample.productId, group);
  }

  const items: KitchenSnapshot["items"] = {};
  for (const [id, group] of byProduct) {
    const pace = productPace(group);
    if (pace) items[id] = pace;
  }
  return { items };
}
