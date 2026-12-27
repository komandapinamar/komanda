-- Combos reuse the add-on groups of products (e.g. the soda of a combo).
-- Additive only: apply before deploying the application that reads this table.
CREATE TABLE "combo_addon_groups" (
  "tenant_id" uuid NOT NULL,
  "combo_id" uuid NOT NULL,
  "addon_group_id" uuid NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "combo_addon_groups_tenant_id_combo_id_addon_group_id_pk" PRIMARY KEY("tenant_id","combo_id","addon_group_id"),
  CONSTRAINT "combo_addon_groups_sort_check" CHECK ("sort_order" >= 0),
  CONSTRAINT "combo_addon_groups_combo_fk" FOREIGN KEY ("tenant_id","combo_id") REFERENCES "public"."catalog_combos"("tenant_id","id") ON DELETE restrict,
  CONSTRAINT "combo_addon_groups_group_fk" FOREIGN KEY ("tenant_id","addon_group_id") REFERENCES "public"."addon_groups"("tenant_id","id") ON DELETE restrict
);
--> statement-breakpoint
ALTER TABLE "combo_addon_groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "combo_addon_groups" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "combo_addon_groups_runtime_isolation" ON "combo_addon_groups" TO komanda_runtime USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "combo_addon_groups_migration_maintenance" ON "combo_addon_groups" TO komanda_migration USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "combo_addon_groups" TO komanda_runtime;
--> statement-breakpoint
GRANT ALL ON TABLE "combo_addon_groups" TO komanda_migration;
