-- Disjoint [pause, resume) intervals. An unbounded upper end means still paused.
ALTER TABLE public.tenants
  ADD COLUMN mp_analytics_exclusions tstzmultirange NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE OR REPLACE VIEW public.v_analytics_orders
WITH (security_barrier = true) AS
SELECT o.id AS order_id, o.tenant_id, o.location_id, o.purchase_number,
       o.source, o.fulfillment_status, o.payment_status, o.tender,
       o.subtotal, o.discount_total, o.total, o.currency,
       o.created_at, o.approved_at, o.delivered_at
FROM public.orders o
JOIN public.tenants t ON t.id = o.tenant_id
WHERE o.source <> 'mercadopago_webhook'
   OR NOT (o.created_at <@ t.mp_analytics_exclusions);
--> statement-breakpoint
CREATE OR REPLACE VIEW public.v_analytics_order_items
WITH (security_barrier = true) AS
SELECT l.id AS order_line_id, l.tenant_id, l.order_id, l.name AS item_name,
       l.quantity, l.unit_price, l.line_total, l.created_at
FROM public.order_lines l
JOIN public.v_analytics_orders o
  ON o.tenant_id = l.tenant_id AND o.order_id = l.order_id;
--> statement-breakpoint
CREATE OR REPLACE VIEW public.v_analytics_tenant_activity
WITH (security_barrier = true) AS
SELECT t.id AS tenant_id, t.name AS tenant_name, t.status AS tenant_status,
       t.preset AS tenant_preset,
       EXISTS (SELECT 1 FROM public.cash_shifts cs
               WHERE cs.tenant_id = t.id AND cs.status = 'open') AS has_open_cash_shift,
       (SELECT count(*)::int FROM public.print_agents pa
        WHERE pa.tenant_id = t.id AND pa.status = 'active'
          AND pa.last_seen_at >= NOW() - INTERVAL '15 minutes') AS active_printers_count,
       (SELECT count(*)::int FROM public.v_analytics_orders o
        WHERE o.tenant_id = t.id
          AND o.created_at >= date_trunc('day', NOW() AT TIME ZONE t.default_timezone)) AS orders_today_count,
       (SELECT max(o.created_at) FROM public.v_analytics_orders o
        WHERE o.tenant_id = t.id) AS last_order_at
FROM public.tenants t;
