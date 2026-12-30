ALTER TABLE "billing_documents"
  ADD COLUMN "factura_sdk" jsonb,
  ALTER COLUMN "point_of_sale" DROP NOT NULL,
  ALTER COLUMN "document_number" DROP NOT NULL,
  ADD CONSTRAINT "billing_documents_authorization_check" CHECK (
    ("point_of_sale" IS NOT NULL AND "document_number" IS NOT NULL) OR
    ("point_of_sale" IS NULL AND "document_number" IS NULL AND
     "document_type" = 'factura_b' AND "factura_sdk" IS NOT NULL AND
     "fiscal_status" IN ('pending_arca', 'rejected_arca'))
  );
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_documents_manual_order_key"
  ON "billing_documents" ("tenant_id", "order_id") WHERE "factura_sdk" IS NOT NULL;
