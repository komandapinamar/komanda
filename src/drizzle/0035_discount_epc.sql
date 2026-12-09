ALTER TABLE "discounts" ADD COLUMN "epc" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "discounts_tenant_epc_key" ON "discounts" ("tenant_id", "epc") WHERE "deleted_at" IS NULL;
