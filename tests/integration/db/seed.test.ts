import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSeedData } from "@/lib/db/seed-data";

import { createMigratedDatabase, serveDatabase } from "../../support/pglite";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "../../..");
const PORT = 55_432;

let db: PGlite;
let server: Awaited<ReturnType<typeof serveDatabase>>;

beforeAll(async () => {
  db = await createMigratedDatabase();
  server = await serveDatabase(db, PORT);
}, 60_000);

afterAll(async () => {
  await server?.stop();
  await db?.close();
});

/** Runs the real seed script (Prisma Client + pg adapter) against the in-process database. */
async function seed() {
  const { stdout } = await run(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), "prisma/seed.ts"], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: server.url },
  });
  return stdout;
}

async function count(table: string) {
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]!.n;
}

describe("prisma/seed.ts", () => {
  const data = buildSeedData();

  it("writes permissions, system roles and services, and creates no accounts", async () => {
    const output = await seed();
    expect(output).toContain(`Seeded ${data.permissions.length} permissions`);

    expect(await count("admin_permissions")).toBe(data.permissions.length);
    expect(await count("admin_roles")).toBe(data.roles.length);
    expect(await count("registration_services")).toBe(data.services.length);
    expect(await count("service_definition_versions")).toBe(data.services.length);
    expect(await count("admin_users")).toBe(0);
    expect(await count("users")).toBe(0);

    const { rows } = await db.query<{ key: string; n: number }>(
      `SELECT r.key, count(rp.*)::int AS n FROM admin_roles r
       LEFT JOIN admin_role_permissions rp ON rp."roleId" = r.id GROUP BY r.key`,
    );
    const perRole = Object.fromEntries(rows.map((row) => [row.key, row.n]));
    for (const role of data.roles) expect(perRole[role.key]).toBe(role.permissionKeys.length);
  }, 60_000);

  it("is idempotent and preserves a service that staff switched off", async () => {
    await db.query(`UPDATE registration_services SET "isActive" = false WHERE slug = 'trademark'`);
    await seed();

    expect(await count("admin_permissions")).toBe(data.permissions.length);
    expect(await count("admin_role_permissions")).toBe(data.roles.reduce((sum, r) => sum + r.permissionKeys.length, 0));
    expect(await count("service_definition_versions")).toBe(data.services.length);
    const { rows } = await db.query<{ isActive: boolean }>(
      `SELECT "isActive" FROM registration_services WHERE slug = 'trademark'`,
    );
    expect(rows[0]!.isActive).toBe(false);
  }, 60_000);

  it("publishes each service's current form definition and points the service at it", async () => {
    const { rows } = await db.query<{ slug: string; currentVersion: number; definition: { slug: string; version: number; steps: unknown[] } }>(
      `SELECT s.slug, s."currentVersion", v.definition FROM registration_services s
       JOIN service_definition_versions v ON v."serviceId" = s.id AND v.version = s."currentVersion"`,
    );
    expect(rows).toHaveLength(data.services.length);
    for (const row of rows) {
      const expected = data.services.find((s) => s.slug === row.slug)!;
      expect(row.currentVersion).toBe(expected.currentVersion);
      expect(row.definition).toEqual(JSON.parse(JSON.stringify(expected.definition)));
    }
  }, 60_000);

  it("moves a database seeded with version 1 to the current version and keeps the old snapshot", async () => {
    await db.query(`UPDATE registration_services SET "currentVersion" = 1 WHERE slug = 'scuml'`);
    await db.query(
      `INSERT INTO service_definition_versions (id, "serviceId", version, definition)
       SELECT gen_random_uuid()::text, id, 1, '{"slug":"scuml"}'::jsonb FROM registration_services WHERE slug = 'scuml'`,
    );
    await seed();
    const { rows } = await db.query<{ currentVersion: number; versions: number }>(
      `SELECT s."currentVersion", (SELECT count(*)::int FROM service_definition_versions v WHERE v."serviceId" = s.id) AS versions
       FROM registration_services s WHERE slug = 'scuml'`,
    );
    expect(rows[0]).toEqual({ currentVersion: 2, versions: 2 });
  }, 60_000);
});
