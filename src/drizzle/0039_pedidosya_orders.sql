ALTER TABLE tenant_settings ADD COLUMN pedidos_ya_sync jsonb;
--> statement-breakpoint
ALTER TABLE orders
  ADD COLUMN pedidos_ya jsonb,
  ADD COLUMN pedidos_ya_retry_at timestamptz,
  DROP CONSTRAINT orders_source_check,
  DROP CONSTRAINT orders_tender_check,
  DROP CONSTRAINT orders_fulfillment_status_check;
--> statement-breakpoint
ALTER TABLE orders
  ADD CONSTRAINT orders_source_check CHECK (source IN ('mercadopago_webhook', 'admin_direct', 'storefront_cash', 'pedidosya')),
  ADD CONSTRAINT orders_tender_check CHECK (tender IN ('cash', 'posnet', 'pedidosya')),
  ADD CONSTRAINT orders_fulfillment_status_check CHECK (fulfillment_status IN ('awaiting_acceptance', 'approved', 'preparing', 'ready', 'delivered', 'cancelled')),
  ADD CONSTRAINT orders_pedidos_ya_check CHECK (
    (source = 'pedidosya') = (pedidos_ya IS NOT NULL)
    AND (source = 'pedidosya') = (tender = 'pedidosya')
    AND (source = 'pedidosya' OR (fulfillment_status <> 'awaiting_acceptance' AND pedidos_ya_retry_at IS NULL))
  );
--> statement-breakpoint
CREATE INDEX orders_pedidos_ya_due_idx ON orders (tenant_id, pedidos_ya_retry_at)
  WHERE pedidos_ya_retry_at IS NOT NULL;
