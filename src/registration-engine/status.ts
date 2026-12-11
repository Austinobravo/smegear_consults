/**
 * Application status vocabulary shared by UI and server. Phase 3 mirrors
 * these values in the Prisma `ApplicationStatus` enum (checked by a test);
 * The transition table below is the only path between statuses.
 */

export const APPLICATION_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "UNDER_REVIEW",
  "ACTION_REQUIRED",
  "RESUBMITTED",
  "APPROVED",
  "REJECTED",
  "COMPLETED",
  "CANCELLED",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type StatusTone = "neutral" | "info" | "progress" | "warning" | "success" | "danger";

export const STATUS_META: Record<
  ApplicationStatus,
  { label: string; tone: StatusTone; description: string }
> = {
  DRAFT: { label: "Draft", tone: "neutral", description: "Saved but not yet submitted." },
  SUBMITTED: { label: "Submitted", tone: "info", description: "Received and waiting for review." },
  UNDER_REVIEW: { label: "Under review", tone: "progress", description: "Our team is reviewing your application." },
  ACTION_REQUIRED: {
    label: "Action required",
    tone: "warning",
    description: "We need more information or documents from you.",
  },
  RESUBMITTED: { label: "Resubmitted", tone: "info", description: "Your corrections were received." },
  APPROVED: { label: "Approved", tone: "success", description: "Your application has been approved." },
  REJECTED: { label: "Rejected", tone: "danger", description: "Your application could not be approved." },
  COMPLETED: { label: "Completed", tone: "success", description: "Registration completed and delivered." },
  CANCELLED: { label: "Cancelled", tone: "neutral", description: "This application was cancelled." },
};

/**
 * Allowed moves between statuses. Every transition is also guarded by the
 * application's optimistic `version`, so two staff members cannot both act on
 * the same state.
 */
export const STATUS_TRANSITIONS: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["UNDER_REVIEW", "CANCELLED"],
  UNDER_REVIEW: ["ACTION_REQUIRED", "APPROVED", "REJECTED"],
  ACTION_REQUIRED: ["RESUBMITTED", "CANCELLED"],
  RESUBMITTED: ["UNDER_REVIEW", "REJECTED"],
  APPROVED: ["COMPLETED"],
  REJECTED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

/** No further transitions are possible. */
export function isTerminal(status: ApplicationStatus): boolean {
  return STATUS_TRANSITIONS[status].length === 0;
}
