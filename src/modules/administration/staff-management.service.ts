import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { generateToken, hashPassword, keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { deliverNow } from "@/lib/mailer";
import { staffInviteEmail, staffPasswordBreachedEmail } from "@/lib/mailer/templates";
import { ALL_PERMISSIONS, effectivePermissions, type Permission, type RoleKey } from "@/lib/rbac/permissions";
import { passwordBreachStatus } from "@/lib/security/breached-passwords";
import type { RequestMeta } from "@/lib/security/request-meta";
import { releaseAssignments } from "@/modules/assignments/assignment.service";
import { recordAudit } from "@/modules/audit/audit.service";

import { loadAdminPermissions } from "./staff.service";

/**
 * Staff accounts, managed by staff with `staff.manage`.
 *
 * - New staff get an emailed one-time link and choose their own password; nobody
 *   else ever knows it. Until then the account has a random, unknown password.
 * - Nobody can give permissions they do not hold themselves (by role or by a
 *   grant), so `staff.manage` cannot be used to escalate.
 * - Nobody can change their own role, permissions or active state.
 * - At least one active account that can manage staff always remains.
 */

export const PASSWORD_LINK_HOURS = 48;

type Actor = { adminId: string; meta?: RequestMeta; requestId?: string };
type Override = { permission: Permission; effect: "GRANT" | "DENY" };

export type StaffFailure =
  | "not_found"
  | "email_taken"
  | "unknown_role"
  | "self"
  | "escalation"
  | "last_manager";

const staffSelect = {
  id: true,
  fullName: true,
  email: true,
  isActive: true,
  lastLoginAt: true,
  lockedUntil: true,
  createdAt: true,
  role: { select: { key: true, name: true } },
  permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
  passwordTokens: { where: { consumedAt: null }, select: { expiresAt: true }, orderBy: { createdAt: "desc" as const }, take: 1 },
  _count: { select: { sessions: { where: { revokedAt: null } } } },
} satisfies Prisma.AdminUserSelect;

type StaffRow = Prisma.AdminUserGetPayload<{ select: typeof staffSelect }>;

function toStaff(row: StaffRow, now = new Date()) {
  const pendingLink = row.passwordTokens[0];
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: { key: row.role.key as RoleKey, name: row.role.name },
    isActive: row.isActive,
    // Invited and not yet signed in: the account has no password they know.
    invitePending: row.lastLoginAt === null && Boolean(pendingLink),
    passwordLinkExpiresAt: pendingLink && pendingLink.expiresAt > now ? pendingLink.expiresAt.toISOString() : null,
    locked: Boolean(row.lockedUntil && row.lockedUntil > now),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    // Unrevoked sessions, which may include expired ones.
    sessions: row._count.sessions,
    overrides: row.permissionOverrides.map((o) => ({ permission: o.permission.key as Permission, effect: o.effect })),
    createdAt: row.createdAt.toISOString(),
  };
}

export type StaffMember = ReturnType<typeof toStaff>;

