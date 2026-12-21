import { paginationQuery } from "@/lib/api/pagination";
import { z } from "@/lib/zod";

import { ESCALATION_STATES, FOLLOW_UP_VIEWS, KINDS, POLICY_LIMITS } from "./kinds";

const KIND_KEYS = KINDS.map((k) => k.kind) as [string, ...string[]];
const CONFIGURABLE = KINDS.filter((k) => k.kind !== "MANUAL").map((k) => k.kind) as [string, ...string[]];
const STATUSES = ["PENDING", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_EXTERNAL_PARTY", "OVERDUE", "COMPLETED", "CANCELLED"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const person = z.strictObject({ id: z.uuid(), fullName: z.string() });

export const idParams = z.strictObject({ id: z.uuid() });

// ─── Follow-ups ──────────────────────────────────────────────────────────────

export const followUpsQuery = z.strictObject({
  ...paginationQuery,
  view: z.enum(FOLLOW_UP_VIEWS).optional().meta({ description: "mine (default), all, overdue, unassigned, customer, agency or closed. All but mine and closed need followups.manage." }),
  applicationId: z.uuid().optional().meta({ description: "One application's follow-ups (open ones, or closed with view=closed)." }),
});

export const followUpView = z
  .strictObject({
    id: z.uuid(),
    applicationId: z.uuid(),
    reference: z.string(),
    serviceName: z.string(),
    applicationStatus: z.string(),
    applicantName: z.string().nullable(),
    kind: z.enum(KIND_KEYS),
    kindLabel: z.string(),
    status: z.enum(STATUSES),
    priority: z.enum(PRIORITIES),
    reason: z.string(),
    owner: person.nullable().meta({ description: "Level 1: the application's assignee (or, for manual follow-ups, whoever it was given to)." }),
    createdBy: person.nullable(),
    startedAt: z.iso.datetime(),
    dueAt: z.iso.datetime(),
    nextCheckAt: z.iso.datetime().nullable().meta({ description: "The next reminder or escalation; null when there is nothing more to send." }),
    escalationLevel: z.number().int().min(0).max(3).meta({ description: "0 not due, 1 owner reminded, 2 admins alerted, 3 super admins alerted." }),
    reminders: z.number().int().meta({ description: "Reminders sent to the applicant." }),
    lastReminderAt: z.iso.datetime().nullable(),
    acknowledgedAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    completedBy: z.string().nullable(),
    resolution: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "FollowUp" });

const futureDate = z.coerce.date().refine((d) => d.getTime() > Date.now() + 60_000, "Choose a time in the future.").refine((d) => d.getTime() < Date.now() + 366 * 86_400_000, "Choose a date within a year.");

export const createFollowUpBody = z
  .strictObject({
    applicationId: z.uuid(),
    reason: z.string().trim().min(3).max(500).meta({ description: "What needs doing. Staff only; keep identity numbers out." }),
    dueAt: futureDate,
    priority: z.enum(PRIORITIES).optional(),
    assigneeId: z.uuid().optional().meta({ description: "Defaults to you. Someone else needs followups.manage or registrations.assign." }),
  })
  .meta({ id: "CreateFollowUp" });

export const updateFollowUpBody = z
  .strictObject({
    priority: z.enum(PRIORITIES).optional(),
    dueAt: futureDate.optional().meta({ description: "Manual follow-ups only; restarts the escalation ladder." }),
    reason: z.string().trim().min(3).max(500).optional().meta({ description: "Manual follow-ups only." }),
  })
  .refine((b) => Object.keys(b).length > 0, "Change at least one field.")
  .meta({ id: "UpdateFollowUp" });

export const completeFollowUpBody = z.strictObject({ note: z.string().trim().max(500).optional() }).meta({ id: "CompleteFollowUp" });
export const reassignFollowUpBody = z.strictObject({ adminId: z.uuid() }).meta({ id: "ReassignFollowUp" });

// ─── Escalations ─────────────────────────────────────────────────────────────

export const escalationsQuery = z.strictObject({ ...paginationQuery, state: z.enum(ESCALATION_STATES).optional().meta({ description: "open (default), acknowledged or resolved." }) });

export const escalationView = z
  .strictObject({
    id: z.uuid(),
    followUpId: z.uuid(),
    applicationId: z.uuid(),
    reference: z.string(),
    serviceName: z.string(),
    kind: z.enum(KIND_KEYS),
    kindLabel: z.string(),
    owner: person.nullable(),
    level: z.number().int().min(1).max(3),
    reason: z.string(),
    trigger: z.string(),
    recipients: z.number().int(),
    createdAt: z.iso.datetime(),
    acknowledgedAt: z.iso.datetime().nullable(),
    acknowledgedBy: z.string().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    resolution: z.string().nullable(),
  })
  .meta({ id: "Escalation" });

// ─── Settings ────────────────────────────────────────────────────────────────

const minutes = z.number().int().min(POLICY_LIMITS.minMinutes).max(POLICY_LIMITS.maxMinutes);

export const policyView = z
  .strictObject({
    kind: z.enum(CONFIGURABLE),
    enabled: z.boolean(),
    firstAfterMinutes: z.number().int(),
    repeatAfterMinutes: z.number().int().nullable(),
    maxReminders: z.number().int(),
    escalateAfterMinutes: z.number().int().nullable(),
    source: z.enum(["default", "all_services", "service"]),
    changedAt: z.iso.datetime().nullable(),
    changedBy: z.string().nullable(),
  })
  .meta({ id: "FollowUpPolicy" });

export const policiesQuery = z.strictObject({ serviceId: z.uuid().optional().meta({ description: "Timings as they apply to one service; omit for all services." }) });

export const policyChange = z.strictObject({
  kind: z.enum(CONFIGURABLE),
  reset: z.boolean().optional().meta({ description: "Remove this level's own value (back to the all-services value or the default)." }),
  enabled: z.boolean().optional(),
  firstAfterMinutes: minutes.optional(),
  repeatAfterMinutes: minutes.nullable().optional(),
  maxReminders: z.number().int().min(0).max(POLICY_LIMITS.maxReminders).optional(),
  escalateAfterMinutes: minutes.nullable().optional(),
});

export const updatePoliciesBody = z
  .strictObject({ serviceId: z.uuid().nullable().default(null), changes: z.array(policyChange).min(1).max(20) })
  .meta({ id: "UpdateFollowUpPolicies" });

const minuteOfDay = z.number().int().min(0).max(1440);
export const calendarBody = z
  .strictObject({
    workDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).meta({ description: "ISO weekdays: 1 Monday … 7 Sunday." }),
    openMinute: minuteOfDay.max(1439),
    closeMinute: minuteOfDay.min(1),
    quietStartMinute: minuteOfDay.max(1439),
    quietEndMinute: minuteOfDay.max(1439),
  })
  .refine((c) => c.openMinute < c.closeMinute, { path: ["closeMinute"], message: "Closing time must be after opening time." })
  .meta({ id: "BusinessCalendar", description: "Minutes after midnight, Lagos time (UTC+1)." });

