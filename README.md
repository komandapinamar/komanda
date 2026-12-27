# KOMANDA CORE

# Komanda isn't POS software. It's KaaS

Komanda as a service

Komanda is the operating system for modern food businesses.

It connects the entire selling operation - from the moment a customer places an order to the moment that order is prepared, delivered, and completed.

What is KaaS?

KaaS (Komanda as a Service) is our approach to running a food business through a single, connected platform.

Instead of treating ordering, kitchen management, customer interfaces, terminals, and analytics as separate systems, Komanda brings them together into one operation.

Customer
   ↓
Order
   ↓
Komanda
   ↓
Kitchen → Preparation
   ↓
Fulfillment
   ↓
Analytics

## Factura B manual desde el POS

El POS consulta un pedido y solicita la emisión solo al confirmar **Factura B**.
Crear, cobrar o entregar el pedido conserva el flujo de tickets internos.
La [Factura B](https://afipsdk.com/docs/facturasdk/invoice-b/) usa el tipo 6.
Todos los productos de este comercio llevan IVA del 21 % incluido en el precio.
El servidor desglosa neto e IVA sobre el total cobrado después de descuentos.
Por ejemplo, en una venta de $1.210 informa $1.000 netos y $210 de IVA, con
alícuota 5. Los precios de los productos conservan el IVA incluido.
El botón **Imprimir** recupera el mismo comprobante sin enviarlo a emitir otra vez.

1. Aplicá la migración `0041_manual_invoice` antes de habilitar la funcionalidad.
2. En [Factura SDK](https://afipsdk.com/docs/facturasdk/getting-started/), elegí el ambiente de desarrollo y prepará un único emisor responsable inscripto activo para Factura B con certificado y punto de venta. La verificación del emisor en producción genera comprobantes reales.
3. Configurá en el servidor web `AFIPSDK_TENANT_ID` con el UUID del comercio y `AFIPSDK_CUIT` con los 11 dígitos del emisor. Usá `AFIPSDK_ENV=dev` y guardá el token de desarrollo de Factura SDK en `AFIPSDK_ACCESS_TOKEN` mediante el gestor de secretos. La conexión de Codex y la llave de Web Services son independientes.
4. Con datos de prueba, elegí un solo pedido cobrado, cancelá la vista previa y comprobá que no hay factura. Volvé a abrirlo, simulá la emisión y consultá el mismo número desde el historial. El segundo pedido debe seguir disponible para facturar.

La configuración vacía deshabilita la emisión. Solo se habilita producción con
`KOMANDA_ENV=prod`, `AFIPSDK_ENV=prod`, un token de producción y el modo de pruebas apagado.
Mantené las bases de desarrollo y producción separadas. El punto de venta lo asigna Factura SDK.

La [API de comprobantes](https://afipsdk.com/docs/facturasdk/invoices/) recibe
`sync: true`, sin webhook. Si se pierde la respuesta, el operador puede confirmar
el reintento con la clave original. Ante un rechazo, revisá el motivo en el panel
del proveedor. Una devolución en caja no emite una nota de crédito.
El PDF de la factura contiene información privada. Compartilo solo con el destinatario.

## Background Workers

The outbox dispatcher is deployed separately from Next.js and Fastify and never serves traffic.

| Worker | Command | What it does |
| --- | --- | --- |
| Outbox dispatcher | `npm run outbox:dispatch` | Claims pending `outbox_events` with a lease, applies the consumer registered for the event type and publishes the event. Also self-heals a missing kitchen ticket for `print.intent.created`. |

The dispatcher accepts `--once` to run a single round and exit:

```bash
npm run outbox:dispatch -- --once
```

Continuous mode is the default (`OUTBOX_DISPATCH_INTERVAL_MS`). On
`SIGTERM`/`SIGINT` the dispatcher finishes the active round and closes its pool.

For Express / Kiosk, the same process runs a separate loop for
[new cash order alerts via Telegram](TELEGRAM.md). Both paid and pending
orders qualify. Alerts leave payment, fulfillment and revenue unchanged.
They do not require AWS or WhatsApp credentials.

Mercado Pago payments are processed synchronously by the signed webhook. The
endpoint reads the authoritative payment, commits the update, then returns HTTP
200. Failed deliveries are retried by Mercado Pago, not by a periodic payment
worker. Before stopping a separately deployed `komanda-reconcile`, verify a
payment and its webhook delivery against the production endpoint.

### RLS and platform services

The dispatcher scans every tenant's events, and the reconciliation scanner
every tenant's payment attempts. Under forced RLS that requires a policy that
recognizes the platform `service_id`
(`drizzle/0031_platform_service_rls_policies.sql`):

| `app.service_id` | Allows |
| --- | --- |
| `outbox-dispatcher` | Claim, publish and fail events of every tenant |
| `outbox:metrics` | Cross-tenant backlog counters for the health check |
| `payment:reconciliation-scanner` | Read payment attempts of every tenant |

Without that migration applied, the workers run and claim nothing. The
dispatcher detects it and reports `outbox.claim_stalled` instead of failing
silently.

### Event types without a consumer

The outbox also receives events that no consumer handles yet (`order.*`,
`catalog.*`). Those events stay pending on purpose: the health check reports
them separately as "without consumer" so a missing consumer is not confused
with a stalled worker, and they are ready for the consumer that implements
that behaviour later.

## Target Architecture

This repository owns Komanda's operational product: `app.komanda.com`, tenant
storefronts, business administration, catalog, authentication, tenant provisioning,
orders, payments, printing, and authoritative multi-tenant data.

The public acquisition site lives in the separate `komanda-business` repository. It
consumes versioned Core contracts and never accesses this database directly. Future
Expo or other mobile clients consume those same contracts rather than depend on
Next.js pages or Server Actions.

## Current Runtime

Core is the operational source of truth. Storefronts, catalog, authentication,
payments, orders and printing use tenant-scoped PostgreSQL APIs. The former Strapi,
global-admin, global-payment and global-print paths are not part of the runtime.

link a figma: <https://www.figma.com/design/FOgLkQeRY7oDcvaONt6H5A/komanda?node-id=17-48&t=KNZSgvzYHZo4vrVB-1>

## Database

Database infrastructure is declared with OpenTofu under
[`../infra/database`](../infra/database/gcp/RUNBOOK.md). GCP Cloud SQL PostgreSQL
serves staging and production. The non-owner runtime role is created separately with
`npm --prefix src run db:bootstrap-roles` and is verified without `BYPASSRLS`.

Never apply database infrastructure with local state or `-auto-approve` in
production. Follow the reviewed plan and remote-state workflow in the linked
runbook.

## Multi-Tenant Release

The release is clean-start rather than an in-place legacy backfill. Apply the complete
Drizzle chain to an empty environment, provision tenants through the versioned API,
and verify the runtime role and RLS before opening traffic. Migration `0015` refuses
to remove legacy tables if they contain rows.

Health checks are available at `/api/health` and report database, object storage,
Mercado Pago, outbox and printing independently. Rollback uses a Core-compatible
release or a forward fix; the legacy system is not a rollback target.

# MercadoPago API

Merchants normally connect through OAuth. To receive payments on the account
that owns the application, configure one business UUID in
`MERCADOPAGO_OWNER_TENANT_ID`, the expected numeric seller ID in
`MERCADOPAGO_OWNER_SELLER_ID`, and the application's production
`MERCADOPAGO_OWNER_ACCESS_TOKEN` in the server's secret manager. Supply them
to every process that initiates or reconciles payments or receives webhooks.

The business owner must explicitly connect the application account in Settings.
Komanda checks the seller with Mercado Pago before binding the account. Rotating
the token requires a new verification. Disconnecting removes the local link and
leaves the application credential intact. Both modes use the tenant's integration,
signed webhooks and the public origin (`KOMANDA_PUBLIC_BASE_URL`).

## Local Printing

`komanda-desktop` is the supported local agent for network ESC/POS printers. Pair it
from the Backoffice with a one-time four-digit code, configure enabled printer
profiles, and install the Windows or Arch Linux package. The agent keeps its token in
OS-protected storage, polls the durable Core print queue, and sends independent TCP
connections to printer port 9100. Telpo-integrated printers remain owned by the
Android client and are never discovered by the desktop agent.

# Data Modelling

The authoritative model is PostgreSQL. Every catalog, cart, payment, order and
printing record carries an explicit tenant boundary and is protected by RLS.

## Environment Variables

Two variables replace the previous duplicates:

- `KOMANDA_ENV` (`prod` | `stg` | `test`) is the only environment switch the
  application reads (`src/lib/config/environment.ts`). `NODE_ENV` is left to
  Next.js and the test runner; do not set it in env files.
- `KOMANDA_PUBLIC_BASE_URL` is the only public origin: it drives storefront
  subdomains (`<slug>.<host>`), proxy tenant resolution, email links, problem
  type URIs and Mercado Pago `back_urls`/webhooks. It is read at runtime, so the
  same image works on staging and production. Client components receive the root
  domain as a prop instead of reading env vars.

## Deployment Configuration

Core uses the environment examples in `src/.env.staging.example` and
`src/.env.production.example`. Apply migrations with `DATABASE_DIRECT_URL`, run
`npm --prefix src run db:verify-roles:test` with the runtime URL, then deploy the
application using `DATABASE_URL` as `komanda_runtime`. The runtime role must never
be the migration owner and must not have `BYPASSRLS`.

Password recovery sends single-use reset links through Resend. Configure
`IDENTITY_VERIFICATION_RESEND_KEY`, `IDENTITY_VERIFICATION_FROM_EMAIL` and
`KOMANDA_PUBLIC_BASE_URL` on the application runtime. The sender domain must be
verified in Resend (Domains → DNS records): calls from an unverified domain fail
with `403` and the reset mail is never delivered. The domain used by Komanda is
`kda.ar`; add the `resend._domainkey` TXT, the `send` MX/TXT pair and the `rsend`
CNAME in Cloudflare as **DNS only**, then run Verify in Resend. The failure is
logged as `[password-recovery] delivery failed:` with the provider message while
the public endpoint keeps answering generically to avoid account enumeration.

Order notifications use AWS End User Messaging Social through the shared outbox process. See the [AWS production runbook](infra/aws/production/README.md) for setup.

# Infrasture and use cases

This project is intended to be used in any part of the ticketing process: kitchen, app/client menu, in the storefronts.
For dashboard access we have a segregation of roles, so the user can only access the information that is needed for their role.
For the menu anyone can access it, but for the kitchen and dashboard, the user needs to be authenticated and have the correct role to access it.

## Local Media Storage

The catalog media flow uses S3-compatible storage. Start MinIO from this
repository before running the app:

```bash
docker compose up -d
npm --prefix src run dev
```

The compose setup creates `komanda-dev-media` and enables anonymous reads for
local previews. `src/.env.local` contains the matching `OBJECT_STORAGE_*`
configuration. Use a private bucket plus a CDN/public media origin in staging
and production, setting `OBJECT_STORAGE_PUBLIC_BASE_URL` accordingly.
## Grafana Cloud telemetry (required)

Server observability is part of the runtime contract, not a feature flag. The
deployment `.env` only selects the profile:

```sh
KOMANDA_ENV=prod            # prod | stg | test
KOMANDA_SECRETS_DIR=/run/secrets/komanda
```

Every variable and secret the app consumes is declared in
`src/lib/config/index.ts`. Values are mounted as secret files (see
`secrets/README.md`), never committed. `prod` and `stg` fail fast when a
required value is missing, including the Grafana **OTLP base endpoint**
(`https://…/otlp`), its authorization headers and `KOMANDA_TELEMETRY_IDENTIFIER_KEY`
(at least 32 characters, shared by the deployed services). `test` never exports
unless you point it at an explicit endpoint.

What leaves the process: operation names, outcomes, durations, finite event
counters and HMAC-SHA256 hashed identifiers. Request bodies, ticket/payment
payloads, customer data, URLs, SQL, tokens and error strings are never exported.
Traces are independent operation roots: there is no continuous checkout-to-printer
trace. Instrumentation is Node-only, so edge/middleware execution is not covered.
Compose assigns `komanda-web`, `komanda-fastify` and `komanda-outbox`
identities plus a 30-second stop grace period.

Rebuild and redeploy after pulling this change: it adds runtime dependencies and
`src/instrumentation.ts`, so environment changes alone are not enough. Outbound
HTTPS to the OTLP gateway is required.

The operator runbook lives in the Komanda workspace repository, not in this
clone: `docs/telemetria.md`, with dashboards and alert templates under
`infra/monitoring/`. Import `komanda-operations.json` into Grafana Cloud. If
Grafana stays empty, check the startup `[telemetry]` line, the token/header
syntax, the environment profile and the VPS egress path.

Rollback: deploy the previous image or fix the configuration. Telemetry cannot
be switched off in `prod`/`stg`, but export failures never block checkout,
payments or printing. No database migration or API/client change is required.

Production infrastructure: [AWS deployment with OpenTofu](infra/aws/production/README.md).
