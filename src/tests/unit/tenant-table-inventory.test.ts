import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "@/db/schema";
import { EXPECTED_PROTECTED_TABLES, REQUIRED_TENANT_NOT_NULL_TABLES } from "@/scripts/verify-database-roles";

it("keeps the required tenant isolation checks aligned with the versioned schema", () => {
  const tables = Object.values(schema).filter(value => is(value, Table));
  const referenceTables = new Set(["plan_definitions", "global_product_catalog"]);
  const protectedTables = tables.map(getTableName).filter(name => !referenceTables.has(name));
  const tenantTables = tables.filter(table =>
    Object.values(getTableColumns(table)).some(column => column.name === "tenant_id" && column.notNull),
  );
  expect([...EXPECTED_PROTECTED_TABLES].sort()).toEqual(protectedTables.sort());
  expect([...REQUIRED_TENANT_NOT_NULL_TABLES].sort()).toEqual(tenantTables.map(getTableName).sort());
});
