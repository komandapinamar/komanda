ALTER TABLE payment_attempts ADD COLUMN debin jsonb,
  ADD COLUMN debin_expires_at timestamptz,
  ADD COLUMN debin_next_check_at timestamptz,
  ADD CONSTRAINT payment_attempts_debin_check CHECK (
    (debin IS NULL AND debin_expires_at IS NULL AND debin_next_check_at IS NULL) OR
    (debin IS NOT NULL AND debin_expires_at IS NOT NULL AND currency = 'ARS' AND provider_preference_id IS NULL)
  );
--> statement-breakpoint
CREATE UNIQUE INDEX payment_attempts_debin_origin_uidx ON payment_attempts ((debin->>'originId')) WHERE debin IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX payment_attempts_debin_id_uidx ON payment_attempts (provider_payment_id) WHERE debin IS NOT NULL;
--> statement-breakpoint
CREATE INDEX payment_attempts_debin_check_idx ON payment_attempts (debin_next_check_at) WHERE debin_next_check_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE orders DROP CONSTRAINT orders_tender_check, DROP CONSTRAINT orders_source_check,
  ADD CONSTRAINT orders_tender_check CHECK (tender IN ('cash','posnet','debin_spot')),
  ADD CONSTRAINT orders_source_check CHECK (source IN ('mercadopago_webhook','admin_direct','storefront_cash','debin_spot'));
