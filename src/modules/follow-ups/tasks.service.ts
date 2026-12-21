import "server-only";

import { randomUUID } from "node:crypto";

import type { ConversationPriority, FollowUpKind, FollowUpStatus, Prisma } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";
import type { Permission } from "@/lib/rbac/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";
import { publishEvent } from "@/modules/events/events.service";
import { WAITING_ON_BY_STATUS } from "@/modules/events/waiting-on";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";

import { addTime } from "./calendar";
import { closeTask, reassessApplication } from "./engine";
import { ACTIVE_STATUSES, CLOSED_STATUSES, type EscalationState, FOLLOW_UP_VIEWS, type FollowUpView, KIND, MANAGER_VIEWS } from "./kinds";
import { loadFollowUpSettings } from "./settings.service";
import { setWaitingOn } from "./waiting";

/**
 * What staff do with follow-ups: see them, add their own, acknowledge, mark done, hand
 * manual ones on; and escalations for those who manage the work. Everyone sees their own;
 * `followups.manage` sees all. Every change is audited.
 */

export type Actor = { adminId: string; permissions: ReadonlySet<Permission>; meta?: RequestMeta; requestId?: string };
const ACTIVE = [...ACTIVE_STATUSES];
const CLOSED = [...CLOSED_STATUSES];
const manages = (actor: Actor) => actor.permissions.has("followups.manage");


const taskSelect = {
  id: true,
  applicationId: true,
  kind: true,
  status: true,
  priority: true,
  reason: true,
  startedAt: true,
  dueAt: true,
  nextCheckAt: true,
  escalationLevel: true,
  attempts: true,
  lastReminderAt: true,
  acknowledgedAt: true,
  completedAt: true,
  resolution: true,
  createdAt: true,
  assignedAdmin: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
  completedBy: { select: { fullName: true } },
  application: {
    select: {
      reference: true,
      status: true,
      onBehalfOfName: true,
      service: { select: { name: true } },
      applicant: { select: { fullName: true } },
      guestApplicant: { select: { fullName: true } },
    },
  },
} satisfies Prisma.FollowUpTaskSelect;
type TaskRow = Prisma.FollowUpTaskGetPayload<{ select: typeof taskSelect }>;

export type FollowUpItem = ReturnType<typeof toView>;

function toView(row: TaskRow) {
  return {
    id: row.id,
    applicationId: row.applicationId,
    reference: row.application.reference,
    serviceName: row.application.service.name,
    applicationStatus: row.application.status,
    applicantName: row.application.applicant?.fullName ?? row.application.guestApplicant?.fullName ?? row.application.onBehalfOfName ?? null,
    kind: row.kind,
    kindLabel: KIND[row.kind].label,
    status: row.status,
    priority: row.priority,
    reason: row.reason,
    owner: row.assignedAdmin,
    createdBy: row.createdBy,
    startedAt: row.startedAt,
    dueAt: row.dueAt,
    nextCheckAt: row.nextCheckAt,
    escalationLevel: row.escalationLevel,
    reminders: row.attempts,
    lastReminderAt: row.lastReminderAt,
    acknowledgedAt: row.acknowledgedAt,
    completedAt: row.completedAt,
    completedBy: row.completedBy?.fullName ?? null,
    resolution: row.resolution,
    createdAt: row.createdAt,
  };
}

function viewWhere(view: FollowUpView, actor: Actor, now: Date): Prisma.FollowUpTaskWhereInput {
  const noDrafts = { kind: { not: "DRAFT_INACTIVE" as FollowUpKind } };
  switch (view) {
    case "mine":
      return { assignedAdminId: actor.adminId, status: { in: ACTIVE } };
    case "all":
      return { status: { in: ACTIVE }, ...noDrafts };
    case "overdue":
      return { status: { in: ACTIVE }, ...noDrafts, OR: [{ status: "OVERDUE" }, { escalationLevel: { gte: 1 } }, { dueAt: { lt: now } }] };
    case "unassigned":
      return { status: { in: ACTIVE }, assignedAdminId: null, ...noDrafts };
    case "customer":
      return { status: "WAITING_FOR_CUSTOMER" };
    case "agency":
      return { status: "WAITING_FOR_EXTERNAL_PARTY" };
    case "closed":
      return { status: { in: CLOSED }, completedAt: { gte: new Date(now.getTime() - 90 * 86_400_000) }, ...(manages(actor) ? {} : { assignedAdminId: actor.adminId }) };
  }
}

