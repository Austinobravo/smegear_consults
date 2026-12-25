import { randomBytes } from "node:crypto";

/**
 * Baseline configuration for tests: random keys per run, no real services.
 * Vitest does not load .env.local, so tests never touch a developer's database.
 * Integration tests replace DATABASE_URL with an in-process PGlite server.
 */
const key = () => randomBytes(32).toString("base64");

const defaults: Record<string, string> = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://test@127.0.0.1:1/unused",
  AUTH_SECRET: randomBytes(32).toString("hex"),
  ADMIN_AUTH_SECRET: randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: key(),
  BLIND_INDEX_KEY: key(),
  TOKEN_PEPPER: key(),
  API_KEY_PEPPER: key(),
  CRON_SECRET: randomBytes(24).toString("hex"),
  // Tests never call the real breach service; the tests for the check turn it on with a stub.
  PASSWORD_BREACH_CHECK: "false",
};

for (const [name, value] of Object.entries(defaults)) {
  process.env[name] ??= value;
}
