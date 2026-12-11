/**
 * Prints a fresh, complete set of SME GEAR secrets in .env format:
 *
 *   npm run keys:generate
 *
 * Paste the lines into your host's environment settings (for example Vercel → Project → Settings →
 * Environment Variables) or into .env.local for development. Nothing is written to disk.
 * Run it once per environment: production, preview/staging and development must not share keys.
 */
import { randomBytes } from "node:crypto";

const key32 = () => randomBytes(32).toString("base64");
const secret = () => randomBytes(48).toString("base64url");

const values = {
  AUTH_SECRET: secret(),
  ADMIN_AUTH_SECRET: secret(),
  CRON_SECRET: secret(),
  ENCRYPTION_KEY: key32(),
  ENCRYPTION_KEY_ID: "k1",
  BLIND_INDEX_KEY: key32(),
  TOKEN_PEPPER: key32(),
  API_KEY_PEPPER: key32(),
};

// Random 32/48-byte values never collide in practice; checked anyway because the app refuses to start if they do.
if (new Set(Object.values(values)).size !== Object.keys(values).length) {
  console.error("Generated a duplicate value; run the command again.");
  process.exit(1);
}

console.log("# SME GEAR secrets, generated " + new Date().toISOString().slice(0, 10));
console.log("# Store these in a password manager too. Losing ENCRYPTION_KEY makes encrypted data unreadable.\n");
for (const [name, value] of Object.entries(values)) console.log(`${name}=${value}`);