export const holidayView = z.strictObject({ id: z.uuid(), date: z.string(), name: z.string(), recurring: z.boolean() }).meta({ id: "BusinessHoliday" });
export const calendarView = z
  .strictObject({ settings: calendarBody, holidays: z.array(holidayView), computed: z.array(z.string()).meta({ description: "Always observed: Good Friday and Easter Monday." }) })
  .meta({ id: "BusinessCalendarView" });

export const addHolidayBody = z
  .strictObject({
    date: z.iso.date().meta({ description: "YYYY-MM-DD. For a recurring holiday only the month and day count." }),
    name: z.string().trim().min(2).max(80),
    recurring: z.boolean().default(false),
  })
  .meta({ id: "AddBusinessHoliday" });

// ─── Agency ──────────────────────────────────────────────────────────────────

export const authorityBody = z
  .strictObject({
    authority: z.string().trim().min(2).max(80).meta({ description: "Which agency, e.g. CAC, FIRS, NIPC." }),
    expectedAt: z.coerce.date().nullable().optional().meta({ description: "When you expect to hear back; a reminder fires then (otherwise after the default wait)." }),
  })
  .meta({ id: "WaitingOnAuthority" });

export const clocksView = z
  .strictObject({
    current: z.enum(["NONE", "STAFF", "CUSTOMER", "AUTHORITY"]),
    since: z.iso.datetime().nullable(),
    STAFF: z.number().int().meta({ description: "Minutes with our team." }),
    CUSTOMER: z.number().int().meta({ description: "Minutes waiting on the applicant." }),
    AUTHORITY: z.number().int().meta({ description: "Minutes waiting on an agency." }),
  })
  .meta({ id: "ApplicationClocks" });
