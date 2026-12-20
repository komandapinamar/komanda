import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantMemberships } from "./platform";

export type DraftProposal = {
  id: string;
  expiresAt: string;
  product: { name: string; category: string; price: string; description?: string | null };
};

export const agentGrants = pgTable(
  "agent_grants",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    userId: uuid("user_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    resource: text("resource").notNull(),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri"),
    scopes: text("scopes").array().notNull(),
    challenge: text("challenge").notNull(),
    codeDigest: text("code_digest"),
    accessDigest: text("access_digest"),
    refreshDigest: text("refresh_digest"),
    spentRefresh: text("spent_refresh").array().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    proposal: jsonb("proposal").$type<DraftProposal>(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
    }).onDelete("cascade"),
    index("agent_grants_owner_idx").on(table.tenantId, table.userId),
    check(
      "agent_grants_registered_redirect",
      sql`${table.redirectUri} IS NOT NULL OR ${table.revokedAt} IS NOT NULL`,
    ),
  ],
);