export async function listStaff({ page, pageSize, q }: { page: number; pageSize: number; q?: string }) {
  const where: Prisma.AdminUserWhereInput = {
    deletedAt: null,
    ...(q ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { fullName: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.adminUser.findMany({ where, select: staffSelect, orderBy: [{ fullName: "asc" }, { id: "asc" }], ...pageArgs(page, pageSize) }),
    db.adminUser.count({ where }),
  ]);
  return { items: rows.map((row) => toStaff(row)), meta: pageMeta(page, pageSize, total) };
}

export async function getStaffMember(id: string): Promise<StaffMember | null> {
  const row = await getDb().adminUser.findFirst({ where: { id, deletedAt: null }, select: staffSelect });
  return row ? toStaff(row) : null;
}

export async function listRoles() {
  const roles = await getDb().adminRole.findMany({
    orderBy: { createdAt: "asc" },
    select: { key: true, name: true, description: true, permissions: { select: { permission: { select: { key: true } } } } },
  });
  return roles.map((r) => ({
    key: r.key as RoleKey,
    name: r.name,
    description: r.description,
    permissions: r.permissions.map((p) => p.permission.key as Permission).sort(),
  }));
}

async function rolePermissions(tx: Prisma.TransactionClient, roleKey: string) {
  const role = await tx.adminRole.findUnique({
    where: { key: roleKey },
    select: { id: true, permissions: { select: { permission: { select: { key: true } } } } },
  });
  return role ? { id: role.id, permissions: role.permissions.map((p) => p.permission.key) } : null;
}

/** Active staff who can manage staff, other than `excludingId`. */
async function otherManagers(tx: Prisma.TransactionClient, excludingId: string): Promise<number> {
  const candidates = await tx.adminUser.findMany({
    where: { id: { not: excludingId }, isActive: true, deletedAt: null },
    select: {
      role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
      permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
    },
  });
  return candidates.filter((c) =>
    effectivePermissions(
      c.role.permissions.map((p) => p.permission.key),
      c.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
    ).has("staff.manage"),
  ).length;
}

/** Emails a one-time link to choose a password, replacing any earlier link. */
async function sendPasswordLinkTo(
  admin: { id: string; email: string; fullName: string },
  invitedBy: string,
  why: "invite" | "breached" = "invite",
): Promise<boolean> {
  const db = getDb();
  const token = generateToken();
  await db.$transaction([
    db.adminPasswordToken.updateMany({ where: { adminUserId: admin.id, consumedAt: null }, data: { consumedAt: new Date() } }),
    db.adminPasswordToken.create({
      data: { adminUserId: admin.id, tokenHash: keyed.hashToken(token), expiresAt: new Date(Date.now() + PASSWORD_LINK_HOURS * 3_600_000) },
    }),
  ]);
  const url = new URL("/admin/set-password", getEnv().APP_BASE_URL);
  url.searchParams.set("token", token);
  const email =
    why === "breached"
      ? staffPasswordBreachedEmail({ name: admin.fullName, url: url.toString(), expiresHours: PASSWORD_LINK_HOURS })
      : staffInviteEmail({ name: admin.fullName, url: url.toString(), expiresHours: PASSWORD_LINK_HOURS, invitedBy });
  const result = await deliverNow({ to: admin.email, ...email }, { label: "staff password link" });
  return result.ok;
}

/** Sign-in found the staff member's password in a breach: they choose a new one from an emailed link. */
export async function sendBreachedPasswordLink(admin: { id: string; email: string; fullName: string }): Promise<boolean> {
  return sendPasswordLinkTo(admin, "", "breached");
}

async function actorName(adminId: string) {
  const actor = await getDb().adminUser.findUnique({ where: { id: adminId }, select: { fullName: true } });
  return actor?.fullName ?? "An administrator";
}

export async function inviteStaff(
  actor: Actor,
  input: { email: string; fullName: string; roleKey: RoleKey },
): Promise<{ ok: true; staff: StaffMember; delivered: boolean } | { ok: false; reason: StaffFailure }> {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const granted = await loadAdminPermissions(actor.adminId);
  const created = await db.$transaction(async (tx) => {
    const role = await rolePermissions(tx, input.roleKey);
    if (!role) return { ok: false as const, reason: "unknown_role" as const };
    if (!role.permissions.every((p) => granted.has(p as Permission))) return { ok: false as const, reason: "escalation" as const };
    if (await tx.adminUser.findUnique({ where: { email }, select: { id: true } })) return { ok: false as const, reason: "email_taken" as const };
    const admin = await tx.adminUser.create({
      data: {
        email,
        fullName: input.fullName.trim(),
        roleId: role.id,
        // Nobody knows this password; the invitee chooses their own from the emailed link.
        passwordHash: await hashPassword(generateToken(48)),
        createdById: actor.adminId,
      },
      select: { id: true, email: true, fullName: true },
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: actor.adminId,
        action: "staff.invited",
        entityType: "AdminUser",
        entityId: admin.id,
        meta: actor.meta,
        requestId: actor.requestId,
        metadata: { role: input.roleKey },
      },
      tx,
    );
    return { ok: true as const, admin };
  });
  if (!created.ok) return created;
  const delivered = await sendPasswordLinkTo(created.admin, await actorName(actor.adminId));
  return { ok: true, staff: (await getStaffMember(created.admin.id))!, delivered };
}

export type BootstrapResult =
  | { outcome: "created"; delivered: boolean }
  | { outcome: "link_resent"; delivered: boolean }
  | { outcome: "link_pending" }
  | { outcome: "already_set_up" }
  | { outcome: "super_admin_exists" }
  | { outcome: "email_in_use" };

/**
 * First super admin for a new installation, driven by the deploy (`scripts/deploy-db.ts`).
 *
 * Only an email address and name are given, never a password: the account gets a random, unknown
 * password and the owner chooses their own through the emailed one-time link, exactly like an invite.
 * Safe to run on every deploy:
 * - it never adds a super admin when one already exists (other than this pending one);
 * - it never touches an account that has set its password or signed in;
 * - it re-sends the link only when the previous one has expired or been used up without effect.
 */
export async function bootstrapSuperAdmin(input: { email: string; fullName: string }): Promise<BootstrapResult> {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const existing = await db.adminUser.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      fullName: true,
      lastLoginAt: true,
      deletedAt: true,
      role: { select: { key: true } },
      passwordTokens: { where: { consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true }, take: 1 },
    },
  });

  if (existing) {
    if (existing.deletedAt || existing.role.key !== "SUPER_ADMIN") return { outcome: "email_in_use" };
    const passwordSet = existing.lastLoginAt || (await db.auditLog.count({ where: { action: "staff.password_set", entityId: existing.id } })) > 0;
    if (passwordSet) return { outcome: "already_set_up" };
    if (existing.passwordTokens.length > 0) return { outcome: "link_pending" };
    const delivered = await sendPasswordLinkTo(existing, "The site setup");
    if (!delivered) await cancelPasswordLinks(existing.id);
    await recordAudit({ actorType: "SYSTEM", action: "staff.password_link_sent", entityType: "AdminUser", entityId: existing.id, metadata: { delivered, bootstrap: true } });
    return { outcome: "link_resent", delivered };
  }

  const created = await db.$transaction(async (tx) => {
    // Never a second super admin by this route: once anyone holds the role, staff invite each other.
    if ((await tx.adminUser.count({ where: { deletedAt: null, role: { key: "SUPER_ADMIN" } } })) > 0) return null;
    const role = await tx.adminRole.findUnique({ where: { key: "SUPER_ADMIN" }, select: { id: true } });
    if (!role) throw new Error("The SUPER_ADMIN role does not exist. Run the seed first.");
    const admin = await tx.adminUser.create({
      data: { email, fullName: input.fullName.trim(), roleId: role.id, passwordHash: await hashPassword(generateToken(48)) },
      select: { id: true, email: true, fullName: true },
    });
    await recordAudit(
      { actorType: "SYSTEM", action: "staff.bootstrapped", entityType: "AdminUser", entityId: admin.id, metadata: { role: "SUPER_ADMIN" } },
      tx,
    );
    return admin;
  }, { maxWait: 15_000, timeout: 30_000 }); // runs at deploy time, possibly far from the database
  if (!created) return { outcome: "super_admin_exists" };
  const delivered = await sendPasswordLinkTo(created, "The site setup");
  if (!delivered) await cancelPasswordLinks(created.id);
  return { outcome: "created", delivered };
}

