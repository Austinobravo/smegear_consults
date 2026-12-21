/**
 * The notification catalogue: every automatic email and its default, and the optional
 * notifications people choose for themselves. Admins change rules on the notification
 * settings page; only their changes are stored (`NotificationRule`), so new rules ship
 * with their default and nothing needs seeding.
 *
 * Applicants always get in-app notices on their dashboard; those are not configurable.
 * WhatsApp rules apply only to applicants who connected WhatsApp to their account, and are
 * never locked: the email is the essential copy.
 * Staff always get in-app notices; the email copies are personal preferences.
 */

export type RuleAudience = "APPLICANT" | "TEAM_MAILBOX";
export type RuleChannel = "EMAIL" | "WHATSAPP";

export type RuleDefinition = {
  event: RuleEvent;
  audience: RuleAudience;
  channel: RuleChannel;
  label: string;
  description: string;
  defaultEnabled: boolean;
  /** Essential service emails: always sent, shown but not switchable. */
  locked?: true;
};

export const RULE_EVENTS = [
  "application.submitted",
  "application.created_by_staff",
  "application.resubmitted",
  "application.under_review",
  "application.action_required",
  "application.approved",
  "application.rejected",
  "application.completed",
  "application.cancelled",
  "conversation.staff_replied",
  "reminder.action_needed",
  "reminder.reply",
  "reminder.draft",
] as const;
export type RuleEvent = (typeof RULE_EVENTS)[number];

export const NOTIFICATION_RULES: readonly RuleDefinition[] = [
  {
    event: "application.submitted",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Application received",
    description: "The receipt with their reference, sent on submission.",
    defaultEnabled: true,
    locked: true,
  },
  {
    event: "application.created_by_staff",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "We applied on your behalf",
    description: "Tells the person that staff started an application for them, so they can object if they did not ask for it.",
    defaultEnabled: true,
    locked: true,
  },
  {
    event: "application.resubmitted",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Corrections received",
    description: "Confirms that the applicant's corrections arrived.",
    defaultEnabled: true,
  },
  {
    event: "application.under_review",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Review started",
    description: "Sent when the status moves to Under review.",
    defaultEnabled: true,
  },
  {
    event: "application.action_required",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Action needed",
    description: "What we need from the applicant. Without it they may never see the request.",
    defaultEnabled: true,
    locked: true,
  },
  {
    event: "application.approved",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Approved",
    description: "Sent when the application is approved.",
    defaultEnabled: true,
  },
  {
    event: "application.rejected",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Not approved",
    description: "The decision and the reason.",
    defaultEnabled: true,
    locked: true,
  },
  {
    event: "application.completed",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Registration completed",
    description: "With the registration number, when there is one.",
    defaultEnabled: true,
    locked: true,
  },
  {
    event: "application.cancelled",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Application cancelled",
    description: "Sent when an application is cancelled, by the applicant or by staff.",
    defaultEnabled: true,
  },
  {
    event: "conversation.staff_replied",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "New message from our team",
    description: "That a reply is waiting (never the text), once until they read it. Applicants can also turn this off for themselves.",
    defaultEnabled: true,
  },
  {
    event: "application.submitted",
    audience: "TEAM_MAILBOX",
    channel: "EMAIL",
    label: "New application",
    description: "Every new submission, to the team mailbox.",
    defaultEnabled: true,
  },
  {
    event: "application.resubmitted",
    audience: "TEAM_MAILBOX",
    channel: "EMAIL",
    label: "Corrections resubmitted",
    description: "Every resubmission after corrections, to the team mailbox.",
    defaultEnabled: true,
  },
  {
    event: "reminder.action_needed",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Reminder: action still needed",
    description: "When the applicant has not acted on an action-needed request (timing in follow-up settings). Applicants can turn reminders off.",
    defaultEnabled: true,
  },
  {
    event: "reminder.reply",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Reminder: we are waiting for your reply",
    description: "When our team asked something and the applicant has not answered.",
    defaultEnabled: true,
  },
  {
    event: "reminder.draft",
    audience: "APPLICANT",
    channel: "EMAIL",
    label: "Reminder: unfinished application",
    description: "When someone started on smegear.com and has not submitted.",
    defaultEnabled: true,
  },
  ...whatsappRules(),
];

