-- Older Core revisions send cash (or omit tender) even for approved Mercado Pago orders.
-- Normalize those inserts while both revisions can receive webhooks and retries.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.orders DROP CONSTRAINT orders_tender_check;
--> statement-breakpoint
CREATE FUNCTION public.orders_set_mercadopago_tender() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  NEW.tender := 'mercadopago';
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER orders_mercadopago_legacy_insert
BEFORE INSERT ON public.orders
FOR EACH ROW WHEN (NEW.source = 'mercadopago_webhook' AND NEW.tender = 'cash')
EXECUTE FUNCTION public.orders_set_mercadopago_tender();
--> statement-breakpoint
-- Include paused periods and earlier refunds. Do not replay payments or cash movements.
UPDATE public.orders AS o
SET tender = 'mercadopago'
FROM public.tenants AS t
WHERE o.tenant_id = t.id AND o.source = 'mercadopago_webhook' AND o.tender = 'cash';
--> statement-breakpoint
ALTER TABLE public.orders
  ADD CONSTRAINT orders_tender_check CHECK (tender IN ('cash','posnet','mercadopago')),
  ADD CONSTRAINT orders_mercadopago_tender_check
    CHECK ((source = 'mercadopago_webhook') = (tender = 'mercadopago'));
