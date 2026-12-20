// The browser launcher runs in Node before Vitest or Next.js can load.
// Both suites write fixtures using the migration role.
function databaseTarget(value) {
  const url = URL.parse(value);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_-]+_test$/.test(url.pathname) ||
    [...url.searchParams.keys()].some((key) => key !== "sslmode")
  ) {
    throw new Error("Use an isolated local PostgreSQL database whose name ends in _test.");
  }
  return url.host + url.pathname;
}

export function assertPedidosYaTestDatabase(env) {
  if (
    env.KOMANDA_ENV !== "test" ||
    databaseTarget(env.DATABASE_URL) !== databaseTarget(env.DATABASE_DIRECT_URL)
  ) {
    throw new Error("KOMANDA_ENV=test and matching local test databases are required.");
  }
}