/** WhatsApp copies of applicant updates. Each needs an approved template for its purpose. */
function whatsappRules(): RuleDefinition[] {
  const rules: [RuleEvent, string, string, boolean][] = [
    ["application.submitted", "Application received", "Their reference, on submission.", true],
    ["application.resubmitted", "Corrections received", "Confirms that the applicant's corrections arrived.", false],
    ["application.under_review", "Review started", "When the status moves to Under review.", true],
    ["application.action_required", "Action needed", "That we need something; the details stay in their account.", true],
    ["application.approved", "Approved", "When the application is approved.", true],
    ["application.rejected", "Not approved", "That a decision is in their account (never the reason).", true],
    ["application.completed", "Registration completed", "When the registration is complete.", true],
    ["application.cancelled", "Application cancelled", "When an application is cancelled.", false],
    ["conversation.staff_replied", "New message from our team", "That a reply is waiting (never the text), unless the reply itself went on WhatsApp.", true],
    ["reminder.action_needed", "Reminder: action still needed", "The follow-up reminder, as a WhatsApp template.", true],
    ["reminder.reply", "Reminder: we are waiting for your reply", "The follow-up reminder, as a WhatsApp template.", true],
    ["reminder.draft", "Reminder: unfinished application", "The follow-up reminder, as a WhatsApp template.", false],
  ];
  return rules.map(([event, label, description, defaultEnabled]) => ({ event, audience: "APPLICANT", channel: "WHATSAPP", label, description, defaultEnabled }));
}

export const ruleKey = (rule: { event: string; audience: string; channel: string }) => `${rule.event}|${rule.audience}|${rule.channel}`;

export const findRule = (event: string, audience: RuleAudience, channel: RuleChannel = "EMAIL") =>
  NOTIFICATION_RULES.find((r) => r.event === event && r.audience === audience && r.channel === channel);

// ─── Personal preferences ────────────────────────────────────────────────────

export type TopicDefinition = { topic: string; label: string; description: string; defaultEnabled: boolean };

/** Optional emails applicants can turn off. Status emails are service messages and always go out. */
export const CUSTOMER_TOPICS = [
  {
    topic: "message_replies",
    label: "Replies from our team",
    description: "An email when we reply to your message. The reply itself stays in your account.",
    defaultEnabled: true,
  },
  {
    topic: "reminders",
    label: "Reminders",
    description: "A reminder when your application is waiting for you, or when you have not finished one you started.",
    defaultEnabled: true,
  },
] as const satisfies readonly TopicDefinition[];

/**
 * Email copies of staff notices. In-app notices are always on. `new_submission` is how
 * managers choose to hear about every new application, instead of a fixed recipient list.
 */
export const STAFF_TOPICS = [
  { topic: "assigned", label: "An application is assigned to me", description: "Or moved away from me.", defaultEnabled: false },
  { topic: "customer_message", label: "An applicant writes on my application", description: "Once until you read the conversation.", defaultEnabled: false },
  {
    topic: "updates",
    label: "Corrections and status changes on my applications",
    description: "When the applicant resubmits, or someone else changes the status.",
    defaultEnabled: false,
  },
  { topic: "new_submission", label: "Every new application", description: "For managers who want to see everything that comes in.", defaultEnabled: false },
  { topic: "follow_ups", label: "My follow-ups are due", description: "When work on my applications is due or the applicant has gone quiet.", defaultEnabled: false },
  { topic: "escalations", label: "Overdue work escalated to me", description: "For admins and super admins: applications overdue at their level.", defaultEnabled: true },
] as const satisfies readonly TopicDefinition[];

export type CustomerTopic = (typeof CUSTOMER_TOPICS)[number]["topic"];
export type StaffTopic = (typeof STAFF_TOPICS)[number]["topic"];

/** The staff notice types each email topic covers. */
export const STAFF_TOPIC_FOR_NOTICE: Record<string, StaffTopic> = {
  "staff.assigned": "assigned",
  "staff.unassigned": "assigned",
  "staff.customer_message": "customer_message",
  "staff.resubmitted": "updates",
  "staff.status_changed": "updates",
  "staff.new_submission": "new_submission",
  "staff.follow_up": "follow_ups",
  "staff.escalation": "escalations",
};
