import { readMigrationFiles } from "drizzle-orm/migrator";
import { Pool } from "pg";

type AppliedMigration = {
  hash: string;
  created_at: string;
};

// Production ran 0030_add_addon_option_image before it was removed from main.
// Verify that immutable entry in place, without replaying it on new databases.
const legacy0030 = {
  folderMillis: 1794580314923,
  hash: "28bc1b1d13b3a911556e6ab1f36aa7f460c52e5b123a0defe12087ed303e46c5",
};

export async function verifyMigrationJournal(input: {
  connectionString: string;
  migrationsFolder?: string;
  requireComplete?: boolean;
}) {
  const migrations: Array<{ folderMillis: number; hash: string }> = readMigrationFiles({
    migrationsFolder: input.migrationsFolder ?? "./drizzle",
  });
  const pool = new Pool({ connectionString: input.connectionString, max: 1 });

  try {
    const relation = await pool.query<{ journal: string | null }>(
      "select to_regclass('drizzle.__drizzle_migrations')::text as journal",
    );
    const applied = relation.rows[0]?.journal
      ? await pool.query<AppliedMigration>(
          `select hash, created_at::text
           from drizzle.__drizzle_migrations
           order by created_at`,
        )
      : { rows: [] as AppliedMigration[] };

    if (
      applied.rows[30]?.created_at === String(legacy0030.folderMillis) &&
      migrations[29]?.folderMillis === 1793286400000 &&
      migrations[30]?.folderMillis === 1794666714923
    ) {
      migrations.splice(30, 0, legacy0030);
    }

    if (applied.rows.length > migrations.length) {
      throw new Error(
        `Database has ${applied.rows.length} migrations but the source contains ${migrations.length}.`,
      );
    }

    const mismatches = applied.rows.flatMap((remote, index) => {
      const local = migrations[index];
      if (
        local &&
        remote.hash === local.hash &&
        remote.created_at === String(local.folderMillis)
      ) {
        return [];
      }
      return [index];
    });
    if (mismatches.length > 0) {
      throw new Error(
        `Applied migration journal differs from source at indexes: ${mismatches.join(", ")}.`,
      );
    }
    if (input.requireComplete && applied.rows.length !== migrations.length) {
      throw new Error(
        `Migration journal is incomplete: applied ${applied.rows.length} of ${migrations.length}.`,
      );
    }

    return {
      sourceCount: migrations.length,
      appliedCount: applied.rows.length,
      pendingCount: migrations.length - applied.rows.length,
    };
  } finally {
    await pool.end();
  }
}

async function main() {
  const connectionString = process.env.DATABASE_DIRECT_URL;
  if (!connectionString) throw new Error("DATABASE_DIRECT_URL is required.");
  const result = await verifyMigrationJournal({
    connectionString,
    requireComplete: process.env.DATABASE_MIGRATION_REQUIRE_COMPLETE !== "0",
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1]?.endsWith("verify-migration-journal.ts")) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Migration journal verification failed."}\n`,
    );
    process.exitCode = 1;
  });
}
