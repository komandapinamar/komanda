ALTER TABLE users ADD COLUMN business_welcome_seen boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE FUNCTION activate_business_on_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tenants SET status = 'active', activated_at = now(), updated_at = now(), version = version + 1
    WHERE id = NEW.tenant_id AND status = 'onboarding';
  IF FOUND THEN
    UPDATE tenant_settings SET sales_enabled = true, updated_at = now(), version = version + 1
      WHERE tenant_id = NEW.tenant_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activate_business_on_publication
AFTER INSERT OR UPDATE OF status ON catalog_items FOR EACH ROW
WHEN (NEW.status = 'active') EXECUTE FUNCTION activate_business_on_publication();
--> statement-breakpoint
WITH activated AS (
  UPDATE tenants t SET status = 'active', activated_at = now(), updated_at = now(), version = version + 1
  WHERE t.status = 'onboarding' AND EXISTS (
    SELECT 1 FROM catalog_items i WHERE i.tenant_id = t.id AND i.status = 'active'
  ) RETURNING t.id
)
UPDATE tenant_settings s SET sales_enabled = true, updated_at = now(), version = version + 1
FROM activated WHERE s.tenant_id = activated.id;
