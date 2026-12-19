/** The staff inbox's tabs. */
export const INBOX_VIEWS = ["open", "needs_reply", "mine", "unassigned", "unread", "awaiting_customer", "resolved"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const INBOX_VIEW_LABELS: Record<InboxView, string> = {
  open: "Open",
  needs_reply: "Needs reply",
  mine: "Mine",
  unassigned: "Unassigned",
  unread: "Unread",
  awaiting_customer: "Waiting on applicant",
  resolved: "Resolved",
};
