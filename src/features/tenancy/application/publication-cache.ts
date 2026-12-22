type Entry<T> = {
  revision: number;
  expires: number;
  value: Promise<T>;
  bytes: number;
};

export type CacheResult = "hit" | "miss" | "coalesced";
export type CatalogVariant = "menu" | "api";

// Process-local only. The version must come from the same database snapshot as
// the loader. The cache never resolves a slug, a permission or sales availability.
export class PublicationCache<T> {
  private entries = new Map<string, Entry<T>>();
  private bytes = 0;

  constructor(
    private readonly maxEntries = 64,
    private readonly maxBytes = 16 * 1024 * 1024,
    private readonly ttlMs = 45_000,
  ) {}

  private remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(key);
  }

  private trim() {
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.remove(oldest.value);
    }
  }

  get(
    tenantId: string,
    revision: number,
    variant: CatalogVariant,
    load: () => Promise<T>,
  ): { value: Promise<T>; result: CacheResult } {
    const key = tenantId + ":" + variant;
    const previous = this.entries.get(key);
    if (previous?.revision === revision && previous.expires > Date.now()) {
      this.entries.delete(key);
      this.entries.set(key, previous);
      return { value: previous.value, result: previous.bytes ? "hit" : "coalesced" };
    }
    // A transaction with an older snapshot can arrive after a newer one.
    if (previous && previous.revision > revision) return { value: load(), result: "miss" };
    this.remove(key);
    const entry: Entry<T> = {
      revision,
      // A stalled loader must not pin subsequent requests indefinitely.
      expires: Date.now() + this.ttlMs,
      bytes: 0,
      value: load().then((data) => {
        if (this.entries.get(key) === entry) {
          entry.expires = Date.now() + this.ttlMs;
          entry.bytes = Buffer.byteLength(JSON.stringify(data));
          this.bytes += entry.bytes;
          this.trim();
        }
        return data;
      }).catch((error) => {
        if (this.entries.get(key) === entry) this.remove(key);
        throw error;
      }),
    };
    this.entries.set(key, entry);
    this.trim();
    return { value: entry.value, result: "miss" };
  }
}
