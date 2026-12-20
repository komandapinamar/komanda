ALTER TABLE tenant_settings
  ADD COLUMN pedidos_ya_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN pedidos_ya_markup integer NOT NULL DEFAULT 0
    CONSTRAINT tenant_settings_pedidos_ya_markup_check CHECK (pedidos_ya_markup BETWEEN 0 AND 100);
