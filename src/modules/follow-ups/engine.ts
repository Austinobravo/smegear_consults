import "server-only";

import type { FollowUpChannel, FollowUpAudience, FollowUpKind, FollowUpStatus, Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";
import { effectivePermissions } from "@/lib/rbac/permissions";
import { raiseAlertSafely } from "@/modules/management/alerts.service";
import { enqueueEmails } from "@/modules/notifications/outbox";
import { customerWantsEmail, loadRules } from "@/modules/notifications/settings.service";
import { type Notice, notifyStaff } from "@/modules/notifications/staff-notify";
import { queueApplicantWhatsApp } from "@/modules/whatsapp/notify";

import { addTime, isQuietTime, nextAllowedTime } from "./calendar";
import { type ApplicationSnapshot, DRAFT_REMINDER_HORIZON_DAYS, isClosedApplication, wantedFollowUps } from "./conditions";
import { ACTIVE_STATUSES, KIND, type KindDefinition, type Policy } from "./kinds";
import { type FollowUpSettings, loadFollowUpSettings } from "./settings.service";

/**
 * The follow-up engine. Nothing here runs on a timer: `reassessApplication` compares an
 * application's state with its open follow-ups (after every event that could change it, and
 * before every step), and `runFollowUps` (every 5 minutes, from the outbox cron) opens what is
 * missing and takes each due follow-up one step: a customer reminder, the owner's reminder,
 * then admins, then super admins. Each step happens once (unique keys), escalation stops at
 * level 3, and a follow-up closes by itself when its situation ends.
 */

const db = () => getDb();
const ACTIVE = [...ACTIVE_STATUSES];
const STALE_LOCK_MS = 10 * 60_000;
const RETRY_AFTER_ERROR_MS = 15 * 60_000;
/** The sweep skips an application with a follow-up of the kind opened this recently (see sweep). */
const SWEEP_SKIP_RECENT_DAYS = 7;

type Snapshot = ApplicationSnapshot & { reference: string; serviceName: string };

async function loadSnapshot(applicationId: string): Promise<Snapshot | null> {
  const app = await db().registrationApplication.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      reference: true,
      status: true,
      serviceId: true,
      service: { select: { name: true } },
      assignedAdminId: true,
      applicantUserId: true,
      apiClientId: true,
      createdByAdminId: true,
      deletedAt: true,
      createdAt: true,
      submittedAt: true,
      draftSavedAt: true,
      waitingOn: true,
      waitingOnSince: true,
      authorityExpectedAt: true,
      statusHistory: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      conversation: { select: { id: true, status: true, awaiting: true, lastStaffMessageAt: true } },
    },
  });
  if (!app) return null;
  let firstUnansweredAt: Date | null = null;
  if (app.conversation?.awaiting === "STAFF") {
    const first = await db().conversationMessage.findFirst({
      where: {
        conversationId: app.conversation.id,
        authorType: "CUSTOMER",
        visibility: "CUSTOMER",
        ...(app.conversation.lastStaffMessageAt ? { createdAt: { gt: app.conversation.lastStaffMessageAt } } : {}),
      },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    firstUnansweredAt = first?.createdAt ?? null;
  }
  return {
    id: app.id,
    reference: app.reference,
    serviceName: app.service.name,
    status: app.status,
    serviceId: app.serviceId,
    assignedAdminId: app.assignedAdminId,
    applicantUserId: app.applicantUserId,
    apiClientId: app.apiClientId,
    createdByAdminId: app.createdByAdminId,
    deleted: Boolean(app.deletedAt),
    createdAt: app.createdAt,
    draftSavedAt: app.draftSavedAt,
    waitingOn: app.waitingOn,
    waitingOnSince: app.waitingOnSince,
    authorityExpectedAt: app.authorityExpectedAt,
    statusSince: app.statusHistory[0]?.createdAt ?? app.submittedAt ?? app.createdAt,
    conversation: app.conversation
      ? { status: app.conversation.status, awaiting: app.conversation.awaiting, lastStaffMessageAt: app.conversation.lastStaffMessageAt, firstUnansweredAt }
      : null,
  };
}

/** Closes an open follow-up and resolves its escalations. False when it was already closed. */
export async function closeTask(
  taskId: string,
  status: Extract<FollowUpStatus, "COMPLETED" | "CANCELLED">,
  resolution: string,
  now = new Date(),
  completedById: string | null = null,
): Promise<boolean> {
  return db().$transaction(async (tx) => {
    const { count } = await tx.followUpTask.updateMany({
      where: { id: taskId, status: { in: ACTIVE } },
      data: { status, completedAt: now, completedById, nextCheckAt: null, lockedAt: null, resolution },
    });
    if (count === 0) return false;
    await tx.escalation.updateMany({ where: { taskId, resolvedAt: null }, data: { resolvedAt: now, resolution } });
    return true;
  });
}

const closedReason = (app: Snapshot | null) =>
  !app || app.deleted ? "Application deleted" : app.status === "COMPLETED" ? "Application completed" : app.status === "REJECTED" ? "Application not approved" : "Application cancelled";

export type Reassessed = { opened: number; closed: number };

/**
 * Brings an application's automatic follow-ups in line with its state: closes those whose
 * situation ended (or started again), opens those that are missing, and keeps owners and
 * agency dates in step. Manual follow-ups close only when the application does.
 */
export async function reassessApplication(
  applicationId: string,
  options: { now?: Date; settings?: FollowUpSettings; sourceEventId?: string | null } = {},
): Promise<Reassessed> {
  const now = options.now ?? new Date();
  const settings = options.settings ?? (await loadFollowUpSettings());
  const app = await loadSnapshot(applicationId);
  const wanted = app ? wantedFollowUps(app, now) : [];
  const appClosed = !app || isClosedApplication(app);
  const active = await db().followUpTask.findMany({
    where: { applicationId, status: { in: ACTIVE } },
    select: { id: true, kind: true, startedAt: true, dueAt: true, assignedAdminId: true, escalationLevel: true },
  });

  const result: Reassessed = { opened: 0, closed: 0 };
  const kept = new Set<FollowUpKind>();
  for (const task of active) {
    if (task.kind === "MANUAL") {
      if (appClosed && (await closeTask(task.id, "CANCELLED", closedReason(app), now))) result.closed++;
      continue;
    }
    const want = wanted.find((w) => w.kind === task.kind);
    const enabled = app ? settings.policy(task.kind, app.serviceId).enabled : false;
    if (!app || !want || want.startedAt.getTime() !== task.startedAt.getTime() || !enabled) {
      const resolution = appClosed ? closedReason(app) : !enabled ? "Turned off in follow-up settings" : want ? "Started again" : KIND[task.kind].resolvedBy;
      if (await closeTask(task.id, appClosed || !enabled ? "CANCELLED" : "COMPLETED", resolution, now)) result.closed++;
      continue;
    }
    kept.add(task.kind);
    const data: Prisma.FollowUpTaskUncheckedUpdateManyInput = {};
    const owner = task.kind === "DRAFT_INACTIVE" ? null : app.assignedAdminId;
    if (task.assignedAdminId !== owner) data.assignedAdminId = owner;
    // A new expected date from the agency moves the reminder, until it has fired.
    if (want.dueAt && want.dueAt.getTime() !== task.dueAt.getTime() && task.escalationLevel === 0) {
      data.dueAt = want.dueAt;
      data.nextCheckAt = want.dueAt;
    }
    if (Object.keys(data).length > 0) await db().followUpTask.updateMany({ where: { id: task.id, status: { in: ACTIVE } }, data });
  }
  if (!app) return result;

  for (const want of wanted) {
    if (kept.has(want.kind)) continue;
    const policy = settings.policy(want.kind, app.serviceId);
    if (!policy.enabled) continue;
    const def = KIND[want.kind];
    const dueAt = want.dueAt ?? addTime(def.clock, want.startedAt, policy.firstAfterMinutes, settings.calendar);
    const { count } = await db().followUpTask.createMany({
      data: [
        {
          applicationId,
          kind: want.kind,
          status: def.openStatus,
          reason: want.reason,
          assignedAdminId: want.kind === "DRAFT_INACTIVE" ? null : app.assignedAdminId,
          sourceEventId: options.sourceEventId ?? null,
          startedAt: want.startedAt,
          dueAt,
          nextCheckAt: dueAt,
        },
      ],
      // The active-kind index, or this episode already handled (closed by hand): nothing to add.
      skipDuplicates: true,
    });
    result.opened += count;
  }
  return result;
}

// ─── Steps ───────────────────────────────────────────────────────────────────

type RunContext = { now: Date; settings: FollowUpSettings; managers: Map<2 | 3, Promise<string[]>> };

/** Active staff who receive escalations at a level: admins (followups.manage, not super admins), or super admins. */
function managers(ctx: RunContext, level: 2 | 3): Promise<string[]> {
  let found = ctx.managers.get(level);
  if (!found) {
    found = db()
      .adminUser.findMany({
        where: { isActive: true, deletedAt: null },
        select: {
          id: true,
          role: { select: { key: true, permissions: { select: { permission: { select: { key: true } } } } } },
          permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
        },
      })
      .then((rows) =>
        rows
          .filter((row) => {
            if (level === 3) return row.role.key === "SUPER_ADMIN";
            if (row.role.key === "SUPER_ADMIN") return false;
            return effectivePermissions(
              row.role.permissions.map((p) => p.permission.key),
              row.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
            ).has("followups.manage");
          })
          .map((row) => row.id),
      );
    ctx.managers.set(level, found);
  }
  return found;
}

async function activeStaff(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  return (await db().adminUser.findMany({ where: { id: { in: ids }, isActive: true, deletedAt: null }, select: { id: true } })).map((a) => a.id);
}

const taskSelect = {
  id: true,
  applicationId: true,
  kind: true,
  status: true,
  reason: true,
  priority: true,
  assignedAdminId: true,
  dueAt: true,
  nextCheckAt: true,
  escalationLevel: true,
  attempts: true,
  application: {
    select: {
      reference: true,
      serviceId: true,
      apiClientId: true,
      service: { select: { name: true } },
      applicant: { select: { id: true, email: true, fullName: true, deletedAt: true } },
    },
  },
} satisfies Prisma.FollowUpTaskSelect;
type StepTask = Prisma.FollowUpTaskGetPayload<{ select: typeof taskSelect }>;

type AttemptRow = { channel: FollowUpChannel; audience: FollowUpAudience; outcome: string; level?: number; recipientAdminId?: string | null; key: string };

async function recordAttempts(taskId: string, rows: AttemptRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db().followUpAttempt.createMany({
    data: rows.map((r) => ({ taskId, channel: r.channel, audience: r.audience, outcome: r.outcome, level: r.level ?? 0, recipientAdminId: r.recipientAdminId ?? null, dedupeKey: r.key })),
    skipDuplicates: true,
  });
}

const REMINDER_REASON = { CUSTOMER_ACTION: "action", CUSTOMER_REPLY: "reply", DRAFT_INACTIVE: "draft" } as const;
const REMINDER_TITLE = {
  action: "Reminder: we need something from you",
  reply: "Reminder: our team is waiting for your reply",
  draft: "You have an unfinished application",
} as const;

/** Whether reminders can reach the customer at all: their own account, not a partner's or staff's application. */
function reachable(task: StepTask): boolean {
  const applicant = task.application.applicant;
  return Boolean(applicant && !applicant.deletedAt && !task.application.apiClientId) && task.kind in REMINDER_REASON;
}

/** One reminder to the customer: a dashboard notice always, email and WhatsApp when the rules and their choice allow. */
async function remindCustomer(task: StepTask, attempt: number, def: KindDefinition): Promise<void> {
  const applicant = task.application.applicant!;
  const reason = REMINDER_REASON[task.kind as keyof typeof REMINDER_REASON];
  const key = `followup:${task.id}:r${attempt}`;
  const rule = def.reminderRule!;
  const { reference, service } = task.application;
  const rows: AttemptRow[] = [];

  await db().notification.createMany({
    data: [{ userId: applicant.id, applicationId: task.applicationId, type: "application.reminder", title: REMINDER_TITLE[reason], body: `${service.name}, ${reference}`, dedupeKey: `${key}:notice` }],
    skipDuplicates: true,
  });
  rows.push({ channel: "IN_APP", audience: "CUSTOMER", outcome: "queued", key: `${key}:in_app` });

  const wants = await customerWantsEmail(applicant.id, "reminders");
  const rules = await loadRules();
  let email = "queued";
  if (!rules.allows(rule, "APPLICANT")) email = "rule_off";
  else if (!wants) email = "preference_off";
  else {
    await enqueueEmails(db(), [
      {
        template: "application.reminder",
        to: applicant.email,
        dedupeKey: `${key}:email`,
        payload: { name: applicant.fullName || "there", reference, serviceName: service.name, applicationId: task.applicationId, reason, attempt },
      },
    ]);
  }
  rows.push({ channel: "EMAIL", audience: "CUSTOMER", outcome: email, key: `${key}:email` });

  const whatsapp = wants ? await queueApplicantWhatsApp({ applicationId: task.applicationId, purpose: "application.reminder", ruleEvent: rule, dedupeKey: `${key}:whatsapp` }) : "preference_off";
  rows.push({ channel: "WHATSAPP", audience: "CUSTOMER", outcome: whatsapp, key: `${key}:whatsapp` });
  await recordAttempts(task.id, rows);
}

const LEVEL_TRIGGER = {
  1: "Due date passed",
  2: "Still open after the owner was reminded",
  3: "Still open after admins were alerted",
} as const;

/**
 * Raises a follow-up to its next level and tells the people there. Level 1 is the owner;
 * with no owner it goes to admins (when escalation is on). Admins, then super admins; an
 * empty level is skipped. After level 3, or with escalation off, nothing more is sent.
 */
async function escalate(task: StepTask, policy: Policy, def: KindDefinition, ctx: RunContext): Promise<void> {
  const escalates = policy.escalateAfterMinutes !== null;
  let level = task.escalationLevel + 1;
  let recipients: string[] = [];
  while (level <= 3) {
    if (level > 1 && !escalates) break;
    recipients = level === 1 ? await activeStaff(task.assignedAdminId ? [task.assignedAdminId] : []) : await managers(ctx, level as 2 | 3);
    if (recipients.length > 0) break;
    level++;
  }
  if (level > 3 || recipients.length === 0) {
    // Nobody further to tell: it stays open (and overdue for staff work) until resolved.
    await db().followUpTask.updateMany({
      where: { id: task.id, status: { in: ACTIVE } },
      data: { nextCheckAt: null, ...(def.party === "staff" && task.status !== "IN_PROGRESS" ? { status: "OVERDUE" } : {}) },
    });
    return;
  }

  const { now } = ctx;
  const next = level < 3 && escalates ? addTime(def.clock, now, policy.escalateAfterMinutes!, ctx.settings.calendar) : null;
  // The task is moved first: if it was closed meanwhile (the application completed while this
  // ran), nothing is recorded and nobody is told.
  const moved = await db().$transaction(async (tx) => {
    const { count } = await tx.followUpTask.updateMany({
      where: { id: task.id, status: { in: ACTIVE }, escalationLevel: task.escalationLevel },
      data: {
        escalationLevel: level,
        nextCheckAt: next,
        // Waiting on the applicant stays so at level 1: the owner is only told.
        ...(def.party === "staff" || level >= 2 ? { status: "OVERDUE" } : {}),
        ...(level === 3 ? { priority: "URGENT" } : level === 2 && task.priority !== "URGENT" ? { priority: "HIGH" } : {}),
      },
    });
    if (count === 0) return false;
    await tx.escalation.createMany({
      data: [{ taskId: task.id, applicationId: task.applicationId, level, reason: task.reason, trigger: LEVEL_TRIGGER[level as 1 | 2 | 3], recipients: recipients.length }],
      skipDuplicates: true,
    });
    return true;
  });
  if (!moved) return;

  const where = `${task.application.service.name}, ${task.application.reference}`;
  const notices: Notice[] = recipients.map((adminId) => ({
    adminId,
    applicationId: task.applicationId,
    dedupeKey: `followup:${task.id}:L${level}:${adminId}`,
    type: level === 1 ? "staff.follow_up" : "staff.escalation",
    title: level === 1 ? `Follow-up due: ${def.label}` : `Escalated (level ${level}): ${def.label}`,
    body: `${where}: ${task.reason}`,
  }));
  const reached = await notifyStaff(notices);
  // Management hears when work reaches the top, and when nobody has taken an application on.
  if (level === 3 || (level === 2 && task.kind === "UNASSIGNED")) {
    await raiseAlertSafely(
      {
        type: task.kind === "UNASSIGNED" ? "UNASSIGNED" : "ESCALATED",
        applicationId: task.applicationId,
        reason: `${def.label}. ${task.reason}`,
        level,
        overdueSince: task.dueAt,
        dedupeKey: `followup:${task.id}:management`,
      },
      now,
    );
  }
  await recordAttempts(
    task.id,
    recipients.map((adminId) => ({
      channel: "IN_APP" as const,
      audience: level === 1 ? ("STAFF" as const) : ("MANAGEMENT" as const),
      outcome: reached.has(adminId) ? "queued" : "inactive",
      level,
      recipientAdminId: adminId,
      key: `followup:${task.id}:L${level}:${adminId}`,
    })),
  );
}

/** Takes one due follow-up one step. */
async function step(task: StepTask, ctx: RunContext): Promise<void> {
  const def = KIND[task.kind];
  const policy = ctx.settings.policy(task.kind, task.application.serviceId);
  const { now, settings } = ctx;

  if (def.party === "customer" && reachable(task) && task.attempts < policy.maxReminders) {
    if (isQuietTime(now, settings.calendar)) {
      await db().followUpTask.updateMany({ where: { id: task.id, status: { in: ACTIVE } }, data: { nextCheckAt: nextAllowedTime(now, settings.calendar) } });
      return;
    }
    const attempt = task.attempts + 1;
    // Closed since it was picked up (the applicant acted, or the application closed): no reminder.
    const current = await db().followUpTask.findUnique({ where: { id: task.id }, select: { status: true } });
    if (!current || !(ACTIVE as string[]).includes(current.status)) return;
    await remindCustomer(task, attempt, def);
    const more = attempt < policy.maxReminders;
    const wait = more ? (policy.repeatAfterMinutes ?? policy.firstAfterMinutes) : policy.escalateAfterMinutes;
    await db().followUpTask.updateMany({
      where: { id: task.id, status: { in: ACTIVE } },
      data: { attempts: attempt, lastReminderAt: now, nextCheckAt: wait === null ? null : addTime(def.clock, now, wait, settings.calendar) },
    });
    // The owner learns at the first reminder that the applicant has gone quiet.
    if (attempt === 1 && task.escalationLevel === 0 && task.assignedAdminId) {
      const owner = await activeStaff([task.assignedAdminId]);
      if (owner.length > 0) {
        await db().followUpTask.updateMany({ where: { id: task.id, status: { in: ACTIVE }, escalationLevel: 0 }, data: { escalationLevel: 1 } });
        await db().escalation.createMany({ data: [{ taskId: task.id, applicationId: task.applicationId, level: 1, reason: task.reason, trigger: "Applicant reminded", recipients: 1 }], skipDuplicates: true });
        const reached = await notifyStaff([
          {
            adminId: owner[0]!,
            applicationId: task.applicationId,
            dedupeKey: `followup:${task.id}:L1:${owner[0]}`,
            type: "staff.follow_up",
            title: `Applicant reminded: ${def.label}`,
            body: `${task.application.service.name}, ${task.application.reference}: ${task.reason}`,
          },
        ]);
        await recordAttempts(task.id, [
          { channel: "IN_APP", audience: "STAFF", outcome: reached.size > 0 ? "queued" : "inactive", level: 1, recipientAdminId: owner[0], key: `followup:${task.id}:L1:${owner[0]}` },
        ]);
      }
    }
    return;
  }
  await escalate(task, policy, def, ctx);
}

export type FollowUpSummary = { opened: number; closed: number; stepped: number; failed: number };

const OPEN_APPLICATION: Prisma.RegistrationApplicationWhereInput["status"] = { in: ["SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "APPROVED"] };

/** Applications whose state calls for a follow-up of a kind they do not have open. */
async function sweep(ctx: RunContext, limit: number, deadline?: number): Promise<Reassessed> {
  const horizon = new Date(ctx.now.getTime() - DRAFT_REMINDER_HORIZON_DAYS * 86_400_000);
  const recent = new Date(ctx.now.getTime() - SWEEP_SKIP_RECENT_DAYS * 86_400_000);
  const candidates: [FollowUpKind, Prisma.RegistrationApplicationWhereInput][] = [
    ["UNASSIGNED", { status: OPEN_APPLICATION, assignedAdminId: null }],
    ["REVIEW_PENDING", { status: { in: ["SUBMITTED", "RESUBMITTED"] }, assignedAdminId: { not: null } }],
    ["APPLICATION_IDLE", { status: { in: ["UNDER_REVIEW", "APPROVED"] }, waitingOn: "STAFF" }],
    ["AUTHORITY_CHECK", { status: OPEN_APPLICATION, waitingOn: "AUTHORITY" }],
    ["CUSTOMER_ACTION", { status: "ACTION_REQUIRED" }],
    ["UNANSWERED_MESSAGE", { status: OPEN_APPLICATION, conversation: { is: { status: "OPEN", awaiting: "STAFF" } } }],
    [
      "CUSTOMER_REPLY",
      { status: { in: ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED", "APPROVED"] }, applicantUserId: { not: null }, apiClientId: null, conversation: { is: { status: "OPEN", awaiting: "CUSTOMER" } } },
    ],
    [
      "DRAFT_INACTIVE",
      {
        status: "DRAFT",
        applicantUserId: { not: null },
        apiClientId: null,
        createdByAdminId: null,
        OR: [{ draftSavedAt: { gte: horizon } }, { draftSavedAt: null, createdAt: { gte: horizon } }],
      },
    ],
  ];
  const ids = new Set<string>();
  for (const [kind, where] of candidates) {
    if (!ctx.settings.enabledAnywhere(kind)) continue;
    const rows = await db().registrationApplication.findMany({
      // Not ones with an open follow-up of this kind, nor one opened in the last week: an
      // episode closed by hand is not reopened, and without this it would be looked at again
      // every run. Domain events reassess an application as soon as anything changes.
      where: { ...where, deletedAt: null, followUps: { none: { kind, OR: [{ status: { in: ACTIVE } }, { createdAt: { gte: recent } }] } } },
      select: { id: true },
      orderBy: { updatedAt: "desc" },
      take: limit,
    });
    for (const row of rows) ids.add(row.id);
  }
  const total: Reassessed = { opened: 0, closed: 0 };
  for (const id of ids) {
    if (deadline !== undefined && Date.now() > deadline) break;
    // One application that cannot be assessed never stops the others, or the rest of the run.
    try {
      const r = await reassessApplication(id, { now: ctx.now, settings: ctx.settings });
      total.opened += r.opened;
      total.closed += r.closed;
    } catch (error) {
      log.warn("follow_ups.sweep_failed", { applicationId: id, errorClass: error instanceof Error ? error.name : "unknown" });
    }
  }
  return total;
}

/**
 * One engine run: open what is missing, then take each due follow-up one step (claimed with
 * a conditional update, so overlapping runs never act twice). Errors put a follow-up back
 * 15 minutes; they never stop the run.
 */
export async function runFollowUps({ now = new Date(), limit = 50, deadline }: { now?: Date; limit?: number; deadline?: number } = {}): Promise<FollowUpSummary> {
  const ctx: RunContext = { now, settings: await loadFollowUpSettings(), managers: new Map() };
  const summary: FollowUpSummary = { opened: 0, closed: 0, stepped: 0, failed: 0 };
  const swept = await sweep(ctx, 200, deadline);
  summary.opened += swept.opened;
  summary.closed += swept.closed;

  await db().followUpTask.updateMany({ where: { lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } }, data: { lockedAt: null } });
  const due = await db().followUpTask.findMany({
    where: { nextCheckAt: { lte: now }, lockedAt: null, status: { in: ACTIVE } },
    orderBy: { nextCheckAt: "asc" },
    take: limit,
    select: { id: true, applicationId: true },
  });
  for (const { id, applicationId } of due) {
    if (deadline !== undefined && Date.now() > deadline) break;
    const claimed = await db().followUpTask.updateMany({ where: { id, lockedAt: null, nextCheckAt: { lte: now }, status: { in: ACTIVE } }, data: { lockedAt: now } });
    if (claimed.count === 0) continue;
    try {
      // The situation may have ended since the last look: never remind about something resolved.
      const r = await reassessApplication(applicationId, { now, settings: ctx.settings });
      summary.opened += r.opened;
      summary.closed += r.closed;
      const task = await db().followUpTask.findUnique({ where: { id }, select: taskSelect });
      if (task && (ACTIVE as string[]).includes(task.status) && task.nextCheckAt && task.nextCheckAt <= now) {
        await step(task, ctx);
        summary.stepped++;
      }
    } catch (error) {
      summary.failed++;
      log.warn("follow_ups.step_failed", { taskId: id, errorClass: error instanceof Error ? error.name : "unknown" });
      await db().followUpTask.updateMany({ where: { id, status: { in: ACTIVE } }, data: { nextCheckAt: new Date(now.getTime() + RETRY_AFTER_ERROR_MS) } });
    } finally {
      await db().followUpTask.updateMany({ where: { id }, data: { lockedAt: null } });
    }
  }
  return summary;
}

/**
 * After timings change: brings the open follow-ups of these kinds in line at once, so a
 * kind turned off closes now rather than at its next check. Bounded; the cron catches up.
 */
export async function reassessOpenKinds(kinds: readonly FollowUpKind[], serviceId: string | null): Promise<void> {
  if (kinds.length === 0) return;
  const settings = await loadFollowUpSettings();
  const rows = await db().followUpTask.findMany({
    where: { kind: { in: [...kinds] }, status: { in: ACTIVE }, ...(serviceId ? { application: { serviceId } } : {}) },
    select: { applicationId: true },
    distinct: ["applicationId"],
    take: 500,
  });
  for (const row of rows) await reassessApplication(row.applicationId, { settings });
}

/** For event handlers: brings one application's follow-ups up to date. */
export async function reassessForEvent(event: { id: string; applicationId: string | null }): Promise<void> {
  if (!event.applicationId) return;
  await reassessApplication(event.applicationId, { sourceEventId: event.id });
}
