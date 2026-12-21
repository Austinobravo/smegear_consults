import type { FollowUpKind, FollowUpStatus } from "@/generated/prisma/client";

import type { Clock } from "./calendar";

/**
 * What each follow-up watches for, and its default timing. Defaults follow the brief's
 * starting table; admins change them on /admin/settings/follow-ups (for all services or one),
 * and only their changes are stored (`SlaPolicy`).
 *
 * Staff kinds count working time (business calendar); customer kinds count elapsed time,
 * and their reminders wait for the end of quiet hours.
 */

export type Policy = {
  enabled: boolean;
  /** From the start of the situation to the first reminder or alert. */
  firstAfterMinutes: number;
  /** Customer kinds: between reminders. */
  repeatAfterMinutes: number | null;
  /** Customer kinds: reminders before staff are alerted. */
  maxReminders: number;
  /** Between escalation levels (owner, then admins, then super admins); null: no escalation. */
  escalateAfterMinutes: number | null;
};

export type KindDefinition = {
  kind: FollowUpKind;
  label: string;
  description: string;
  /** Who acts: staff, or the customer (who is reminded). */
  party: "staff" | "customer";
  clock: Clock;
  /** Status while open and not overdue. */
  openStatus: FollowUpStatus;
  defaults: Policy;
  /** The notification rule for customer reminders (see notifications/rules.ts). */
  reminderRule?: string;
  /** Plain words: what happened when it closes by itself. */
  resolvedBy: string;
};

const HOUR = 60;
const DAY = 24 * HOUR;
/** A working day under the default calendar (08:00 to 17:00). */
const WORK_DAY = 9 * HOUR;

export const KINDS: readonly KindDefinition[] = [
  {
    kind: "UNASSIGNED",
    label: "Waiting to be assigned",
    description: "A submitted application nobody is responsible for. Goes straight to admins, then super admins.",
    party: "staff",
    clock: "business",
    openStatus: "PENDING",
    defaults: { enabled: true, firstAfterMinutes: 30, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: 4 * HOUR },
    resolvedBy: "Assigned",
  },
  {
    kind: "REVIEW_PENDING",
    label: "Review not started",
    description: "Submitted or resubmitted, assigned, and not yet under review.",
    party: "staff",
    clock: "business",
    openStatus: "PENDING",
    defaults: { enabled: true, firstAfterMinutes: WORK_DAY, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: WORK_DAY },
    resolvedBy: "Review started",
  },
  {
    kind: "UNANSWERED_MESSAGE",
    label: "Applicant's message unanswered",
    description: "The applicant wrote and nobody has replied.",
    party: "staff",
    clock: "business",
    openStatus: "PENDING",
    defaults: { enabled: true, firstAfterMinutes: 4 * HOUR, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: WORK_DAY },
    resolvedBy: "Replied",
  },
  {
    kind: "APPLICATION_IDLE",
    label: "No progress",
    description: "Under review or approved, waiting on our team, with no status change.",
    party: "staff",
    clock: "business",
    openStatus: "PENDING",
    defaults: { enabled: true, firstAfterMinutes: 5 * WORK_DAY, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: 2 * WORK_DAY },
    resolvedBy: "Moved on",
  },
  {
    kind: "CUSTOMER_ACTION",
    label: "Applicant has not acted",
    description: "Action needed (documents or corrections) and the applicant has not resubmitted. They are reminded, then staff are alerted.",
    party: "customer",
    clock: "calendar",
    openStatus: "WAITING_FOR_CUSTOMER",
    defaults: { enabled: true, firstAfterMinutes: 2 * DAY, repeatAfterMinutes: 3 * DAY, maxReminders: 2, escalateAfterMinutes: 2 * DAY },
    reminderRule: "reminder.action_needed",
    resolvedBy: "Applicant responded",
  },
  {
    kind: "CUSTOMER_REPLY",
    label: "Applicant has not replied",
    description: "Our team wrote and the applicant has not answered. They are reminded once.",
    party: "customer",
    clock: "calendar",
    openStatus: "WAITING_FOR_CUSTOMER",
    defaults: { enabled: true, firstAfterMinutes: 2 * DAY, repeatAfterMinutes: 3 * DAY, maxReminders: 1, escalateAfterMinutes: null },
    reminderRule: "reminder.reply",
    resolvedBy: "Applicant replied",
  },
  {
    kind: "DRAFT_INACTIVE",
    label: "Unfinished application",
    description: "An applicant started on smegear.com and has not submitted. Reminders only; drafts have no owner.",
    party: "customer",
    clock: "calendar",
    openStatus: "WAITING_FOR_CUSTOMER",
    defaults: { enabled: true, firstAfterMinutes: 2 * DAY, repeatAfterMinutes: 3 * DAY, maxReminders: 2, escalateAfterMinutes: null },
    reminderRule: "reminder.draft",
    resolvedBy: "Applicant continued",
  },
  {
    kind: "AUTHORITY_CHECK",
    label: "Check with the agency",
    description: "Filed with an agency: a reminder to check when the expected date passes (or after the default wait). Does not count against staff.",
    party: "staff",
    clock: "calendar",
    openStatus: "WAITING_FOR_EXTERNAL_PARTY",
    defaults: { enabled: true, firstAfterMinutes: 14 * DAY, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: 3 * DAY },
    resolvedBy: "Agency responded",
  },
  {
    kind: "MANUAL",
    label: "Follow-up",
    description: "Added by staff with their own due date.",
    party: "staff",
    clock: "business",
    openStatus: "PENDING",
    defaults: { enabled: true, firstAfterMinutes: WORK_DAY, repeatAfterMinutes: null, maxReminders: 0, escalateAfterMinutes: WORK_DAY },
    resolvedBy: "Done",
  },
];

export const KIND: Record<FollowUpKind, KindDefinition> = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<FollowUpKind, KindDefinition>;

/** Kinds whose timing admins can change (manual ones have their own due date). */
export const CONFIGURABLE_KINDS = KINDS.filter((k) => k.kind !== "MANUAL").map((k) => k.kind);

export const ACTIVE_STATUSES = ["PENDING", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_EXTERNAL_PARTY", "OVERDUE"] as const satisfies readonly FollowUpStatus[];
export const CLOSED_STATUSES = ["COMPLETED", "CANCELLED"] as const satisfies readonly FollowUpStatus[];

export const STATUS_LABELS: Record<FollowUpStatus, string> = {
  PENDING: "Open",
  IN_PROGRESS: "In progress",
  WAITING_FOR_CUSTOMER: "Waiting on applicant",
  WAITING_FOR_EXTERNAL_PARTY: "Waiting on agency",
  OVERDUE: "Overdue",
  COMPLETED: "Done",
  CANCELLED: "Cancelled",
};

export const LEVEL_LABELS = ["Not due", "Owner reminded", "Escalated to admins", "Escalated to super admins"] as const;

/** Limits for admin-entered timings. */
export const POLICY_LIMITS = { minMinutes: 5, maxMinutes: 90 * DAY, maxReminders: 5 } as const;

export const FOLLOW_UP_VIEWS = ["mine", "all", "overdue", "unassigned", "customer", "agency", "closed"] as const;
export type FollowUpView = (typeof FOLLOW_UP_VIEWS)[number];
/** Views of other people's work (followups.manage). */
export const MANAGER_VIEWS: ReadonlySet<FollowUpView> = new Set(["all", "overdue", "unassigned", "customer", "agency"]);

export const ESCALATION_STATES = ["open", "acknowledged", "resolved"] as const;
export type EscalationState = (typeof ESCALATION_STATES)[number];