/** An undelivered link is withdrawn, so the next deploy sends a fresh one instead of waiting 48 hours. */
async function cancelPasswordLinks(adminUserId: string) {
  await getDb().adminPasswordToken.updateMany({ where: { adminUserId, consumedAt: null }, data: { consumedAt: new Date() } });
}

/** Sends a new set-password link: for an invite that expired or went astray, or a forgotten password. */
export async function sendPasswordLink(actor: Actor, id: string): Promise<{ ok: true; delivered: boolean } | { ok: false; reason: StaffFailure }> {
  const admin = await getDb().adminUser.findFirst({ where: { id, deletedAt: null }, select: { id: true, email: true, fullName: true, isActive: true } });
  if (!admin) return { ok: false, reason: "not_found" };
  if (admin.id === actor.adminId) return { ok: false, reason: "self" };
  const delivered = await sendPasswordLinkTo(admin, await actorName(actor.adminId));
  await recordAudit({
    actorType: "ADMIN",
    actorId: actor.adminId,
    action: "staff.password_link_sent",
    entityType: "AdminUser",
    entityId: admin.id,
    meta: actor.meta,
    requestId: actor.requestId,
    metadata: { delivered },
  });
  return { ok: true, delivered };
}

/**
 * Changes a staff member's role, active state and permission overrides. An
 * omitted field is left as it is; `overrides` replaces the whole set.
 * Deactivating signs them out everywhere.
 */