export async function listFollowUps(
  actor: Actor,
  query: { view?: FollowUpView; applicationId?: string; page: number; pageSize: number },
  now = new Date(),
): Promise<{ ok: true; items: FollowUpItem[]; meta: ReturnType<typeof pageMeta> } | { ok: false; reason: "forbidden" }> {
  const view = query.view ?? "mine";
  // One application's follow-ups are visible to anyone who can open the application.
  let where: Prisma.FollowUpTaskWhereInput;
  if (query.applicationId) where = { applicationId: query.applicationId, status: { in: view === "closed" ? CLOSED : ACTIVE } };
  else if (MANAGER_VIEWS.has(view) && !manages(actor)) return { ok: false, reason: "forbidden" };
  else where = viewWhere(view, actor, now);
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.followUpTask.findMany({
      where,
      select: taskSelect,
      orderBy: view === "closed" ? [{ completedAt: "desc" }, { id: "desc" }] : [{ escalationLevel: "desc" }, { dueAt: "asc" }, { id: "asc" }],
      ...pageArgs(query.page, query.pageSize),
    }),
    db.followUpTask.count({ where }),
  ]);
  return { ok: true, items: rows.map(toView), meta: pageMeta(query.page, query.pageSize, total) };
}

/** How many follow-ups each view holds, for tabs and badges. */
export async function countFollowUps(actor: Actor, now = new Date()): Promise<Partial<Record<FollowUpView, number>>> {
  const views = FOLLOW_UP_VIEWS.filter((v) => v !== "closed" && (v === "mine" || manages(actor)));
  const counts = await Promise.all(views.map((v) => getDb().followUpTask.count({ where: viewWhere(v, actor, now) })));
  return Object.fromEntries(views.map((v, i) => [v, counts[i]]));
}

export async function getFollowUp(id: string): Promise<FollowUpItem | null> {
  const row = await getDb().followUpTask.findUnique({ where: { id }, select: taskSelect });
  return row ? toView(row) : null;
}

export type TaskFailure = { ok: false; reason: "not_found" | "forbidden" | "closed" | "not_manual" | "not_assignable" | "application_closed" };

async function loadForChange(actor: Actor, id: string) {
  const task = await getDb().followUpTask.findUnique({
    where: { id },
    select: { id: true, kind: true, status: true, assignedAdminId: true, applicationId: true, nextCheckAt: true, escalationLevel: true, application: { select: { serviceId: true } } },
  });
  if (!task) return { ok: false as const, reason: "not_found" as const };
  if (task.assignedAdminId !== actor.adminId && !manages(actor)) return { ok: false as const, reason: "forbidden" as const };
  if (!(ACTIVE as string[]).includes(task.status)) return { ok: false as const, reason: "closed" as const };
  return { ok: true as const, task };
}

async function done(actor: Actor, id: string): Promise<{ ok: true; followUp: FollowUpItem }> {
  await scheduleOutboxDelivery();
  return { ok: true, followUp: (await getFollowUp(id))! };
}

/**
 * "I'm on it": puts off the next escalation by one escalation period from now (or four
 * working hours), and acknowledges escalations already sent. It does not close the
 * follow-up: that happens when the work is done.
 */
