// Run against an isolated, already migrated PostgreSQL test database. Generate the
// mapping before starting Next so no public endpoint can reconfigure the plugin.
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";
import { assertPedidosYaTestDatabase } from "../tests/fixtures/pedidosya-database.mjs";

dotenv.config({ path: ".env.test.local", quiet: true });
assertPedidosYaTestDatabase(process.env);

const port = 32149;
const origin = "http://127.0.0.1:" + port;
const vendor = {
  tenantId: randomUUID(),
  locationId: randomUUID(),
  remoteId: "local-test",
  platformRestaurantId: "platform-1",
  chainCode: "komanda-ar",
  flow: "direct",
};
const result = spawnSync(
  "playwright",
  [
    "test",
    "tests/e2e/pedidosya.spec.ts",
    "--project=multitenant",
    "--workers=1",
    "--retries=0",
    "--reporter=list",
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      CI: "1",
      PORT: String(port),
      PLAYWRIGHT_BASE_URL: origin,
      PLAYWRIGHT_EXTERNAL_SERVER: "",
      KOMANDA_PUBLIC_BASE_URL: origin,
      KOMANDA_TEST_MODE: "1",
      APP_ENCRYPTION_KEY_BASE64: randomBytes(32).toString("base64"),
      APP_ENCRYPTION_KEY_VERSION: "1",
      SESSION_SECRET: randomBytes(32).toString("hex"),
      PEDIDOSYA_E2E: "1",
      PEDIDOSYA_VENDORS: JSON.stringify([vendor]),
      PEDIDOSYA_PUBLIC_ORIGIN: "https://local.example.test",
      PEDIDOSYA_USERNAME: "test",
      PEDIDOSYA_PASSWORD: randomUUID(),
      PEDIDOSYA_SECRET: randomBytes(64).toString("hex"),
      PEDIDOSYA_PRODUCTION_ENABLED: "false",
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
