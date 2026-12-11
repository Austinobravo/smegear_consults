import { randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

import { E2E_PORTS } from "./tests/e2e/support/constants";

const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${E2E_PORTS.app}`;

const key = () => randomBytes(32).toString("base64");
const secret = () => randomBytes(48).toString("base64url");

/**
 * Throwaway production configuration for the e2e server. It passes the
 * fail-fast validation honestly (no bypass flag exists): secrets are random per
 * run. tests/e2e/support/server.ts overrides DATABASE_URL and the SMTP settings
 * with its in-memory database and local mail catcher, so nothing real is touched.
 */
const e2eEnv = {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  APP_BASE_URL: baseURL,
  DATABASE_URL: "postgresql://e2e:e2e@127.0.0.1:5432/e2e_unused",
  AUTH_SECRET: secret(),
  ADMIN_AUTH_SECRET: secret(),
  CRON_SECRET: secret(),
  ENCRYPTION_KEY: key(),
  BLIND_INDEX_KEY: key(),
  TOKEN_PEPPER: key(),
  API_KEY_PEPPER: key(),
  SMTP_HOST: "smtp.e2e.invalid",
  SMTP_USER: "e2e",
  SMTP_PASS: "e2e",
  MAIL_FROM: "no-reply@e2e.invalid",
  CLOUDINARY_CLOUD_NAME: "e2e",
  CLOUDINARY_API_KEY: "e2e",
  CLOUDINARY_API_SECRET: "e2e",
};

/**
 * End-to-end tests run against a production build (`next build && next start`):
 * the dev server compiles routes on demand and is too slow to time reliably.
 * Set E2E_BASE_URL to test an already-running deployment instead.
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  use: {
    baseURL,
    trace: "on-first-retry",
    // Most specs check content and accessibility, so they see the static page.
    // motion.spec.ts opts back in to verify the GSAP animations.
    reducedMotion: "reduce",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        // --no-wasm-tier-up: PGlite's WebAssembly is compiled once by V8's baseline tier only, which
        // needs far less memory than the optimising tier (it ran out of memory on an 8 GB machine).
        command: "npm run build && node --no-wasm-tier-up --import tsx tests/e2e/support/server.ts",
        url: baseURL,
        env: e2eEnv,
        reuseExistingServer: false,
        timeout: 600_000,
      },
});
