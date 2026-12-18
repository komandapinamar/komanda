ALTER TABLE integration_accounts ADD COLUMN alias_config jsonb, ADD COLUMN alias_scanned_at timestamptz;
--> statement-breakpoint
ALTER TABLE payment_attempts ADD COLUMN alias_quote jsonb, ADD COLUMN alias_expires_at timestamptz,
  ADD CONSTRAINT payment_attempts_alias_check CHECK (
    (alias_quote IS NULL AND alias_expires_at IS NULL) OR
    (alias_quote IS NOT NULL AND alias_expires_at IS NOT NULL AND currency = 'ARS' AND provider_preference_id IS NULL)
  );
--> statement-breakpoint
CREATE UNIQUE INDEX payment_attempts_alias_amount_uidx ON payment_attempts(integration_account_id, amount)
  WHERE alias_quote IS NOT NULL AND status IN ('pending','verification_required');
--> statement-breakpoint
CREATE INDEX payment_attempts_alias_scan_idx ON payment_attempts(tenant_id, created_at)
  WHERE alias_quote IS NOT NULL;
--> statement-breakpoint
ALTER TABLE orders DROP CONSTRAINT orders_tender_check,
  ADD CONSTRAINT orders_tender_check CHECK (tender IN ('cash','posnet','mp_alias'));