export async function acknowledgeFollowUp(actor: Actor, id: string, now = new Date()): Promise<{ ok: true; followUp: FollowUpItem } | TaskFailure> {
  const found = await loadForChange(actor, id);
  if (!found.ok) return found;
  const { task } = found;
  const settings = await loadFollowUpSettings();
  const def = KIND[task.kind];
  const policy = settings.policy(task.kind, task.application.serviceId);
  const cooldown = addTime(def.clock, now, policy.escalateAfterMinutes ?? 4 * 60, settings.calendar);
  await getDb().$transaction(async (tx) => {
    await tx.followUpTask.updateMany({
      where: { id, status: { in: ACTIVE } },
      data: {
        acknowledgedAt: now,
        acknowledgedById: actor.adminId,
        ...(def.party === "staff" ? { status: "IN_PROGRESS" as FollowUpStatus } : {}),
        ...(task.nextCheckAt && task.nextCheckAt < cooldown ? { nextCheckAt: cooldown } : {}),
      },
    });
    await tx.escalation.updateMany({ where: { taskId: id, acknowledgedAt: null }, data: { acknowledgedAt: now, acknowledgedById: actor.adminId } });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "follow_up.acknowledged", entityType: "FollowUpTask", entityId: id, meta: actor.meta, requestId: actor.requestId, metadata: { kind: task.kind, level: task.escalationLevel } },
      tx,
    );
  });
  return done(actor, id);
}

/**
 * Marks a follow-up done by hand, with an optional note. An automatic one is not reopened
 * for the same situation; a new situation (the applicant writes again) opens a new one.
 */
export async function completeFollowUp(actor: Actor, id: string, note: string | undefined, now = new Date()): Promise<{ ok: true; followUp: FollowUpItem } | TaskFailure> {
  const found = await loadForChange(actor, id);
  if (!found.ok) return found;
  const closed = await closeTask(id, "COMPLETED", note?.trim() || "Marked done", now, actor.adminId);
  if (!closed) return { ok: false, reason: "closed" };
  await recordAudit({ actorType: "ADMIN", actorId: actor.adminId, action: "follow_up.completed", entityType: "FollowUpTask", entityId: id, meta: actor.meta, requestId: actor.requestId, metadata: { kind: found.task.kind } });
  return done(actor, id);
}

/** Changes priority, and for manual follow-ups the due date and wording. */
export async function updateFollowUp(
  actor: Actor,
  id: string,
  input: { priority?: ConversationPriority; dueAt?: Date; reason?: string },
): Promise<{ ok: true; followUp: FollowUpItem } | TaskFailure> {
  const found = await loadForChange(actor, id);
  if (!found.ok) return found;
  if ((input.dueAt || input.reason) && found.task.kind !== "MANUAL") return { ok: false, reason: "not_manual" };
  await getDb().$transaction(async (tx) => {
    await tx.followUpTask.updateMany({
      where: { id, status: { in: ACTIVE } },
      data: {
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        // A new due date starts the escalation ladder again.
        ...(input.dueAt ? { dueAt: input.dueAt, nextCheckAt: input.dueAt, escalationLevel: 0, status: "PENDING" as FollowUpStatus } : {}),
      },
    });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "follow_up.updated", entityType: "FollowUpTask", entityId: id, meta: actor.meta, requestId: actor.requestId, metadata: { fields: Object.keys(input) } },
      tx,
    );
  });
  return done(actor, id);
}

async function isAssignable(adminId: string): Promise<boolean> {
  const admin = await getDb().adminUser.findFirst({ where: { id: adminId, isActive: true, deletedAt: null }, select: { id: true } });
  return Boolean(admin);
}

/** Hands a manual follow-up to someone else. Automatic ones follow the application's assignee. */
export async function reassignFollowUp(actor: Actor, id: string, adminId: string): Promise<{ ok: true; followUp: FollowUpItem } | TaskFailure> {
  const found = await loadForChange(actor, id);
  if (!found.ok) return found;
  if (found.task.kind !== "MANUAL") return { ok: false, reason: "not_manual" };
  if (!(await isAssignable(adminId))) return { ok: false, reason: "not_assignable" };
  await getDb().$transaction(async (tx) => {
    await tx.followUpTask.updateMany({ where: { id, status: { in: ACTIVE } }, data: { assignedAdminId: adminId } });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "follow_up.reassigned", entityType: "FollowUpTask", entityId: id, meta: actor.meta, requestId: actor.requestId, metadata: { from: found.task.assignedAdminId, to: adminId } },
      tx,
    );
  });
  return done(actor, id);
}

