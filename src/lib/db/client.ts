import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/lib/env";

/**
 * One Prisma client per process. In development the instance is kept on
 * globalThis so hot reloads do not open a new connection pool each time.
 * The client is created on first use, so importing this module never needs
 * a database (builds and tests run without one).
 */

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient(): PrismaClient {
  const env = getEnv();
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    // A request never waits forever for a connection: give up after 10 s. Long-running queries
    // are bounded by Prisma's interactive-transaction timeout and, in production, by the
    // database role's statement_timeout (see README). The driver's own
    // query_timeout is deliberately not used: enabling it made the integration suite hang.
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({
    adapter,
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export function getDb(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createClient();
  }
  return globalForPrisma.prisma;
}

export type { PrismaClient } from "@/generated/prisma/client";
