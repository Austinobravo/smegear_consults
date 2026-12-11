import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * In-process PostgreSQL (PGlite, WebAssembly) for integration tests: real
 * Postgres semantics without Docker or a database server.
 */

const MIGRATIONS_DIR = path.resolve(__dirname, "../../prisma/migrations");

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(MIGRATIONS_DIR, entry.name, "migration.sql"))
    .sort();
}

/** A fresh in-memory database with every migration applied, in order. */
export async function createMigratedDatabase(): Promise<PGlite> {
  const db = new PGlite();
  for (const file of migrationFiles()) {
    await db.exec(readFileSync(file, "utf8"));
  }
  return db;
}

/** Serves a PGlite database over the Postgres wire protocol, so Prisma's pg adapter can connect. */
export async function serveDatabase(db: PGlite, port: number) {
  // The default is a single connection; Prisma opens a pool, like against a real server.
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  return {
    url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    stop: () => server.stop(),
  };
}
