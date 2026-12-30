-- Independent from the optimistic row versions. Updates take the tenant lock,
-- so writers cannot commit a new publication without advancing its revision.
ALTER TABLE public.tenants
  ADD COLUMN catalog_revision bigint NOT NULL DEFAULT 1 CHECK (catalog_revision > 0),
  ADD COLUMN public_directory_entry jsonb;
--> statement-breakpoint
CREATE FUNCTION public.storefront_identity_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.catalog_revision := OLD.catalog_revision + 1;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER storefront_identity_changed
BEFORE UPDATE OF name, slug, normalized_slug, status, preset, default_currency, default_timezone
ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.storefront_identity_changed();
--> statement-breakpoint
-- Only fields already displayed by the public directory. Visibility also
-- requires an active tenant and confirmed coordinates at read time.
CREATE FUNCTION public.storefront_directory_entry(business uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'locationName', l.name,
    'address', jsonb_build_object('lat', l.address->'lat', 'lng', l.address->'lng',
                                  'formattedAddress', l.address->'formattedAddress'),
    'openingHours', l.opening_hours,
    'contactPhone', s.contact_phone,
    'categoriesCount', (SELECT count(*) FROM public.catalog_categories c
                        WHERE c.tenant_id = business AND c.status = 'active')
  )
  FROM public.tenant_locations l
  JOIN public.tenant_settings s ON s.tenant_id = l.tenant_id
  WHERE l.tenant_id = business AND l.is_primary AND l.status = 'active'
    AND s.sales_enabled AND jsonb_typeof(l.address->'lat') = 'number'
    AND jsonb_typeof(l.address->'lng') = 'number'
    AND EXISTS (SELECT 1 FROM public.catalog_items i
                WHERE i.tenant_id = business AND i.status = 'active')
$$;
--> statement-breakpoint
CREATE FUNCTION public.storefront_publication_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  business uuid;
  refresh_directory boolean := TG_TABLE_NAME IN ('tenant_locations', 'tenant_settings');
BEGIN
  IF TG_TABLE_NAME IN ('catalog_items', 'catalog_categories') THEN
    refresh_directory := CASE TG_OP
      WHEN 'INSERT' THEN NEW.status = 'active'
      WHEN 'DELETE' THEN OLD.status = 'active'
      ELSE NEW.status <> OLD.status OR NEW.tenant_id <> OLD.tenant_id
    END;
  END IF;

  -- Ordinary writes affect a single tenant. Also handle administrative moves.
  FOR business IN
    SELECT DISTINCT id FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.tenant_id END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.tenant_id END
    ]) AS affected(id) WHERE id IS NOT NULL ORDER BY id
  LOOP
    UPDATE public.tenants SET catalog_revision = catalog_revision + 1 WHERE id = business;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Missing storefront publication authority';
    END IF;
    -- After acquiring the lock, use a fresh statement snapshot for the projection.
    IF refresh_directory THEN
      UPDATE public.tenants SET public_directory_entry = public.storefront_directory_entry(business)
      WHERE id = business;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'catalog_categories', 'catalog_items', 'catalog_combos', 'combo_items',
    'addon_groups', 'addon_options', 'item_addon_groups', 'media_assets',
    'tenant_settings', 'tenant_locations'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER storefront_publication_changed AFTER INSERT OR UPDATE OR DELETE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.storefront_publication_changed()', relation);
  END LOOP;
END;
$$;
--> statement-breakpoint
UPDATE public.tenants SET public_directory_entry = public.storefront_directory_entry(id);
