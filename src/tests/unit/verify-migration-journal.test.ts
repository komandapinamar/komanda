import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it, vi } from "vitest";
import { verifyMigrationJournal } from "../../scripts/verify-migration-journal";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({
  Pool: class {
    query = query;
    async end() {}
  },
}));

const fresh = readMigrationFiles({ migrationsFolder: "./drizzle" })
  .map((migration) => ({ hash: migration.hash, created_at: String(migration.folderMillis) }));
const legacy = {
  hash: "28bc1b1d13b3a911556e6ab1f36aa7f460c52e5b123a0defe12087ed303e46c5",
  created_at: "1794580314923",
};
const deployed = [...fresh.slice(0, 30), legacy, ...fresh.slice(30)];

function verify(rows: typeof fresh) {
  query.mockResolvedValueOnce({ rows: [{ journal: "drizzle.__drizzle_migrations" }] })
    .mockResolvedValueOnce({ rows });
  return verifyMigrationJournal({ connectionString: "test", requireComplete: true });
}

it("recognizes fresh installs and the exact historical 0030 entry", async () => {
  await expect(verify(fresh)).resolves.toMatchObject({ pendingCount: 0 });
  await expect(verify(deployed)).resolves.toMatchObject({ pendingCount: 0 });
});

it("rejects changed, duplicated or missing migrations even with the production entry", async () => {
  const tampered = deployed.map((m) => m === legacy ? { ...m, hash: "unrecognized" } : m);
  await expect(verify(tampered)).rejects.toThrow(/indexes: 30/);
  await expect(verify([...deployed, legacy])).rejects.toThrow(/migrations/);
  await expect(verify(deployed.slice(0, -1))).rejects.toThrow(/incomplete/);
});
