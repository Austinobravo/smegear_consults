import "server-only";

import { hashPassword } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { effectivePermissions, type Permission, type RoleKey } from "@/lib/rbac/permissions";
import { passwordBreachStatus } from "@/lib/security/breached-passwords";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";

/** Effective permissions for a staff member: role permissions + grants − denies, read fresh from the database. */
export async function loadAdminPermissions(adminId: string): Promise<Set<Permission>> {
  const admin = await getDb().adminUser.findUnique({
    where: { id: adminId },
    select: {
      role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
      permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
    },
  });
  if (!admin) return new Set();
  return effectivePermissions(
    admin.role.permissions.map((rp) => rp.permission.key),
    admin.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
  );
}

export type AdminSummary = { id: string; fullName: string; email: string; roleKey: string; roleName: string };

export async function getAdminSummary(adminId: string): Promise<AdminSummary | null> {
  const admin = await getDb().adminUser.findUnique({
    where: { id: adminId },
    select: { id: true, fullName: true, email: true, role: { select: { key: true, name: true } } },
  });
  return admin
    ? { id: admin.id, fullName: admin.fullName, email: admin.email, roleKey: admin.role.key, roleName: admin.role.name }
    : null;
}

export class StaffAccountError extends Error {}

/**
 * Creates a staff account. Used by `npm run admin:create` (first super admin)
 * and, from Phase 10, by staff management. The password is never logged.
 */
export async function createAdminAccount(
  input: { email: string; fullName: string; roleKey: RoleKey; password: string; createdById?: string },
  meta?: RequestMeta,
): Promise<{ id: string }> {
  const db = getDb();
  const role = await db.adminRole.findUnique({ where: { key: input.roleKey } });
  if (!role) throw new StaffAccountError(`Role ${input.roleKey} does not exist. Run the seed first.`);
  if (await db.adminUser.findUnique({ where: { email: input.email } })) {
    throw new StaffAccountError("A staff account with this email already exists.");
  }
  if ((await passwordBreachStatus(input.password)) === "breached") {
    throw new StaffAccountError("This password has appeared in a data breach on another website. Choose a different one.");
  }
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    const admin = await tx.adminUser.create({
      data: {
        email: input.email,
        fullName: input.fullName,
        roleId: role.id,
        passwordHash,
        createdById: input.createdById ?? null,
      },
    });
    await recordAudit(
      {
        actorType: input.createdById ? "ADMIN" : "SYSTEM",
        actorId: input.createdById ?? null,
        action: "staff.created",
        entityType: "AdminUser",
        entityId: admin.id,
        meta,
        metadata: { role: input.roleKey },
      },
      tx,
    );
    return { id: admin.id };
  });
}
