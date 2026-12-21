import type { ApplicationStatus, ConversationAwaiting, ConversationStatus, FollowUpKind, WaitingOn } from "@/generated/prisma/client";

/**
 * Which automatic follow-ups an application calls for right now, worked out only from what
 * the database already records (no timers). Each has a start time, which is also its
 * episode: when the situation starts again (the applicant saves the draft, staff write
 * again), the old follow-up closes and a new one starts.
 */

export type ApplicationSnapshot = {
  id: string;
  status: ApplicationStatus;
  serviceId: string;
  assignedAdminId: string | null;
  applicantUserId: string | null;
  apiClientId: string | null;
  createdByAdminId: string | null;
  deleted: boolean;
  createdAt: Date;
  draftSavedAt: Date | null;
  waitingOn: WaitingOn;
  waitingOnSince: Date | null;
  authorityExpectedAt: Date | null;
  /** When the current status began. */
  statusSince: Date;
  conversation: {
    status: ConversationStatus;
    awaiting: ConversationAwaiting;
    lastStaffMessageAt: Date | null;
    /** The first applicant message since staff last wrote. */
    firstUnansweredAt: Date | null;
  } | null;
};

export type Wanted = {
  kind: FollowUpKind;
  startedAt: Date;
  reason: string;
  /** A due date fixed by the situation (an agency's expected date) instead of the policy. */
  dueAt?: Date;
};

const OPEN_STATUSES: ReadonlySet<ApplicationStatus> = new Set(["SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "APPROVED"]);

/** Drafts left longer than this are not reminded (for example, at go-live). */
export const DRAFT_REMINDER_HORIZON_DAYS = 30;

export const isClosedApplication = (app: Pick<ApplicationSnapshot, "status" | "deleted">) => app.deleted || ["REJECTED", "COMPLETED", "CANCELLED"].includes(app.status);

/** A customer we can remind: their own smegear.com account, not a partner's or staff's application. */
export const isSelfServeCustomer = (app: Pick<ApplicationSnapshot, "applicantUserId" | "apiClientId">) => Boolean(app.applicantUserId) && !app.apiClientId;

export function wantedFollowUps(app: ApplicationSnapshot, now: Date): Wanted[] {
  if (app.deleted) return [];
  const wanted: Wanted[] = [];

  if (app.status === "DRAFT") {
    const lastActivity = app.draftSavedAt ?? app.createdAt;
    const recent = now.getTime() - lastActivity.getTime() < DRAFT_REMINDER_HORIZON_DAYS * 86_400_000;
    if (isSelfServeCustomer(app) && !app.createdByAdminId && recent) {
      wanted.push({ kind: "DRAFT_INACTIVE", startedAt: lastActivity, reason: "Started on smegear.com and not submitted yet." });
    }
    return wanted;
  }
  if (!OPEN_STATUSES.has(app.status)) return wanted;

  if (!app.assignedAdminId) {
    wanted.push({ kind: "UNASSIGNED", startedAt: app.statusSince, reason: "Nobody is responsible for this application." });
  }
  if (app.status === "SUBMITTED" || app.status === "RESUBMITTED") {
    if (app.assignedAdminId) {
      wanted.push({
        kind: "REVIEW_PENDING",
        startedAt: app.statusSince,
        reason: app.status === "RESUBMITTED" ? "Corrections arrived and are waiting for review." : "Submitted and waiting for review.",
      });
    }
  }
  if ((app.status === "UNDER_REVIEW" || app.status === "APPROVED") && app.waitingOn === "STAFF") {
    // Back from an agency (or the customer) counts as a fresh start for our team.
    const since = app.waitingOnSince && app.waitingOnSince > app.statusSince ? app.waitingOnSince : app.statusSince;
    wanted.push({
      kind: "APPLICATION_IDLE",
      startedAt: since,
      reason: app.status === "APPROVED" ? "Approved and not completed yet." : "Under review with no change of status.",
    });
  }
  if (app.waitingOn === "AUTHORITY" && app.waitingOnSince) {
    const expected = app.authorityExpectedAt && app.authorityExpectedAt > app.waitingOnSince ? app.authorityExpectedAt : undefined;
    wanted.push({
      kind: "AUTHORITY_CHECK",
      startedAt: app.waitingOnSince,
      reason: expected ? "The agency's expected date has passed: check with them." : "Filed with the agency: check on progress.",
      ...(expected ? { dueAt: expected } : {}),
    });
  }
  if (app.status === "ACTION_REQUIRED") {
    wanted.push({ kind: "CUSTOMER_ACTION", startedAt: app.statusSince, reason: "Waiting for documents or corrections from the applicant." });
  }

  const conversation = app.conversation;
  if (conversation?.status === "OPEN") {
    if (conversation.awaiting === "STAFF" && conversation.firstUnansweredAt) {
      wanted.push({ kind: "UNANSWERED_MESSAGE", startedAt: conversation.firstUnansweredAt, reason: "The applicant wrote and is waiting for a reply." });
    }
    // Action needed has its own reminders: one nudge at a time.
    if (conversation.awaiting === "CUSTOMER" && conversation.lastStaffMessageAt && app.status !== "ACTION_REQUIRED" && isSelfServeCustomer(app)) {
      wanted.push({ kind: "CUSTOMER_REPLY", startedAt: conversation.lastStaffMessageAt, reason: "Our team asked the applicant something and is waiting for an answer." });
    }
  }
  return wanted;
}