export async function updateStaff(
  actor: Actor,
  id: string,
  input: { roleKey?: RoleKey; isActive?: boolean; overrides?: readonly Override[] },
): Promise<{ ok: true; staff: StaffMember } | { ok: false; reason: StaffFailure }> {
  if (id === actor.adminId) return { ok: false, reason: "self" };
  const db = getDb();
  const granted = await loadAdminPermissions(actor.adminId);
  const result = await db.$transaction(async (tx) => {
    const admin = await tx.adminUser.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, isActive: true, role: { select: { key: true } } },
    });
    if (!admin) return { ok: false as const, reason: "not_found" as const };
    const changes: Record<string, unknown> = {};

    if (input.roleKey && input.roleKey !== admin.role.key) {
      const role = await rolePermissions(tx, input.roleKey);
      if (!role) return { ok: false as const, reason: "unknown_role" as const };
      if (!role.permissions.every((p) => granted.has(p as Permission))) return { ok: false as const, reason: "escalation" as const };
      await tx.adminUser.update({ where: { id }, data: { roleId: role.id } });
      changes.role = { from: admin.role.key, to: input.roleKey };
    }
    if (input.overrides) {
      if (input.overrides.some((o) => o.effect === "GRANT" && !granted.has(o.permission))) {
        return { ok: false as const, reason: "escalation" as const };
      }
      const keys = await tx.adminPermission.findMany({ where: { key: { in: ALL_PERMISSIONS } }, select: { id: true, key: true } });
      const idOf = new Map(keys.map((k) => [k.key, k.id]));
      await tx.adminPermissionOverride.deleteMany({ where: { adminUserId: id } });
      const unique = new Map(input.overrides.map((o) => [o.permission, o]));
      await tx.adminPermissionOverride.createMany({
        data: [...unique.values()].map((o) => ({ adminUserId: id, permissionId: idOf.get(o.permission)!, effect: o.effect })),
      });
      changes.overrides = [...unique.values()].map((o) => `${o.effect === "GRANT" ? "+" : "-"}${o.permission}`);
    }
    if (input.isActive !== undefined && input.isActive !== admin.isActive) {
      await tx.adminUser.update({ where: { id }, data: { isActive: input.isActive } });
      if (!input.isActive) {
        await tx.adminSession.updateMany({ where: { adminUserId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: actor.adminId } });
      }
      changes.isActive = input.isActive;
    }
    if (Object.keys(changes).length === 0) return { ok: true as const };

    // Checked after the changes, inside the transaction: someone must still be able to manage staff.
    const self = await tx.adminUser.findUniqueOrThrow({
      where: { id },
      select: {
        isActive: true,
        role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
        permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
      },
    });
    const nowGranted = effectivePermissions(
      self.role.permissions.map((p) => p.permission.key),
      self.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
    );
    const stillManager = self.isActive && nowGranted.has("staff.manage");
    if (!stillManager && (await otherManagers(tx, id)) === 0) throw new LastManager();

    // Nobody keeps applications they can no longer open: they go back to the unassigned queue.
    if (!self.isActive || !nowGranted.has("registrations.read")) {
      const released = await releaseAssignments(tx, {
        adminId: id,
        reason: self.isActive ? "access_removed" : "staff_deactivated",
        byAdminId: actor.adminId,
        correlationId: actor.requestId,
      });
      if (released > 0) changes.releasedApplications = released;
    }

    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: actor.adminId,
        action: "staff.updated",
        entityType: "AdminUser",
        entityId: id,
        meta: actor.meta,
        requestId: actor.requestId,
        metadata: changes,
      },
      tx,
    );
    return { ok: true as const };
  }).catch((error: unknown) => {
    if (error instanceof LastManager) return { ok: false as const, reason: "last_manager" as const };
    throw error;
  });
  if (!result.ok) return result;
  return { ok: true, staff: (await getStaffMember(id))! };
}

