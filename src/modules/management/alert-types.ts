import type { ManagementAlertStatus, ManagementAlertType, SummaryFrequency } from "@/generated/prisma/enums";

/**
 * What management can be told about, in plain words, and the defaults a new recipient starts
 * with. Kept small on purpose: management hears about what needs them, not every event.
 * Pure: shared by the server, the contracts and the settings page.
 */

export type AlertTypeDefinition = { type: ManagementAlertType; label: string; description: string; defaultOn: boolean };

export const ALERT_TYPES: readonly AlertTypeDefinition[] = [
  { type: "ESCALATED", label: "Overdue work", description: "A follow-up has passed every level, up to super admins.", defaultOn: true },
  { type: "UNASSIGNED", label: "Nobody responsible", description: "An application has waited in the unassigned queue past its time.", defaultOn: true },
  { type: "STAFF_ESCALATION", label: "Raised by staff", description: "A staff member asked for management's attention (sent once an approver agrees).", defaultOn: true },
  { type: "DELIVERY_FAILURES", label: "Messages failing", description: "Emails or WhatsApp messages to applicants kept failing today.", defaultOn: true },
  { type: "NEW_APPLICATION", label: "Every new application", description: "Each submission as it arrives. Busy days mean many messages.", defaultOn: false },
  { type: "COMPLETED", label: "Completed registrations", description: "Each application marked completed.", defaultOn: false },
];

export const ALERT_TYPE_KEYS = ALERT_TYPES.map((t) => t.type) as [ManagementAlertType, ...ManagementAlertType[]];
export const ALERT_LABELS = Object.fromEntries(ALERT_TYPES.map((t) => [t.type, t.label])) as Record<ManagementAlertType, string>;
export const DEFAULT_ALERTS: ManagementAlertType[] = ALERT_TYPES.filter((t) => t.defaultOn).map((t) => t.type);

export const ALERT_STATUSES = ["PENDING_APPROVAL", "REJECTED", "SENT", "NO_RECIPIENTS"] as const satisfies readonly ManagementAlertStatus[];
export const ALERT_STATUS_LABELS: Record<ManagementAlertStatus, string> = {
  PENDING_APPROVAL: "Waiting for approval",
  REJECTED: "Not sent (rejected)",
  SENT: "Sent",
  NO_RECIPIENTS: "Nobody to send to",
};

export const SUMMARY_FREQUENCIES = ["NONE", "DAILY", "WEEKLY"] as const satisfies readonly SummaryFrequency[];
export const SUMMARY_LABELS: Record<SummaryFrequency, string> = { NONE: "No summary", DAILY: "Every day", WEEKLY: "Mondays" };

/** Staff-written escalations: what management reads, so no identity numbers. */
export const REASON_MAX = 500;
/**
 * Long digit runs look like NIN, BVN, account or phone numbers: refused in text sent to management.
 * Ten or more digits, alone or split by spaces, dots, dashes or slashes; the same rule that removes them from emails. Dates pass.
 */
export const looksSensitive = (text: string) => /\+?\d(?:[\s./-]?\d){9,}/.test(text);

/** Alerts a day about failed deliveries need at least this many failures first. */
export const DELIVERY_FAILURE_THRESHOLD = 3;
