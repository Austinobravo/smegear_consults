import { config as loadEnv } from "dotenv";
import { defineConfig } from "prisma/config";

// Same precedence as Next.js: .env.local overrides .env. Neither file is committed.
loadEnv({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // Only migrate/seed commands connect. validate and generate work without a URL.
  // Migrations need a direct connection (Prisma takes a session lock that a pooler would break), so a
  // direct URL wins when present: DATABASE_URL_UNPOOLED is set by Neon's Vercel integration.
  datasource: migrationUrl() ? { url: migrationUrl()! } : undefined,
});

function migrationUrl(): string | undefined {
  return process.env.DATABASE_URL_UNPOOLED || process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || undefined;
}
