ALTER TABLE "tenant_settings"
  ADD COLUMN "owner_cash_alert_telegram_chat_id" text,
  ADD COLUMN "owner_cash_alert_telegram_linked_at" timestamptz,
  ADD COLUMN "telegram_link_digest" text,
  ADD COLUMN "telegram_link_expires_at" timestamptz,
  ADD CONSTRAINT "tenant_settings_telegram_chat_check" CHECK (
    ("owner_cash_alert_telegram_chat_id" IS NULL) = ("owner_cash_alert_telegram_linked_at" IS NULL)
    AND ("owner_cash_alert_telegram_chat_id" IS NULL OR "owner_cash_alert_telegram_chat_id" ~ '^[1-9][0-9]{0,15}$')
  ),
  ADD CONSTRAINT "tenant_settings_telegram_link_check" CHECK (
    ("telegram_link_digest" IS NULL) = ("telegram_link_expires_at" IS NULL)
    AND ("telegram_link_digest" IS NULL OR ("owner_cash_alert_telegram_chat_id" IS NULL AND "telegram_link_digest" ~ '^[a-f0-9]{64}$'))
  );
