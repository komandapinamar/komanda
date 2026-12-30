-- One pending token per tenant. A newer withdrawal while a purge is in
-- flight must survive the worker's conditional acknowledgement.
ALTER TABLE public.tenants ADD COLUMN storefront_purge_token uuid;
--> statement-breakpoint
CREATE INDEX tenants_storefront_purge_idx ON public.tenants (id)
WHERE storefront_purge_token IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION public.request_storefront_purge() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'tenants' THEN
    NEW.storefront_purge_token := gen_random_uuid();
    RETURN NEW;
  END IF;
  UPDATE public.tenants SET storefront_purge_token = gen_random_uuid()
    WHERE id = CASE WHEN TG_OP = 'INSERT' THEN NEW.tenant_id ELSE OLD.tenant_id END;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purge_identity BEFORE UPDATE OF status, slug, normalized_slug ON public.tenants
FOR EACH ROW WHEN (OLD.status <> NEW.status OR OLD.slug <> NEW.slug OR OLD.normalized_slug <> NEW.normalized_slug)
EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_items AFTER DELETE OR UPDATE OF status, category_id, image_asset_id, video_asset_id, tenant_id
ON public.catalog_items FOR EACH ROW WHEN (OLD.status = 'active')
EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_addon_options AFTER DELETE OR UPDATE OF status, image_asset_id, group_id, tenant_id
ON public.addon_options FOR EACH ROW WHEN (OLD.status = 'active' AND OLD.image_asset_id IS NOT NULL)
EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_addon_groups AFTER DELETE OR UPDATE OF status, tenant_id ON public.addon_groups
FOR EACH ROW WHEN (OLD.status = 'active') EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_item_addon_groups AFTER DELETE OR UPDATE OF item_id, addon_group_id, tenant_id
ON public.item_addon_groups FOR EACH ROW EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_combos AFTER DELETE OR UPDATE OF status, category_id, image_asset_id, tenant_id
ON public.catalog_combos FOR EACH ROW WHEN (OLD.status = 'active')
EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_components AFTER INSERT OR DELETE OR UPDATE ON public.combo_items
FOR EACH ROW EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_categories AFTER DELETE OR UPDATE OF status, tenant_id ON public.catalog_categories
FOR EACH ROW WHEN (OLD.status = 'active') EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_assets AFTER DELETE OR UPDATE OF status, checksum_sha256, storage_key, tenant_id
ON public.media_assets FOR EACH ROW WHEN (OLD.status = 'ready')
EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_locations AFTER DELETE OR UPDATE OF is_primary, status, tenant_id ON public.tenant_locations
FOR EACH ROW EXECUTE FUNCTION public.request_storefront_purge();
--> statement-breakpoint
CREATE TRIGGER purge_sales AFTER DELETE OR UPDATE OF sales_enabled, tenant_id ON public.tenant_settings
FOR EACH ROW EXECUTE FUNCTION public.request_storefront_purge();
