import type { ApplicationStatus, WaitingOn } from "@/generated/prisma/client";

/**
 * Whose move it is in each status. Staff can additionally mark an application as
 * waiting on an agency (AUTHORITY); any later status change recomputes it from here.
 */
export const WAITING_ON_BY_STATUS: Record<ApplicationStatus, WaitingOn> = {
  DRAFT: "NONE",
  SUBMITTED: "STAFF",
  UNDER_REVIEW: "STAFF",
  ACTION_REQUIRED: "CUSTOMER",
  RESUBMITTED: "STAFF",
  // Approved but not yet completed: staff still have to file and deliver.
  APPROVED: "STAFF",
  REJECTED: "NONE",
  COMPLETED: "NONE",
  CANCELLED: "NONE",
};

export const WAITING_ON_LABELS: Record<WaitingOn, string> = {
  NONE: "Nobody",
  STAFF: "Our team",
  CUSTOMER: "The applicant",
  AUTHORITY: "The agency",
};