/** A follow-up staff add themselves: their words, their due date, for themselves or (managers and assigners) someone else. */
export async function createFollowUp(
  actor: Actor,
  input: { applicationId: string; reason: string; dueAt: Date; priority?: ConversationPriority; assigneeId?: string },
  now = new Date(),
): Promise<{ ok: true; followUp: FollowUpItem } | TaskFailure> {
  const db = getDb();
  const app = await db.registrationApplication.findFirst({ where: { id: input.applicationId, deletedAt: null }, select: { id: true, status: true } });
  if (!app) return { ok: false, reason: "not_found" };
  if (["DRAFT", "REJECTED", "COMPLETED", "CANCELLED"].includes(app.status)) return { ok: false, reason: "application_closed" };
  const owner = input.assigneeId ?? actor.adminId;
  if (owner !== actor.adminId && !manages(actor) && !actor.permissions.has("registrations.assign")) return { ok: false, reason: "forbidden" };
  if (!(await isAssignable(owner))) return { ok: false, reason: "not_assignable" };
  const id = await db.$transaction(async (tx) => {
    const task = await tx.followUpTask.create({
      data: {
        applicationId: app.id,
        kind: "MANUAL",
        status: "PENDING",
        priority: input.priority ?? "NORMAL",
        reason: input.reason,
        assignedAdminId: owner,
        createdById: actor.adminId,
        startedAt: now,
        dueAt: input.dueAt,
        nextCheckAt: input.dueAt,
      },
      select: { id: true },
    });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "follow_up.created", entityType: "FollowUpTask", entityId: task.id, meta: actor.meta, requestId: actor.requestId, metadata: { applicationId: app.id, assigneeId: owner } },
      tx,
    );
    return task.id;
  });
  return { ok: true, followUp: (await getFollowUp(id))! };
}

// ─── Escalations ─────────────────────────────────────────────────────────────


export async function listEscalations(query: { state?: EscalationState; page: number; pageSize: number }) {
  const state = query.state ?? "open";
  const where: Prisma.EscalationWhereInput =
    state === "open" ? { resolvedAt: null, acknowledgedAt: null } : state === "acknowledged" ? { resolvedAt: null, acknowledgedAt: { not: null } } : { resolvedAt: { not: null } };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.escalation.findMany({
      where,
      orderBy: state === "resolved" ? [{ resolvedAt: "desc" }, { id: "desc" }] : [{ level: "desc" }, { createdAt: "asc" }, { id: "asc" }],
      ...pageArgs(query.page, query.pageSize),
      select: {
        id: true,
        taskId: true,
        applicationId: true,
        level: true,
        reason: true,
        trigger: true,
        recipients: true,
        createdAt: true,
        acknowledgedAt: true,
        resolvedAt: true,
        resolution: true,
        acknowledgedBy: { select: { fullName: true } },
        task: { select: { kind: true, assignedAdmin: { select: { id: true, fullName: true } } } },
        application: { select: { reference: true, service: { select: { name: true } } } },
      },
    }),
    db.escalation.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      followUpId: r.taskId,
      applicationId: r.applicationId,
      reference: r.application.reference,
      serviceName: r.application.service.name,
      kind: r.task.kind,
      kindLabel: KIND[r.task.kind].label,
      owner: r.task.assignedAdmin,
      level: r.level,
      reason: r.reason,
      trigger: r.trigger,
      recipients: r.recipients,
      createdAt: r.createdAt,
      acknowledgedAt: r.acknowledgedAt,
      acknowledgedBy: r.acknowledgedBy?.fullName ?? null,
      resolvedAt: r.resolvedAt,
      resolution: r.resolution,
    })),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

