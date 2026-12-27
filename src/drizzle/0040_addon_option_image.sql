ALTER TABLE "addon_options" ADD COLUMN "image_asset_id" uuid;
--> statement-breakpoint
ALTER TABLE "addon_options" ADD CONSTRAINT "addon_options_image_fk"
  FOREIGN KEY ("tenant_id", "image_asset_id") REFERENCES "media_assets" ("tenant_id", "id")
  ON DELETE RESTRICT;
