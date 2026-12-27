# Komanda Core Runtime

## Deployment Order

1. Apply reviewed SQL migrations with `DATABASE_DIRECT_URL`.
2. Bootstrap and verify `komanda_runtime` without `BYPASSRLS`.
3. Deploy Core with versioned APIs and health checks enabled.
4. Run producer contracts, tenant-isolation and database compatibility suites.
5. Run staging restore and load gates before production.

Steps 1-2 are what `pnpm db:prepare` performs, and it requires `KOMANDA_ENV`,
`DATABASE_EXPECTED_HOST` and (for production) the confirmation token. `pnpm db:init` is a
convenience bootstrap that refuses any non-local host; it has no production gate.

> For the full database lifecycle, manual RLS policies, security barrier views, and reproducible setup guide, see `docs/base-de-datos.md` in the workspace.

## Database retention

The daily GitHub Actions workflow runs `npm run db:maintenance:retention` at
15:00 UTC when the repository has a `DATABASE_DIRECT_URL` Actions secret.
Use a direct connection that can perform cross-tenant maintenance. For a
private database, schedule the command inside its network instead.

Without the secret, scheduled runs post a warning and skip pruning. Manual
runs fail with a configuration error. A configured run still fails on any
connection or SQL error. Core CI exercises the same command against its
temporary PostgreSQL database without using production credentials.

## Tenant Boundary

All operational routes use the versioned tenant-aware APIs. There is no initial-tenant
fallback, global admin credential, global payment token, or global print token.

## Health And Rollback

`/api/health` reports database, object storage, Mercado Pago, outbox and printing
separately. Mercado Pago outage blocks new online sessions only; printing outage
keeps jobs recoverable through leases; acquisition outage does not affect existing
tenants.

Rollback after Core writes begin must use a Core-compatible release or a forward fix
under maintenance; the legacy system is not a rollback target.
