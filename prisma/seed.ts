/**
 * Idempotent reference-data seed: `npx prisma db seed` (after `prisma migrate deploy`).
 * Safe to re-run in any environment. It creates no users and no credentials.
 */
import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../src/generated/prisma/client";
import { applySeed } from "../src/lib/db/seed";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set. Add it to .env.local before seeding.");
    process.exit(1);
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const counts = await applySeed(prisma);
    console.log(`Seeded ${counts.permissions} permissions, ${counts.roles} roles and ${counts.services} services.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Prisma's messages span many lines with the cause last; one line keeps the cause visible in build logs.
  console.error("Seed failed:", error instanceof Error ? error.message.replace(/\s+/g, " ").trim() : "unknown error");
  process.exit(1);
});
