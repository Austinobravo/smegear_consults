/**
 * Database steps for a deployment, run before `next build` by `npm run vercel-build`:
 *
 *   1. apply pending migrations   (prisma migrate deploy, over the direct connection)
 *   2. sync reference data        (roles, permissions, services; creates no accounts)
 *   3. cap query time             (ALTER ROLE CURRENT_USER SET statement_timeout, default 30s)
 *   4. first super admin          (only if BOOTSTRAP_ADMIN_EMAIL is set; see below)
 *
 * On Vercel it runs for Production builds only. Preview builds skip it unless
 * DEPLOY_DB_ON_PREVIEW=1, so a branch can never migrate the production database.
 *
 * First super admin: set BOOTSTRAP_ADMIN_EMAIL (and BOOTSTRAP_ADMIN_NAME). The account is created
 * with a random, unknown password and the owner is emailed a one-time link (valid 48 hours) to choose
 * their own. No password is ever placed in settings or logs. Later deploys leave it alone once the
 * password is set, and never create a second super admin. Remove the two settings once you are in.
 *
 * Safe to run on every deploy: each step is idempotent. Any failure stops the build, so a deployment
 * never goes live against a database it cannot use.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { config as loadEnv } from "dotenv";

loadEnv({ path: [".env.local", ".env"], quiet: true });

/** The Prisma CLI from this project's node_modules, run with the current Node (no shell involved). */
const PRISMA_CLI = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");

function run(label: string, args: string[]) {
  console.log(`\n▶ ${label}`);
  if (!existsSync(PRISMA_CLI)) throw new Error("The Prisma CLI is not installed; run npm install first.");
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${label} failed (exit code ${result.status ?? "unknown"}).`);
}

/** "owner@example.com" → "o***@example.com", so build logs do not carry the full address. */
function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}

async function main() {
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv && vercelEnv !== "production" && process.env.DEPLOY_DB_ON_PREVIEW !== "1") {
    console.log(`Skipping database steps for a ${vercelEnv} build (set DEPLOY_DB_ON_PREVIEW=1 to run them).`);
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set for this environment.");

  run("Applying migrations", ["migrate", "deploy"]);
  run("Syncing roles, permissions and services", ["db", "seed"]);

  const { getDb } = await import("../src/lib/db/client");
  const db = getDb();
  try {
    const timeout = (process.env.DB_STATEMENT_TIMEOUT ?? "30s").trim();
    if (timeout !== "off") {
      if (!/^\d+(ms|s|min)$/.test(timeout)) throw new Error('DB_STATEMENT_TIMEOUT must look like "30s", "500ms", "2min" or "off".');
      console.log(`\n▶ Capping query time at ${timeout}`);
      try {
        // Applies to new connections made by this database user; the value is validated above.
        await db.$executeRawUnsafe(`ALTER ROLE CURRENT_USER SET statement_timeout = '${timeout}'`);
      } catch (error) {
        console.warn(`  Could not set it automatically (${error instanceof Error ? error.message : "unknown error"}); set it by hand, see docs/deployment.md.`);
      }
    }

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
    if (email) {
      const [{ emailSchema }, { bootstrapSuperAdmin }] = await Promise.all([
        import("../src/modules/authentication/auth.schema"),
        import("../src/modules/administration/staff-management.service"),
      ]);
      const parsed = emailSchema.safeParse(email);
      if (!parsed.success) throw new Error("BOOTSTRAP_ADMIN_EMAIL is not a valid email address.");
      const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Super admin";
      console.log(`\n▶ First super admin (${maskEmail(parsed.data)})`);
      const result = await bootstrapSuperAdmin({ email: parsed.data, fullName });
      const messages: Record<typeof result.outcome, string> = {
        created: "Created. A link to choose the password has been emailed (valid 48 hours).",
        link_resent: "The earlier link had expired; a new one has been emailed (valid 48 hours).",
        link_pending: "Already created; the emailed link is still valid. Nothing to do.",
        already_set_up: "Already set up. You can remove BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_NAME.",
        super_admin_exists: "Skipped: a super admin already exists. Invite more staff from the portal instead.",
        email_in_use: "Skipped: this email belongs to an existing staff account that is not a super admin.",
      };
      console.log(`  ${messages[result.outcome]}`);
      if ("delivered" in result && !result.delivered) {
        throw new Error("The set-password email could not be sent. Check the SMTP settings, then redeploy to send it again.");
      }
    }
  } finally {
    await db.$disconnect();
  }
  console.log("\nDatabase ready.\n");
}

main().catch((error: unknown) => {
  console.error(`\nDatabase step failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
