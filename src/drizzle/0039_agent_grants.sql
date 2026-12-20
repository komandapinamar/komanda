-- Keep the applied journal intact. A change of audience requires fresh consent.
ALTER TABLE public.mcp_grants RENAME TO agent_grants;
--> statement-breakpoint
ALTER TABLE public.agent_grants RENAME CONSTRAINT mcp_grants_pkey TO agent_grants_pkey;
--> statement-breakpoint
ALTER TABLE public.agent_grants RENAME CONSTRAINT mcp_grants_tenant_id_membership_id_fkey TO agent_grants_tenant_id_membership_id_fkey;
--> statement-breakpoint
ALTER TABLE public.agent_grants RENAME CONSTRAINT mcp_grants_tenant_id_user_id_fkey TO agent_grants_tenant_id_user_id_fkey;
--> statement-breakpoint
ALTER INDEX public.mcp_grants_owner_idx RENAME TO agent_grants_owner_idx;
--> statement-breakpoint
ALTER POLICY mcp_grants_runtime_isolation ON public.agent_grants RENAME TO agent_grants_runtime_isolation;
--> statement-breakpoint
ALTER POLICY mcp_grants_migration_maintenance ON public.agent_grants RENAME TO agent_grants_migration_maintenance;
--> statement-breakpoint
DROP POLICY mcp_grants_credential_lookup ON public.agent_grants;
--> statement-breakpoint
CREATE POLICY agent_grants_credential_lookup ON public.agent_grants FOR SELECT TO komanda_runtime
  USING (current_setting('app.agent_digest', true) IN (code_digest, access_digest, refresh_digest)
    OR current_setting('app.agent_digest', true) = ANY(spent_refresh));
--> statement-breakpoint
UPDATE public.agent_grants SET revoked_at = coalesce(revoked_at, now()),
  proposal = NULL, code_digest = NULL, refresh_digest = NULL, access_digest = NULL, spent_refresh = '{}';
--> statement-breakpoint
ALTER TABLE public.agent_grants ADD COLUMN redirect_uri text,
  ADD CONSTRAINT agent_grants_registered_redirect CHECK (redirect_uri IS NOT NULL OR revoked_at IS NOT NULL);
