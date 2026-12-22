import "server-only";

import { type ApplicationStatus, type ConversationPriority, type MessageChannel, Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { listAssignableStaff } from "@/modules/assignments/assignment.service";
import { type Calendar, workingMinutesBetween } from "@/modules/follow-ups/calendar";
import { loadCalendar } from "@/modules/follow-ups/settings.service";

import { JOB_NAMES, type JobName } from "./jobs";

/**
 * The Communications & Operations figures. Times that measure our team are in working hours
 * (the business calendar) and count only the time an application was with our team: waits for
 * the applicant or an agency never count against staff. Message counts are shown but never
 * used to rank anyone.
 */

export type OperationsFilters = {
  from: Date;
  to: Date;
  serviceId?: string;
  staffId?: string;
  status?: ApplicationStatus;
  channel?: MessageChannel;
  priority?: ConversationPriority;
};

const OPEN_STATUSES: ApplicationStatus[] = ["SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "APPROVED"];
const ACTIVE_TASKS = ["PENDING", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_EXTERNAL_PARTY", "OVERDUE"] as const;
const SAMPLE_LIMIT = 2000;

const tenths = (value: number | null) => (value === null ? null : value / 10);
const average = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);

function appScope(f: OperationsFilters): Prisma.RegistrationApplicationWhereInput {
  return { deletedAt: null, ...(f.serviceId ? { serviceId: f.serviceId } : {}), ...(f.staffId ? { assignedAdminId: f.staffId } : {}), ...(f.status ? { status: f.status } : {}) };
}
const openScope = (f: OperationsFilters): Prisma.RegistrationApplicationWhereInput => ({ ...appScope(f), ...(f.status ? {} : { status: { in: OPEN_STATUSES } }) });

/** Minutes each application was with our team, in working time, from its waiting periods. */
async function staffWorkingMinutes(applicationIds: string[], calendar: Calendar, now: Date): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (applicationIds.length === 0) return result;
  const periods = await getDb().waitingPeriod.findMany({ where: { applicationId: { in: applicationIds }, party: "STAFF" }, select: { applicationId: true, startedAt: true, endedAt: true } });
  for (const p of periods) result.set(p.applicationId, (result.get(p.applicationId) ?? 0) + workingMinutesBetween(p.startedAt, p.endedAt ?? now, calendar));
  return result;
}

type FirstResponse = { conversationId: string; asked: Date; answered: Date | null; assignedAdminId: string | null };

/** For conversations whose first applicant message falls in the range: when our team first answered. */
async function firstResponses(f: OperationsFilters): Promise<FirstResponse[]> {
  const app = Prisma.sql`a."deletedAt" IS NULL
    ${f.serviceId ? Prisma.sql`AND a."serviceId" = ${f.serviceId}` : Prisma.empty}
    ${f.staffId ? Prisma.sql`AND a."assignedAdminId" = ${f.staffId}` : Prisma.empty}
    ${f.status ? Prisma.sql`AND a.status = ${f.status}::"ApplicationStatus"` : Prisma.empty}
    ${f.priority ? Prisma.sql`AND c.priority = ${f.priority}::"ConversationPriority"` : Prisma.empty}`;
  const channel = f.channel ? Prisma.sql`AND m.channel = ${f.channel}::"MessageChannel"` : Prisma.empty;
  return getDb().$queryRaw<FirstResponse[]>`
    WITH firsts AS (
      SELECT m."conversationId", MIN(m."createdAt") AS asked
      FROM conversation_messages m
      JOIN conversations c ON c.id = m."conversationId"
      JOIN registration_applications a ON a.id = c."applicationId"
      -- Only conversations an applicant wrote in during the range (a first message in the range
      -- means the latest is too), and only their messages before its end: the rest of history is not read.
      WHERE m."authorType" = 'CUSTOMER' AND m.visibility = 'CUSTOMER' ${channel} AND ${app}
        AND c."lastCustomerMessageAt" >= ${f.from} AND m."createdAt" < ${f.to}
      GROUP BY m."conversationId"
    )
    SELECT f."conversationId", f.asked,
      (SELECT MIN(r."createdAt") FROM conversation_messages r
        WHERE r."conversationId" = f."conversationId" AND r."authorType" = 'STAFF' AND r.visibility = 'CUSTOMER' AND r."createdAt" > f.asked) AS answered,
      c."assignedAdminId"
    FROM firsts f JOIN conversations c ON c.id = f."conversationId"
    WHERE f.asked >= ${f.from} AND f.asked < ${f.to}
    ORDER BY f.asked DESC
    LIMIT ${SAMPLE_LIMIT}`;
}

export type StaffRow = {
  id: string;
  name: string;
  role: string;
  openAssigned: number;
  completed: number;
  awaitingReply: number;
  overdueFollowUps: number;
  /** Working hours, per application completed in the range, with our team. */
  avgStaffHours: number | null;
  /** Working minutes from an applicant's first message to the first reply, on their applications. */
  avgFirstResponseMinutes: number | null;
  reassignedAway: number;
};

export type OperationsReport = {
  range: { from: Date; to: Date };
  communication: {
    conversations: number;
    open: number;
    awaitingReply: number;
    unassigned: number;
    avgFirstResponseMinutes: number | null;
    unansweredFirstMessages: number;
    avgResolutionHours: number | null;
    messagesByChannel: { channel: MessageChannel; fromApplicants: number; fromStaff: number }[];
    whatsapp: { sent: number; delivered: number; failed: number; deliveryRate: number | null };
    failedNotifications: { email: number; whatsapp: number };
    applicantResponseRate: number | null;
  };
  applications: {
    submitted: number;
    completed: number;
    awaitingApplicants: number;
    awaitingStaff: number;
    awaitingAgencies: number;
    overdue: number;
    unassigned: number;
    avgDaysToComplete: number | null;
    avgStaffHoursToComplete: number | null;
    byService: { serviceId: string; name: string; count: number }[];
  };
  followUps: { open: number; overdue: number; completed: number; escalated: number; escalationsByLevel: { level: number; count: number }[]; avgHoursToComplete: number | null };
  staff: StaffRow[];
};

export async function operationsReport(f: OperationsFilters, now = new Date()): Promise<OperationsReport> {
  const db = getDb();
  const calendar = await loadCalendar();
  const inRange = { gte: f.from, lt: f.to };
  const scope = appScope(f);
  const open = openScope(f);
  const conversationScope: Prisma.ConversationWhereInput = { application: scope, ...(f.priority ? { priority: f.priority } : {}) };
  const taskScope: Prisma.FollowUpTaskWhereInput = { application: scope };

  const [
    conversations,
    openConversations,
    awaitingReply,
    unassignedConversations,
    responses,
    resolved,
    messageGroups,
    waGroups,
    failedEmails,
    applicantWaits,
    submitted,
    completedApps,
    waiting,
    overdueApps,
    unassignedApps,
    byService,
    openTasks,
    overdueTasks,
    completedTasks,
    escalations,
  ] = await Promise.all([
    db.conversation.count({ where: { ...conversationScope, createdAt: inRange } }),
    db.conversation.count({ where: { ...conversationScope, status: "OPEN" } }),
    db.conversation.count({ where: { ...conversationScope, status: "OPEN", awaiting: "STAFF" } }),
    db.conversation.count({ where: { ...conversationScope, status: "OPEN", assignedAdminId: null } }),
    firstResponses(f),
    db.conversation.findMany({ where: { ...conversationScope, resolvedAt: inRange }, select: { createdAt: true, resolvedAt: true }, take: SAMPLE_LIMIT }),
    db.conversationMessage.groupBy({
      by: ["channel", "authorType"],
      where: { createdAt: inRange, visibility: "CUSTOMER", conversation: conversationScope, ...(f.channel ? { channel: f.channel } : {}) },
      _count: true,
    }),
    db.whatsAppMessage.groupBy({
      by: ["status"],
      where: { direction: "OUTBOUND", createdAt: inRange, application: scope, NOT: [{ purpose: { startsWith: "management." } }, { purpose: { startsWith: "system." } }] },
      _count: true,
    }),
    db.emailOutbox.count({ where: { status: { in: ["FAILED", "DEAD"] }, updatedAt: inRange, NOT: { dedupeKey: { startsWith: "mgmt" } } } }),
    db.followUpTask.groupBy({ by: ["status"], where: { ...taskScope, kind: { in: ["CUSTOMER_ACTION", "CUSTOMER_REPLY"] }, startedAt: inRange }, _count: true }),
    db.registrationApplication.count({ where: { ...scope, submittedAt: inRange } }),
    db.registrationApplication.findMany({ where: { ...scope, completedAt: inRange }, select: { id: true, submittedAt: true, completedAt: true, assignedAdminId: true }, take: SAMPLE_LIMIT }),
    db.registrationApplication.groupBy({ by: ["waitingOn"], where: open, _count: true }),
    db.followUpTask.findMany({ where: { status: "OVERDUE", application: open }, select: { applicationId: true }, distinct: ["applicationId"] }),
    db.registrationApplication.count({ where: { ...open, assignedAdminId: null } }),
    db.registrationApplication.groupBy({ by: ["serviceId"], where: { ...scope, submittedAt: inRange }, _count: true }),
    db.followUpTask.count({ where: { ...taskScope, status: { in: [...ACTIVE_TASKS] }, ...(f.priority ? { priority: f.priority } : {}) } }),
    db.followUpTask.count({ where: { ...taskScope, status: "OVERDUE", ...(f.priority ? { priority: f.priority } : {}) } }),
    db.followUpTask.findMany({ where: { ...taskScope, status: "COMPLETED", completedAt: inRange, ...(f.priority ? { priority: f.priority } : {}) }, select: { startedAt: true, completedAt: true }, take: SAMPLE_LIMIT }),
    db.escalation.groupBy({ by: ["level"], where: { createdAt: inRange, application: scope }, _count: true }),
  ]);

  const services = await db.registrationService.findMany({ where: { id: { in: byService.map((g) => g.serviceId) } }, select: { id: true, name: true } });
  const staffMinutes = await staffWorkingMinutes(
    completedApps.map((a) => a.id),
    calendar,
    now,
  );

  const answered = responses.filter((r) => r.answered);
  const waStatus = (statuses: string[]) => waGroups.filter((g) => g.status && statuses.includes(g.status)).reduce((n, g) => n + g._count, 0);
  const waSent = waStatus(["ACCEPTED", "SENT", "DELIVERED", "READ", "FAILED", "REJECTED"]);
  const waDelivered = waStatus(["DELIVERED", "READ"]);
  const waFailed = waStatus(["FAILED", "REJECTED"]);
  const responded = applicantWaits.find((g) => g.status === "COMPLETED")?._count ?? 0;
  const closedWaits = applicantWaits.filter((g) => g.status === "COMPLETED" || g.status === "CANCELLED").reduce((n, g) => n + g._count, 0);
  const channels = [...new Set(messageGroups.map((g) => g.channel))];
  const party = (p: string) => waiting.find((g) => g.waitingOn === p)?._count ?? 0;

  return {
    range: { from: f.from, to: f.to },
    communication: {
      conversations,
      open: openConversations,
      awaitingReply,
      unassigned: unassignedConversations,
      avgFirstResponseMinutes: average(answered.map((r) => workingMinutesBetween(r.asked, r.answered!, calendar))),
      unansweredFirstMessages: responses.length - answered.length,
      avgResolutionHours: average(resolved.map((c) => (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 3_600_000)),
      messagesByChannel: channels.map((channel) => ({
        channel,
        fromApplicants: messageGroups.find((g) => g.channel === channel && g.authorType === "CUSTOMER")?._count ?? 0,
        fromStaff: messageGroups.find((g) => g.channel === channel && g.authorType === "STAFF")?._count ?? 0,
      })),
      whatsapp: { sent: waSent, delivered: waDelivered, failed: waFailed, deliveryRate: waSent ? Math.round((waDelivered / waSent) * 100) : null },
      failedNotifications: { email: failedEmails, whatsapp: waFailed },
      applicantResponseRate: closedWaits ? Math.round((responded / closedWaits) * 100) : null,
    },
    applications: {
      submitted,
      completed: completedApps.length,
      awaitingApplicants: party("CUSTOMER"),
      awaitingStaff: party("STAFF"),
      awaitingAgencies: party("AUTHORITY"),
      overdue: overdueApps.length,
      unassigned: unassignedApps,
      avgDaysToComplete: tenths(average(completedApps.filter((a) => a.submittedAt).map((a) => ((a.completedAt!.getTime() - a.submittedAt!.getTime()) / 86_400_000) * 10))),
      avgStaffHoursToComplete: average(completedApps.map((a) => (staffMinutes.get(a.id) ?? 0) / 60)),
      byService: byService
        .map((g) => ({ serviceId: g.serviceId, name: services.find((s) => s.id === g.serviceId)?.name ?? "Service", count: g._count }))
        .sort((a, b) => b.count - a.count),
    },
    followUps: {
      open: openTasks,
      overdue: overdueTasks,
      completed: completedTasks.length,
      escalated: escalations.reduce((n, g) => n + g._count, 0),
      escalationsByLevel: escalations.map((g) => ({ level: g.level, count: g._count })).sort((a, b) => a.level - b.level),
      avgHoursToComplete: average(completedTasks.map((t) => (t.completedAt!.getTime() - t.startedAt.getTime()) / 3_600_000)),
    },
    staff: await staffRows(f, { completedApps, staffMinutes, responses, calendar }),
  };
}

async function staffRows(
  f: OperationsFilters,
  data: { completedApps: { id: string; assignedAdminId: string | null }[]; staffMinutes: Map<string, number>; responses: FirstResponse[]; calendar: Calendar },
): Promise<StaffRow[]> {
  const db = getDb();
  const staff = (await listAssignableStaff()).filter((s) => !f.staffId || s.id === f.staffId);
  if (staff.length === 0) return [];
  const ids = staff.map((s) => s.id);
  const scope = { ...appScope({ ...f, staffId: undefined }), assignedAdminId: { in: ids } };
  const [assigned, awaiting, overdue, moved] = await Promise.all([
    db.registrationApplication.groupBy({ by: ["assignedAdminId"], where: { ...scope, ...(f.status ? {} : { status: { in: OPEN_STATUSES } }) }, _count: true }),
    db.conversation.groupBy({ by: ["assignedAdminId"], where: { status: "OPEN", awaiting: "STAFF", assignedAdminId: { in: ids }, application: appScope({ ...f, staffId: undefined }) }, _count: true }),
    db.followUpTask.groupBy({ by: ["assignedAdminId"], where: { status: "OVERDUE", assignedAdminId: { in: ids }, application: appScope({ ...f, staffId: undefined }) }, _count: true }),
    db.applicationAssignment.groupBy({ by: ["previousAdminId"], where: { previousAdminId: { in: ids }, createdAt: { gte: f.from, lt: f.to } }, _count: true }),
  ]);
  const count = <K extends string>(groups: ({ _count: number } & Record<K, string | null>)[], key: K, id: string) => groups.find((g) => g[key] === id)?._count ?? 0;
  return staff
    .map((s) => {
      const done = data.completedApps.filter((a) => a.assignedAdminId === s.id);
      const answeredForThem = data.responses.filter((r) => r.assignedAdminId === s.id && r.answered);
      return {
        id: s.id,
        name: s.fullName,
        role: s.roleName,
        openAssigned: count(assigned, "assignedAdminId", s.id),
        completed: done.length,
        awaitingReply: count(awaiting, "assignedAdminId", s.id),
        overdueFollowUps: count(overdue, "assignedAdminId", s.id),
        avgStaffHours: average(done.map((a) => (data.staffMinutes.get(a.id) ?? 0) / 60)),
        avgFirstResponseMinutes: average(answeredForThem.map((r) => workingMinutesBetween(r.asked, r.answered!, data.calendar))),
        reassignedAway: count(moved, "previousAdminId", s.id),
      };
    })
    .sort((a, b) => b.openAssigned - a.openAssigned || a.name.localeCompare(b.name));
}

// ─── Operational health ──────────────────────────────────────────────────────

export type HealthReport = {
  email: { pending: number; oldestPendingMinutes: number | null; retrying: number; deadLastDay: number };
  whatsapp: { configured: boolean; queued: number; failedLastDay: number };
  events: { pending: number; failed: number };
  webhooks: { pending: number };
  approvalsWaiting: number;
  jobs: { name: JobName; label: string; lastStartedAt: Date | null; lastFinishedAt: Date | null; ok: boolean | null; error: string | null; durationMs: number | null; stale: boolean }[];
};

const STALE_AFTER_MINUTES: Record<JobName, number> = { "process-outbox": 30, "purge-expired": 26 * 60, "cleanup-uploads": 26 * 60 };
/** Longer than any job's maxDuration: a run still unfinished after this was stopped. */
const JOB_MAX_RUN_MS = 10 * 60_000;

export async function healthReport(now = new Date()): Promise<HealthReport> {
  const db = getDb();
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const [pending, oldest, retrying, dead, waQueued, waFailed, eventsPending, eventsFailed, webhooks, approvals, jobs] = await Promise.all([
    db.emailOutbox.count({ where: { status: { in: ["PENDING", "SENDING"] } } }),
    db.emailOutbox.findFirst({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    db.emailOutbox.count({ where: { status: "FAILED" } }),
    db.emailOutbox.count({ where: { status: "DEAD", updatedAt: { gte: dayAgo } } }),
    db.whatsAppMessage.count({ where: { direction: "OUTBOUND", status: { in: ["QUEUED", "PROCESSING"] } } }),
    db.whatsAppMessage.count({ where: { direction: "OUTBOUND", status: "FAILED", updatedAt: { gte: dayAgo } } }),
    db.domainEvent.count({ where: { status: { in: ["PENDING", "PROCESSING"] } } }),
    db.domainEvent.count({ where: { status: { in: ["FAILED", "DEAD"] } } }),
    db.whatsAppWebhookEvent.count({ where: { status: { in: ["PENDING", "PROCESSING"] } } }),
    db.managementAlert.count({ where: { status: "PENDING_APPROVAL" } }),
    db.jobRun.findMany(),
  ]);
  return {
    email: { pending, oldestPendingMinutes: oldest ? Math.round((now.getTime() - oldest.createdAt.getTime()) / 60_000) : null, retrying, deadLastDay: dead },
    whatsapp: { configured: checkWhatsAppConfig(getEnv()).ready, queued: waQueued, failedLastDay: waFailed },
    events: { pending: eventsPending, failed: eventsFailed },
    webhooks: { pending: webhooks },
    approvalsWaiting: approvals,
    jobs: (Object.keys(JOB_NAMES) as JobName[]).map((name) => {
      const run = jobs.find((j) => j.name === name);
      // Started, never finished, and older than any run may last: the platform stopped it.
      const killed = Boolean(run && (!run.lastFinishedAt || run.lastFinishedAt < run.lastStartedAt) && now.getTime() - run.lastStartedAt.getTime() > JOB_MAX_RUN_MS);
      return {
        name,
        label: JOB_NAMES[name],
        lastStartedAt: run?.lastStartedAt ?? null,
        lastFinishedAt: run?.lastFinishedAt ?? null,
        ok: run ? run.lastOk && !killed : null,
        error: killed ? "did_not_finish" : (run?.lastError ?? null),
        durationMs: run?.durationMs ?? null,
        stale: !run || now.getTime() - run.lastStartedAt.getTime() > STALE_AFTER_MINUTES[name] * 60_000,
      };
    }),
  };
}
