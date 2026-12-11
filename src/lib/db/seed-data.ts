import { PERMISSIONS, SYSTEM_ROLES } from "@/lib/rbac/permissions";
import { serviceCatalogue } from "@/registration-engine/catalogue";
import { serviceDefinitions } from "@/registration-engine/definitions";

/**
 * Reference data written by `prisma db seed`: permissions, system roles and the
 * service catalogue. It is pure data so it can be tested without a database.
 *
 * Deliberately absent: staff accounts, customers and applications. No default
 * admin credentials exist; the first super admin is created with a one-off
 * command that reads the password interactively (Phase 4).
 */

export function buildSeedData() {
  const permissions = Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description }));

  const roles = SYSTEM_ROLES.map((role) => ({
    key: role.key,
    name: role.name,
    description: role.description,
    isSystem: true,
    permissionKeys: [...role.permissions],
  }));

  const services = serviceCatalogue.map((service, index) => ({
    slug: service.slug,
    code: service.code,
    name: service.name,
    summary: service.summary,
    description: service.description.join("\n\n"),
    displayOrder: index + 1,
    currentVersion: serviceDefinitions[service.slug].version,
    // The published, immutable snapshot of the form: every application records
    // the version it was filled in against. (Version 1 held only the catalogue entry.)
    definition: {
      ...serviceDefinitions[service.slug],
      agency: service.agency,
    },
  }));

  return { permissions, roles, services };
}

export type SeedData = ReturnType<typeof buildSeedData>;
