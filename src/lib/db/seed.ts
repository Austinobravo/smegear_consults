import type { PrismaClient } from "@/generated/prisma/client";

import { NIGERIAN_FIXED_HOLIDAYS } from "@/modules/follow-ups/calendar";
import { DEFAULT_TEMPLATES } from "@/modules/whatsapp/template-rules";

import { buildSeedData } from "./seed-data";

const SEED_TRANSACTION = { maxWait: 30_000, timeout: 120_000 } as const;

/** JSON with object keys sorted, so a jsonb round trip (which reorders keys) compares equal. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/**
 * Writes the reference data (permissions, system roles, services) idempotently.
 * Used by `prisma/seed.ts` and by the integration tests. Creates no accounts.
 */
export async function applySeed(prisma: PrismaClient) {
  const data = buildSeedData();
  // Dozens of round trips in one transaction. Deploys often run far from the database (Vercel builds in the
  // US against a database in Europe), so Prisma's 5-second default is not enough.
  await prisma.$transaction(async (tx) => {
    for (const permission of data.permissions) {
      await tx.adminPermission.upsert({
        where: { key: permission.key },
        create: permission,
        update: { description: permission.description },
      });
    }
    const permissionIds = new Map(
      (await tx.adminPermission.findMany({ select: { id: true, key: true } })).map((p) => [p.key, p.id]),
    );

    for (const { permissionKeys, ...role } of data.roles) {
      const saved = await tx.adminRole.upsert({
        where: { key: role.key },
        create: role,
        update: { name: role.name, description: role.description, isSystem: true },
      });
      // System roles are reset to their definition, so a re-seed repairs drift.
      await tx.adminRolePermission.deleteMany({ where: { roleId: saved.id } });
      await tx.adminRolePermission.createMany({
        data: permissionKeys.map((key) => ({ roleId: saved.id, permissionId: permissionIds.get(key)! })),
      });
    }

    for (const { definition, ...service } of data.services) {
      const saved = await tx.registrationService.upsert({
        where: { slug: service.slug },
        create: service,
        // isActive is left alone: staff may have switched a service off.
        update: {
          code: service.code,
          name: service.name,
          summary: service.summary,
          description: service.description,
          displayOrder: service.displayOrder,
          currentVersion: service.currentVersion,
        },
      });
      // Definition versions are immutable (a trigger rejects UPDATE): create once, never touch again.
      const versionKey = { serviceId: saved.id, version: service.currentVersion };
      const existing = await tx.serviceDefinitionVersion.findUnique({
        where: { serviceId_version: versionKey },
        select: { definition: true },
      });
      if (!existing) {
        await tx.serviceDefinitionVersion.create({ data: { ...versionKey, definition } });
      } else if (canonicalJson(existing.definition) !== canonicalJson(definition)) {
        // A published version is what past applications were filled in against: never change it in place.
        throw new Error(
          `The ${service.slug} definition changed but its version is still ${service.currentVersion}. Bump the version in its definition file.`,
        );
      }
    }

    // Starting WhatsApp template drafts, only for purposes that have none: edited, renamed or
    // archived templates are never recreated or touched.
    const covered = new Set((await tx.whatsAppTemplate.findMany({ select: { purpose: true } })).map((t) => t.purpose));
    await tx.whatsAppTemplate.createMany({
      data: DEFAULT_TEMPLATES.filter((t) => !covered.has(t.purpose)).map((t) => ({ purpose: t.purpose, name: t.name, language: "en", category: "UTILITY" as const, body: t.body })),
      skipDuplicates: true,
    });

    // Nigeria's fixed-date public holidays, once (an empty table), so one an admin removed
    // stays removed. Good Friday and Easter Monday are computed; Eid and Maulud dates are
    // declared each year, so admins add them.
    if ((await tx.businessHoliday.count()) === 0) {
      await tx.businessHoliday.createMany({
        data: NIGERIAN_FIXED_HOLIDAYS.map((h) => ({ date: new Date(`2000-${h.monthDay}T00:00:00Z`), name: h.name, recurring: true })),
        skipDuplicates: true,
      });
    }
  }, SEED_TRANSACTION);

  return {
    permissions: data.permissions.length,
    roles: data.roles.length,
    services: data.services.length,
  };
}