class LastManager extends Error {}

/** Signs a staff member out everywhere (they can sign in again unless deactivated). */
export async function revokeStaffSessions(actor: Actor, id: string): Promise<{ ok: true; revoked: number } | { ok: false; reason: StaffFailure }> {
  const db = getDb();
  const admin = await db.adminUser.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!admin) return { ok: false, reason: "not_found" };
  const { count } = await db.adminSession.updateMany({
    where: { adminUserId: id, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: actor.adminId },
  });
  await recordAudit({
    actorType: "ADMIN",
    actorId: actor.adminId,
    action: "staff.sessions_revoked",
    entityType: "AdminUser",
    entityId: id,
    meta: actor.meta,
    requestId: actor.requestId,
    metadata: { revoked: count },
  });
  return { ok: true, revoked: count };
}

/** Is this set-password link still usable? (For showing the form; using it is checked again.) */
export async function passwordLinkValid(token: string): Promise<boolean> {
  if (!token || token.length > 200) return false;
  const record = await getDb().adminPasswordToken.findUnique({
    where: { tokenHash: keyed.hashToken(token) },
    select: { consumedAt: true, expiresAt: true, adminUser: { select: { isActive: true, deletedAt: true } } },
  });
  return Boolean(record && !record.consumedAt && record.expiresAt > new Date() && record.adminUser.isActive && !record.adminUser.deletedAt);
}

/**
 * Uses a set-password link once: sets the password, unlocks the account and ends every session.
 * A breached password is refused before the link is used up.
 */
export async function completePasswordSetup(
  token: string,
  password: string,
  meta: RequestMeta,
): Promise<{ ok: boolean; reason?: "breached_password" }> {
  if (!token || token.length > 200) return { ok: false };
  if ((await passwordBreachStatus(password)) === "breached") return { ok: false, reason: "breached_password" };
  const db = getDb();
  const record = await db.adminPasswordToken.findUnique({ where: { tokenHash: keyed.hashToken(token) }, select: { id: true, adminUserId: true } });
  if (!record) return { ok: false };
  const passwordHash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    const { count } = await tx.adminPasswordToken.updateMany({
      where: { id: record.id, consumedAt: null, expiresAt: { gt: new Date() }, adminUser: { isActive: true, deletedAt: null } },
      data: { consumedAt: new Date() },
    });
    if (count !== 1) return { ok: false };
    await tx.adminUser.update({ where: { id: record.adminUserId }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } });
    await tx.adminSession.updateMany({ where: { adminUserId: record.adminUserId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit(
      { actorType: "ADMIN", actorId: record.adminUserId, action: "staff.password_set", entityType: "AdminUser", entityId: record.adminUserId, meta },
      tx,
    );
    return { ok: true };
  });
}
