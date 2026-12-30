import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
const isolatedStorage = process.env.KOMANDA_ENV === "test" &&
  process.env.DATABASE_TEST_INTEGRATION === "1" && !process.env.OBJECT_STORAGE_BUCKET;
const webServerReadyURL = new URL("/login", baseURL).toString();

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI
    ? [["html", { open: "never" }], ["github"]]
    : [["list"], ["html", { open: "never" }]],
  outputDir: "./test-results",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "multitenant",
      use: { ...devices["Desktop Chrome"] },
      metadata: { tenantSlug: "multitenant" },
    },
    {
      name: "tenant-a",
      use: { ...devices["Desktop Chrome"] },
      metadata: { tenantSlug: "tenant-a" },
    },
    {
      name: "tenant-b",
      use: { ...devices["Desktop Chrome"] },
      metadata: { tenantSlug: "tenant-b" },
    },
  ],
  webServer: process.env.PLAYWRIGHT_EXTERNAL_SERVER
    ? undefined
    : {
        command: "npm run dev -- --hostname 127.0.0.1",
        url: webServerReadyURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: {
          ...process.env,
          KOMANDA_TEST_MODE: "1",
          // Only the isolated browser suite uses the loopback object fixture.
          ...(isolatedStorage ? {
            OBJECT_STORAGE_PROVIDER: "s3",
            OBJECT_STORAGE_BUCKET: "private-fixture",
            OBJECT_STORAGE_REGION: "us-east-1",
            OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:39284",
            OBJECT_STORAGE_FORCE_PATH_STYLE: "true",
            OBJECT_STORAGE_ACCESS_KEY_ID: "test-only",
            OBJECT_STORAGE_SECRET_ACCESS_KEY: "test-only",
          } : {}),
          KOMANDA_TELEGRAM_BOT_USERNAME: "komanda_e2e_bot",
          KOMANDA_TELEGRAM_WEBHOOK_SECRET: "telegram-e2e-only-webhook-secret-83",
          KOMANDA_TELEGRAM_BOT_TOKEN: "",
        },
      },
});
