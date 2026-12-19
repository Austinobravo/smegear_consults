import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { effectivePermissions } from "@/lib/rbac/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";
import { type AssignmentReason, publishEvent } from "@/modules/events/events.service";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { isTerminal } from "@/registration-engine/status";

/**
 * Who is responsible for an application. Every change is one transaction: the application,
 * its conversation, an append-only history row, the audit entry and the domain event that
 * tells the people involved. An application is never left with an assignee who can no
 * longer act on it: see `releaseAssignments`.
 */

type Tx = Prisma.TransactionClient;
type Actor = { adminId: string; meta?: RequestMeta; requestId?: string };

/** The permission an assignee needs to work on an application at all. */
const HOLDS_APPLICATIONS = "registrations.read" as const;

const staffSelect = {
  id: true,
  fullName: true,
  role: { select: { name: true, permissions: { select: { permission: { select: { key: true } } } } } },
  permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
} satisfies Prisma.AdminUserSelect;

type StaffRow = Prisma.AdminUserGetPayload<{ select: typeof staffSelect }>;

function canHold(row: StaffRow): boolean {
  return effectivePermissions(
    row.role.permissions.map((p) => p.permission.key),
    row.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
  ).has(HOLDS_APPLICATIONS);
}

export type AssignableStaff = { id: string; fullName: string; roleName: string };

/** Active staff who can be given applications, by name. */
export async function listAssignableStaff(): Promise<AssignableStaff[]> {
  const rows = await getDb().adminUser.findMany({
    where: { isActive: true, deletedAt: null },
    select: staffSelect,
    orderBy: { fullName: "asc" },
  });
  return rows.filter(canHold).map((row) => ({ id: row.id, fullName: row.fullName, roleName: row.role.name }));
}

export type AssignFailure = { ok: false; reason: "not_found" | "closed" | "not_assignable" | "conflict" };
export type Assigned = { ok: true; changed: boolean; assignee: { id: string; fullName: string } | null };

/** Assigns an application to a staff member, or (adminId null) moves it to the unassigned queue. */
export async function assignApplication(actor: Actor, input: { applicationId: string; adminId: string | null; note?: string }): Promise<Assigned | AssignFailure> {
  const result = await getDb().$transaction(async (tx) => {
    const app = await tx.registrationApplication.findFirst({
      where: { id: input.applicationId, deletedAt: null },
      select: { id: true, reference: true, status: true, assignedAdminId: true, assignedAdmin: { select: { id: true, fullName: true } } },
    });
    if (!app) return { ok: false as const, reason: "not_found" as const };
    if (app.assignedAdminId === input.adminId) return { ok: true as const, changed: false, assignee: app.assignedAdmin };
    if (isTerminal(app.status)) return { ok: false as const, reason: "closed" as const };

    let assignee: { id: string; fullName: string } | null = null;
    if (input.adminId) {
      const row = await tx.adminUser.findFirst({ where: { id: input.adminId, isActive: true, deletedAt: null }, select: staffSelect });
      if (!row || !canHold(row)) return { ok: false as const, reason: "not_assignable" as const };
      assignee = { id: row.id, fullName: row.fullName };
    }
    const reason: AssignmentReason = !input.adminId ? "unassigned" : app.assignedAdminId ? "reassigned" : "assigned";
    const moved = await moveAssignment(tx, {
      applicationId: app.id,
      reference: app.reference,
      from: app.assignedAdminId,
      to: input.adminId,
      reason,
      note: input.note?.trim() || null,
      byAdminId: actor.adminId,
      correlationId: actor.requestId,
    });
    if (!moved) return { ok: false as const, reason: "conflict" as const };
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: actor.adminId,
        action: "registration.assigned",
        entityType: "RegistrationApplication",
        entityId: app.id,
        meta: actor.meta,
        requestId: actor.requestId,
        metadata: { reference: app.reference, from: app.assignedAdminId, to: input.adminId, reason },
      },
      tx,
    );
    return { ok: true as const, changed: true, assignee };
  });
  if (result.ok && result.changed) await scheduleOutboxDelivery();
  return result;
}

/**
 * Moves an application from one assignee to another inside the caller's transaction.
 * Conditional on the assignee still being `from`, so two admins cannot both reassign it;
 * returns false when someone else got there first.
 */
async function moveAssignment(
  tx: Tx,
  input: {
    applicationId: string;
    reference: string;
    from: string | null;
    to: string | null;
    reason: AssignmentReason;
    note: string | null;
    byAdminId: string | null;
    correlationId?: string;
  },
): Promise<boolean> {
  const now = new Date();
  const { count } = await tx.registrationApplication.updateMany({
    where: { id: input.applicationId, assignedAdminId: input.from },
    data: { assignedAdminId: input.to, assignedAt: input.to ? now : null },
  });
  if (count === 0) return false;
  await tx.conversation.updateMany({ where: { applicationId: input.applicationId }, data: { assignedAdminId: input.to } });
  const history = await tx.applicationAssignment.create({
    data: {
      applicationId: input.applicationId,
      adminId: input.to,
      previousAdminId: input.from,
      assignedById: input.byAdminId,
      reason: input.reason,
      note: input.note,
    },
    select: { id: true },
  });
  await publishEvent(tx, {
    type: "application.assigned",
    key: `assignment:${history.id}`,
    applicationId: input.applicationId,
    actor: input.byAdminId ? { type: "ADMIN", id: input.byAdminId } : { type: "SYSTEM", id: null },
    payload: { reference: input.reference, adminId: input.to, previousAdminId: input.from, reason: input.reason },
    correlationId: input.correlationId,
  });
  return true;
}

/**
 * Moves every open application of a staff member to the unassigned queue, inside the
 * transaction that deactivates them or removes their access. Closed applications keep
 * their assignee, as a record of who handled them. Returns how many were released.
 */
export async function releaseAssignments(
  tx: Tx,
  input: { adminId: string; reason: "staff_deactivated" | "access_removed"; byAdminId: string; correlationId?: string },
): Promise<number> {
  const open = await tx.registrationApplication.findMany({
    where: { assignedAdminId: input.adminId, deletedAt: null, status: { notIn: ["REJECTED", "COMPLETED", "CANCELLED"] } },
    select: { id: true, reference: true },
  });
  let released = 0;
  for (const app of open) {
    const moved = await moveAssignment(tx, {
      applicationId: app.id,
      reference: app.reference,
      from: input.adminId,
      to: null,
      reason: input.reason,
      note: null,
      byAdminId: input.byAdminId,
      correlationId: input.correlationId,
    });
    if (moved) released++;
  }
  return released;
}

export type AssignmentHistoryEntry = {
  id: string;
  reason: string;
  note: string | null;
  createdAt: Date;
  to: string | null;
  from: string | null;
  by: string | null;
};

/** Newest first, with names (a deleted staff record shows as null). */
export async function assignmentHistory(applicationId: string, take = 20): Promise<AssignmentHistoryEntry[]> {
  const rows = await getDb().applicationAssignment.findMany({
    where: { applicationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    select: {
      id: true,
      reason: true,
      note: true,
      createdAt: true,
      admin: { select: { fullName: true } },
      previousAdmin: { select: { fullName: true } },
      assignedBy: { select: { fullName: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    reason: r.reason,
    note: r.note,
    createdAt: r.createdAt,
    to: r.admin?.fullName ?? null,
    from: r.previousAdmin?.fullName ?? null,
    by: r.assignedBy?.fullName ?? null,
  }));
}
