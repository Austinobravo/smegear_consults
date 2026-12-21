import { z } from "@/lib/zod";

const STATUSES = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "APPROVED", "REJECTED", "COMPLETED", "CANCELLED"] as const;
const CHANNELS = ["PORTAL", "WHATSAPP", "EMAIL", "SYSTEM"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const RANGE_DAYS_MAX = 366;

export const operationsQuery = z
  .strictObject({
    from: z.iso.date().optional().meta({ description: "First day (Lagos), YYYY-MM-DD. Default: 30 days ago." }),
    to: z.iso.date().optional().meta({ description: "Last day (Lagos), YYYY-MM-DD, included. Default: today." }),
    serviceId: z.uuid().optional(),
    staffId: z.uuid().optional().meta({ description: "Applications assigned to this staff member." }),
    status: z.enum(STATUSES).optional(),
    channel: z.enum(CHANNELS).optional().meta({ description: "Message counts and first-response times on one channel." }),
    priority: z.enum(PRIORITIES).optional().meta({ description: "Conversations and follow-ups of this priority." }),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ["to"], message: "The last day must be on or after the first." })
  .refine((q) => !q.from || (Date.parse(q.to ?? new Date(Date.now() + 3_600_000).toISOString().slice(0, 10)) - Date.parse(q.from)) / 86_400_000 < RANGE_DAYS_MAX, {
    path: ["from"],
    message: `Choose at most ${RANGE_DAYS_MAX} days at a time.`,
  });

const num = z.number();
const maybe = z.number().nullable();

export const operationsView = z
  .strictObject({
    range: z.strictObject({ from: z.iso.datetime(), to: z.iso.datetime() }),
    communication: z.strictObject({
      conversations: num,
      open: num,
      awaitingReply: num,
      unassigned: num,
      avgFirstResponseMinutes: maybe.meta({ description: "Working minutes from an applicant's first message to our first reply." }),
      unansweredFirstMessages: num,
      avgResolutionHours: maybe,
      messagesByChannel: z.array(z.strictObject({ channel: z.enum(CHANNELS), fromApplicants: num, fromStaff: num })),
      whatsapp: z.strictObject({ sent: num, delivered: num, failed: num, deliveryRate: maybe.meta({ description: "Per cent delivered or read." }) }),
      failedNotifications: z.strictObject({ email: num, whatsapp: num }),
      applicantResponseRate: maybe.meta({ description: "Per cent of requests to applicants (action needed, questions) they answered." }),
    }),
    applications: z.strictObject({
      submitted: num,
      completed: num,
      awaitingApplicants: num,
      awaitingStaff: num,
      awaitingAgencies: num,
      overdue: num,
      unassigned: num,
      avgDaysToComplete: maybe,
      avgStaffHoursToComplete: maybe.meta({ description: "Working hours with our team only: applicant and agency waits excluded." }),
      byService: z.array(z.strictObject({ serviceId: z.uuid(), name: z.string(), count: num })),
    }),
    followUps: z.strictObject({
      open: num,
      overdue: num,
      completed: num,
      escalated: num,
      escalationsByLevel: z.array(z.strictObject({ level: num, count: num })),
      avgHoursToComplete: maybe,
    }),
    staff: z.array(
      z.strictObject({
        id: z.uuid(),
        name: z.string(),
        role: z.string(),
        openAssigned: num,
        completed: num,
        awaitingReply: num,
        overdueFollowUps: num,
        avgStaffHours: maybe,
        avgFirstResponseMinutes: maybe,
        reassignedAway: num,
      }),
    ),
  })
  .meta({ id: "OperationsReport" });

export const healthView = z
  .strictObject({
    email: z.strictObject({ pending: num, oldestPendingMinutes: maybe, retrying: num, deadLastDay: num }),
    whatsapp: z.strictObject({ configured: z.boolean(), queued: num, failedLastDay: num }),
    events: z.strictObject({ pending: num, failed: num }),
    webhooks: z.strictObject({ pending: num }),
    approvalsWaiting: num,
    jobs: z.array(
      z.strictObject({
        name: z.string(),
        label: z.string(),
        lastStartedAt: z.iso.datetime().nullable(),
        lastFinishedAt: z.iso.datetime().nullable(),
        ok: z.boolean().nullable(),
        error: z.string().nullable(),
        durationMs: maybe,
        stale: z.boolean().meta({ description: "Has not run when expected: check the scheduler." }),
      }),
    ),
  })
  .meta({ id: "OperationsHealth" });

/** The Lagos-day range a query asks for, as instants: [from 00:00, the day after `to` 00:00). */
export function rangeFrom(query: { from?: string; to?: string }, now = new Date()): { from: Date; to: Date } {
  const lagos = (day: string) => new Date(`${day}T00:00:00+01:00`);
  const today = new Date(now.getTime() + 60 * 60_000).toISOString().slice(0, 10);
  const toDay = query.to ?? today;
  const to = new Date(lagos(toDay).getTime() + 86_400_000);
  const from = query.from ? lagos(query.from) : new Date(to.getTime() - 30 * 86_400_000);
  // At most a year at a time.
  return { from: to.getTime() - from.getTime() > RANGE_DAYS_MAX * 86_400_000 ? new Date(to.getTime() - RANGE_DAYS_MAX * 86_400_000) : from, to };
}
