export type KomandaEnvironment =
  | "development"
  | "test"
  | "staging"
  | "production";

const ENVIRONMENT_ALIASES: Record<string, KomandaEnvironment> = {
  prod: "production",
  production: "production",
  stg: "staging",
  staging: "staging",
  test: "test",
  testing: "test",
  dev: "development",
  development: "development",
};

function explicitEnvironment(): KomandaEnvironment | null {
  const value = (
    process.env.KOMANDA_ENV ??
    process.env.KOMANDA_ENVIRONMENT ??
    ""
  )
    .trim()
    .toLowerCase();
  return ENVIRONMENT_ALIASES[value] ?? null;
}

/**
 * Single source of truth for the deployment environment.
 *
 * `KOMANDA_ENV` (prod | stg | test, declared in `lib/config`) is authoritative
 * for every app-level decision: staging vs production, capture email delivery,
 * debug logging and seeded data guards. `NODE_ENV` is only the fallback that
 * Next.js and the test runner already set.
 */
export function komandaEnvironment(): KomandaEnvironment {
  const explicit = explicitEnvironment();
  if (explicit) return explicit;
  if (process.env.NODE_ENV === "production") return "production";
  if (process.env.NODE_ENV === "test") return "test";
  return "development";
}

/** Staging and production: real deployments with public HTTPS traffic. */
export function isDeployedEnvironment() {
  const environment = komandaEnvironment();
  return environment === "staging" || environment === "production";
}

export function isProductionEnvironment() {
  return komandaEnvironment() === "production";
}

export function isLocalEnvironment() {
  return komandaEnvironment() === "development";
}

export function isTestEnvironment() {
  return komandaEnvironment() === "test";
}