/** Acknowledging an escalation acknowledges its follow-up (managers only). */
export async function acknowledgeEscalation(actor: Actor, id: string, now = new Date()) {
  const escalation = await getDb().escalation.findUnique({ where: { id }, select: { taskId: true, resolvedAt: true } });
  if (!escalation) return { ok: false as const, reason: "not_found" as const };
  if (escalation.resolvedAt) return { ok: false as const, reason: "closed" as const };
  return acknowledgeFollowUp(actor, escalation.taskId, now);
}

// ─── Waiting on an agency ────────────────────────────────────────────────────

export type AuthorityFailure = { ok: false; reason: "not_found" | "invalid_status" | "not_waiting" };

/**
 * Records that the application was filed with an agency: their clock starts and ours stops,
 * so the wait is not counted against staff. The applicant sees it in their account.
 */
export async function markWithAuthority(
  actor: Actor,
  applicationId: string,
  input: { authority: string; expectedAt?: Date | null },
  now = new Date(),
): Promise<{ ok: true } | AuthorityFailure> {
  const db = getDb();
  const app = await db.registrationApplication.findFirst({ where: { id: applicationId, deletedAt: null }, select: { id: true, reference: true, status: true, waitingOn: true } });
  if (!app) return { ok: false, reason: "not_found" };
  if (app.status !== "UNDER_REVIEW" && app.status !== "APPROVED") return { ok: false, reason: "invalid_status" };
  const expectedAt = input.expectedAt ?? null;
  await db.$transaction(async (tx) => {
    const moved = await setWaitingOn(tx, app.id, "AUTHORITY", now, { name: input.authority, expectedAt });
    // Already with an agency: only the name or date changes; the clock keeps running.
    if (!moved) await tx.registrationApplication.update({ where: { id: app.id }, data: { authorityName: input.authority, authorityExpectedAt: expectedAt } });
    await publishEvent(tx, {
      type: "application.waiting_changed",
      key: `waiting:${app.id}:${randomUUID()}`,
      applicationId: app.id,
      actor: { type: "ADMIN", id: actor.adminId },
      payload: { reference: app.reference, waitingOn: "AUTHORITY", authority: input.authority, expectedAt: expectedAt?.toISOString() ?? null, changed: moved },
      correlationId: actor.requestId,
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: actor.adminId,
        action: "registration.waiting_on_authority",
        entityType: "RegistrationApplication",
        entityId: app.id,
        meta: actor.meta,
        requestId: actor.requestId,
        metadata: { authority: input.authority, expectedAt: expectedAt?.toISOString() ?? null },
      },
      tx,
    );
  });
  await reassessApplication(app.id, { now });
  await scheduleOutboxDelivery();
  return { ok: true };
}

/** The agency answered: back to whoever the status says. */
export async function clearAuthority(actor: Actor, applicationId: string, now = new Date()): Promise<{ ok: true } | AuthorityFailure> {
  const db = getDb();
  const app = await db.registrationApplication.findFirst({ where: { id: applicationId, deletedAt: null }, select: { id: true, reference: true, status: true, waitingOn: true } });
  if (!app) return { ok: false, reason: "not_found" };
  if (app.waitingOn !== "AUTHORITY") return { ok: false, reason: "not_waiting" };
  const next = WAITING_ON_BY_STATUS[app.status];
  await db.$transaction(async (tx) => {
    await setWaitingOn(tx, app.id, next, now);
    await publishEvent(tx, {
      type: "application.waiting_changed",
      key: `waiting:${app.id}:${randomUUID()}`,
      applicationId: app.id,
      actor: { type: "ADMIN", id: actor.adminId },
      payload: { reference: app.reference, waitingOn: next, authority: null, expectedAt: null, changed: true },
      correlationId: actor.requestId,
    });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "registration.authority_responded", entityType: "RegistrationApplication", entityId: app.id, meta: actor.meta, requestId: actor.requestId },
      tx,
    );
  });
  await reassessApplication(app.id, { now });
  await scheduleOutboxDelivery();
  return { ok: true };
}
