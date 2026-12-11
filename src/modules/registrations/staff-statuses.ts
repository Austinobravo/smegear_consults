/** Statuses staff move applications to; submission and resubmission belong to the applicant. */
export const STAFF_TARGET_STATUSES = ["UNDER_REVIEW", "ACTION_REQUIRED", "APPROVED", "REJECTED", "COMPLETED", "CANCELLED"] as const;
export type StaffTargetStatus = (typeof STAFF_TARGET_STATUSES)[number];
