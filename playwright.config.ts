import { defineConfig, devices } from "@playwright/test";
import { getTestDatabaseUrl } from "./src/test/integration/database-url";

// End-to-end tests against a PRODUCTION build (`pnpm build && pnpm start`), so the
// CSP nonce, HSTS and the rest of the production behaviour are live.
//
// Needs DATABASE_URL_TEST (same throwaway Postgres as `pnpm test:integration`;
// its database name must contain "test"):
//   docker compose -f docker-compose.test.yml up -d --wait
//   export DATABASE_URL_TEST=postgresql://keycrypt:keycrypt@localhost:54329/keycrypt_test
//   pnpm test:e2e

const PORT = Number(process.env.E2E_PORT ?? 3210);
const baseURL = `http://localhost:${PORT}`;
// A second server on the same build with no way to send email (e2e/no-email.spec.ts).
const NO_EMAIL_PORT = PORT + 1;
const databaseUrl = getTestDatabaseUrl();

const serverEnv = {
  DATABASE_URL: databaseUrl,
  PORT: String(PORT),
  AUTH_SECRET: "e2e-only-secret-never-used-anywhere-else-0123456789",
  // Enables two-factor sign-in. 32 bytes, not a real key.
  TOTP_ENCRYPTION_KEY: "ZTJlLW9ubHktdG90cC1rZXktbm90LXJlYWwtMDEyMzQ=",
  AUTH_URL: baseURL,
  AUTH_TRUST_HOST: "true",
  NEXT_PUBLIC_APP_URL: baseURL,
  // No SMTP: new accounts are auto-verified (src/server/auth-actions.ts).
  SMTP_HOST: "",
  // Production turns rate limits on; the flow signs in more than a user would.
  // Honoured only together with E2E=1 (src/lib/rate-limit.ts).
  E2E: "1",
  E2E_DISABLE_RATE_LIMIT: "1",
  // Log emails instead of sending them (no SMTP here), so email change works;
  // tests read the token from the database (src/lib/email.ts).
  E2E_EMAIL_LOG: "1",
  // The operator for e2e/admin.spec.ts.
  ADMIN_EMAILS: "e2e-admin@test.local",
  // Never a developer's real Upstash store from .env (next start loads .env, but
  // doesn't override variables that are already set).
  UPSTASH_REDIS_REST_URL: "",
  UPSTASH_REDIS_REST_TOKEN: "",
};

export default defineConfig({
  testDir: "./e2e",
  // e2e/docker and e2e/extension have their own configs (playwright.docker.config.ts,
  // playwright.extension.config.ts).
  testIgnore: ["docker/**", "extension/**"],
  // One shared database and server; run specs one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",

  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    trace: "retain-on-failure",
    // The vault copies secrets to the clipboard; the flow test reads it back.
    permissions: ["clipboard-read", "clipboard-write"],
  },

  // Desktop runs every spec except the phone flows; the two phone projects run
  // e2e/mobile.spec.ts on an iPhone and a Pixel viewport (touch, mobile UA). Both
  // use Chromium, the only browser CI installs, so iPhone layout is checked but
  // not WebKit itself.
  projects: [
    { name: "desktop", testIgnore: ["docker/**", "extension/**", "mobile.spec.ts"] },
    {
      name: "iphone",
      testMatch: "mobile.spec.ts",
      use: {
        ...devices["iPhone 14"],
        browserName: "chromium",
        defaultBrowserType: "chromium",
        permissions: ["clipboard-read", "clipboard-write"],
      },
    },
    {
      name: "pixel",
      testMatch: "mobile.spec.ts",
      use: { ...devices["Pixel 7"], permissions: ["clipboard-read", "clipboard-write"] },
    },
  ],

  webServer: [
    {
      command: "pnpm prisma migrate deploy && pnpm build && pnpm start",
      url: `${baseURL}/auth/signin`,
      timeout: 300_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      env: serverEnv,
    },
    {
      // Started after the first one is up, so the build exists. Same database.
      command: "pnpm start",
      url: `http://localhost:${NO_EMAIL_PORT}/auth/signin`,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...serverEnv,
        PORT: String(NO_EMAIL_PORT),
        AUTH_URL: `http://localhost:${NO_EMAIL_PORT}`,
        NEXT_PUBLIC_APP_URL: `http://localhost:${NO_EMAIL_PORT}`,
        E2E_EMAIL_LOG: "",
        ADMIN_EMAILS: "",
      },
    },
  ],
});
