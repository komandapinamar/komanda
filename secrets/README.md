# Komanda secrets directory

`src/lib/config/index.ts` is the source of truth for every variable and secret
the runtime consumes. This directory only holds the **values**.

It is gitignored except for the `*.example` templates:

```
secrets/komanda/
  prod.env        # real values for prod  (chmod 600)
  test.env        # isolated test values   (chmod 600)
  DATABASE_URL    # optional per-variable file (content is the value)
```

You can use either the per-environment `prod.env`/`test.env` file, per-variable
files, or both. `process.env` takes precedence over file contents, so
systemd/CI can override a value without editing the files.

## Local testing

For `npm run dev` or Drizzle migrations, put local values in `src/.env.local`.
For the test suite, see `src/.env.test.example`. Use `test.env` here only when
you want the runtime to load secrets from a directory:

```sh
# From the repository root
cp secrets/komanda/test.env.example secrets/komanda/test.env
chmod 700 secrets secrets/komanda
chmod 600 secrets/komanda/test.env

cd src
KOMANDA_ENV=test KOMANDA_SECRETS_DIR=../secrets/komanda npm run config:check
```

Use an isolated test database and test credentials. Leave the OTLP endpoint
unset unless you're testing telemetry against a dedicated collector.

## VPS deployment

From the repository root:

```sh
mkdir -p secrets/komanda
cp secrets/komanda/prod.env.example secrets/komanda/prod.env
chmod 700 secrets secrets/komanda
chmod 600 secrets/komanda/prod.env
```

Then fill `secrets/komanda/prod.env` and edit the runtime env file:

```sh
# src/.env.production
KOMANDA_ENV=prod
KOMANDA_SECRETS_DIR=/run/secrets/komanda
```

`docker-compose.prod.yml` mounts `./secrets/komanda` read-only at
`/run/secrets/komanda` for `web`, `fastify`, `worker-outbox` and
`worker-reconcile`, so the path inside the container is identical to the VPS.
Verify the mount before starting:

```sh
docker compose -f docker-compose.prod.yml config
```

The resulting tree on the server is:

```
/srv/komanda/
  secrets/komanda/prod.env      # 600, owned by the deploying user
  src/.env.production           # KOMANDA_ENV=prod + KOMANDA_SECRETS_DIR
```

Rules:

- `chmod 700` the directories and `600` the files.
- Never commit real values. Only `*.example` templates are versioned.
- Keep production credentials separate from test credentials.

Validate without printing values:

```sh
cd src
KOMANDA_ENV=prod KOMANDA_SECRETS_DIR=../secrets/komanda npm run config:check
```
