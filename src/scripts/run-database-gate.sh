#!/bin/sh
set -eu

case "${KOMANDA_ENV:-${KOMANDA_ENVIRONMENT:-}}" in
  prod|production) DB_ENVIRONMENT=production ;;
  stg|staging) DB_ENVIRONMENT=staging ;;
  *) echo "KOMANDA_ENV (prod or stg) is required." >&2; exit 1 ;;
esac
: "${DATABASE_PROVIDER:=gcp}"
: "${DATABASE_PREPARE_REPORT:=/tmp/${DB_ENVIRONMENT}-database-readiness.json}"
: "${DATABASE_RESTORE_REPORT:=/tmp/${DB_ENVIRONMENT}-restore-drill.json}"
export DATABASE_PREPARE_REPORT DATABASE_RESTORE_REPORT

case "$DATABASE_PROVIDER" in
  gcp) ;;
  *) echo "DATABASE_PROVIDER must be gcp." >&2; exit 1 ;;
esac

npm run "db:prepare:${DATABASE_PROVIDER}"
npm run "test:database-compatibility:${DATABASE_PROVIDER}-${DB_ENVIRONMENT}"
npm run db:restore-drill

printf '%s\n' "---BEGIN_${DB_ENVIRONMENT}_DATABASE_READINESS---"
cat "$DATABASE_PREPARE_REPORT"
printf '%s\n' "---END_${DB_ENVIRONMENT}_DATABASE_READINESS---"
printf '%s\n' "---BEGIN_${DB_ENVIRONMENT}_RESTORE_DRILL---"
cat "$DATABASE_RESTORE_REPORT"
printf '%s\n' "---END_${DB_ENVIRONMENT}_RESTORE_DRILL---"
