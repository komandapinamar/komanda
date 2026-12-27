-- Preserve previous MP-only exclusions. Do not hide any other historical activity.
ALTER TABLE public.tenants
  ADD COLUMN analytics_exclusions tstzmultirange NOT NULL DEFAULT '{}';
--> statement-breakpoint
-- The existing analytics items and activity views already use this view.
CREATE OR REPLACE VIEW public.v_analytics_orders
WITH (security_barrier = true) AS
SELECT o.id AS order_id, o.tenant_id, o.location_id, o.purchase_number,
       o.source, o.fulfillment_status, o.payment_status, o.tender,
       o.subtotal, o.discount_total, o.total, o.currency,
       o.created_at, o.approved_at, o.delivered_at
FROM public.orders o
JOIN public.tenants t ON t.id = o.tenant_id
WHERE NOT (o.created_at <@ t.analytics_exclusions)
  AND (o.source <> 'mercadopago_webhook' OR NOT (o.created_at <@ t.mp_analytics_exclusions));
