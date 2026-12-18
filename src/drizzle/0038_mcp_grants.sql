CREATE TABLE public.mcp_grants (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  resource text NOT NULL,
  client_id text NOT NULL,
  scopes text[] NOT NULL,
  challenge text NOT NULL,
  code_digest text,
  access_digest text,
  refresh_digest text,
  spent_refresh text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  access_expires_at timestamptz,
  revoked_at timestamptz,
  proposal jsonb,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES public.tenant_memberships (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES public.tenant_memberships (tenant_id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX mcp_grants_owner_idx ON public.mcp_grants (tenant_id, user_id);
--> statement-breakpoint
ALTER TABLE public.mcp_grants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.mcp_grants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY mcp_grants_runtime_isolation ON public.mcp_grants TO komanda_runtime
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
-- Bootstrap only the matching identity from a credential. No cross-tenant writes.
CREATE POLICY mcp_grants_credential_lookup ON public.mcp_grants FOR SELECT TO komanda_runtime
  USING (current_setting('app.mcp_digest', true) IN (code_digest, access_digest, refresh_digest)
    OR current_setting('app.mcp_digest', true) = ANY(spent_refresh));
--> statement-breakpoint
CREATE POLICY mcp_grants_migration_maintenance ON public.mcp_grants TO komanda_migration
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_grants TO komanda_runtime;
--> statement-breakpoint
GRANT ALL ON public.mcp_grants TO komanda_migration;
