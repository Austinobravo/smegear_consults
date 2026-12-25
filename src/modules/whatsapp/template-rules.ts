/**
 * Template bodies are written with named variables, e.g. "Hello {{customerName}}". Meta wants
 * numbered ones ({{1}}, {{2}}…) and example values, so a body is converted on submission and
 * values are sent in the same order. Only these variables exist: nothing sensitive (identity
 * numbers, bank details, codes) can ever be put in a WhatsApp template. Applicant templates
 * use applicant variables only; management templates add the management ones.
 */

const APPLICANT_VARIABLES = {
  customerName: { label: "Applicant's name", example: "Amina Bello" },
  serviceName: { label: "Service", example: "Business name registration" },
  applicationReference: { label: "Reference", example: "SMG-2026-000123" },
} as const;

const MANAGEMENT_VARIABLES = {
  applicationStatus: { label: "Status", example: "Under review" },
  staffName: { label: "Assigned officer", example: "Tunde Bakare" },
  overdueDuration: { label: "Time overdue", example: "2 days" },
  escalationReason: { label: "Reason", example: "Review not started" },
  summaryPeriod: { label: "Summary period", example: "Monday 21 December" },
  newApplications: { label: "New applications", example: "12" },
  completedApplications: { label: "Completed applications", example: "5" },
  overdueApplications: { label: "Overdue applications", example: "3" },
  awaitingCustomers: { label: "Waiting on applicants", example: "7" },
  awaitingStaff: { label: "Waiting on our team", example: "9" },
  awaitingAuthorities: { label: "Waiting on agencies", example: "4" },
  unreadMessages: { label: "Unanswered messages", example: "2" },
  unassignedApplications: { label: "Unassigned applications", example: "1" },
  openEscalations: { label: "Open escalations", example: "2" },
} as const;

export const TEMPLATE_VARIABLES = { ...APPLICANT_VARIABLES, ...MANAGEMENT_VARIABLES } as const;
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type TemplateValues = Partial<Record<TemplateVariable, string>>;

/** What each template is for: the notification rules on the WhatsApp channel. */
export const TEMPLATE_PURPOSES = {
  "application.submitted": "Application received",
  "application.resubmitted": "Corrections received",
  "application.under_review": "Review started",
  "application.action_required": "Action needed",
  "application.approved": "Approved",
  "application.rejected": "Not approved",
  "application.completed": "Registration completed",
  "application.cancelled": "Application cancelled",
  "conversation.staff_replied": "New message from our team",
  "application.reminder": "Reminder: we need your attention",
  "management.alert": "Management alert",
  "management.summary": "Management summary",
} as const;
export type TemplatePurpose = keyof typeof TEMPLATE_PURPOSES;
export const isTemplatePurpose = (value: string): value is TemplatePurpose => value in TEMPLATE_PURPOSES;
export const isManagementPurpose = (purpose: string) => purpose.startsWith("management.");

const ALERT_ONLY = { applicationStatus: true, staffName: true, overdueDuration: true, escalationReason: true } as const;

/** The variables a purpose's templates may use. */
export function variablesFor(purpose: string | null | undefined): TemplateVariable[] {
  if (purpose === "management.summary") return ["summaryPeriod", ...(Object.keys(MANAGEMENT_VARIABLES) as TemplateVariable[]).filter((v) => v !== "summaryPeriod" && !(v in ALERT_ONLY))];
  if (purpose && isManagementPurpose(purpose)) return ["applicationReference", "serviceName", ...(Object.keys(ALERT_ONLY) as TemplateVariable[])];
  return Object.keys(APPLICANT_VARIABLES) as TemplateVariable[];
}

export const TEMPLATE_BODY_MAX = 1024;
export const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;

const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

export type ParsedTemplate = { ok: true; variables: TemplateVariable[]; numbered: string; examples: string[] } | { ok: false; errors: string[] };

export function parseTemplateBody(body: string, purpose?: string | null): ParsedTemplate {
  const text = body.replace(/\r\n?/g, "\n").trim();
  const errors: string[] = [];
  if (!text) errors.push("Write the message.");
  if (text.length > TEMPLATE_BODY_MAX) errors.push(`Keep it under ${TEMPLATE_BODY_MAX} characters.`);
  const allowed = variablesFor(purpose);
  const variables: TemplateVariable[] = [];
  for (const match of text.matchAll(VARIABLE)) {
    const name = match[1]!;
    if (!allowed.includes(name as TemplateVariable)) {
      errors.push(`{{${name}}} is not a variable here. Use ${allowed.map((v) => `{{${v}}}`).join(", ")}.`);
      continue;
    }
    if (!variables.includes(name as TemplateVariable)) variables.push(name as TemplateVariable);
  }
  // Meta rejects a body that starts or ends with a variable, punctuation around it included
  // ("Reference: {{applicationReference}}." is refused as error 100).
  if (/^[\s\p{P}]*\{\{/u.test(text) || /\}\}[\s\p{P}]*$/u.test(text)) errors.push("Start and end with words, not a variable.");
  if (/\{\{[^}]*$|^[^{]*\}\}/.test(text.replace(VARIABLE, ""))) errors.push("Check the curly brackets: variables look like {{customerName}}.");
  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };
  const numbered = text.replace(VARIABLE, (_, name: string) => `{{${variables.indexOf(name as TemplateVariable) + 1}}}`);
  return { ok: true, variables, numbered, examples: variables.map((v) => TEMPLATE_VARIABLES[v].example) };
}

/** The values to send, in the template's order. Long values are cut (Meta limits each to 1024). */
export function templateParams(body: string, values: TemplateValues, purpose?: string | null): string[] | null {
  const parsed = parseTemplateBody(body, purpose);
  if (!parsed.ok) return null;
  return parsed.variables.map((v) => (values[v] ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "-");
}

/** The body with values filled in, for staff to see what was sent. */
export function renderTemplate(body: string, values: TemplateValues): string {
  return body.replace(VARIABLE, (whole, name: string) => values[name as TemplateVariable] ?? whole);
}

/** Starting drafts, from the communications brief. Admins edit and submit them to Meta. */
export const DEFAULT_TEMPLATES: { purpose: TemplatePurpose; name: string; body: string }[] = [
  {
    purpose: "application.submitted",
    name: "smegear_application_received",
    body: "Hello {{customerName}}, we have received your {{serviceName}} application.\n\nYour reference number is {{applicationReference}}.\n\nOur team will review your submission and keep you updated. Thank you for choosing SME GEAR.",
  },
  {
    purpose: "application.action_required",
    name: "smegear_action_needed",
    body: "Hello {{customerName}}, your {{serviceName}} application needs something from you.\n\nReference: {{applicationReference}}\n\nPlease sign in to your SME GEAR account to see what we need.",
  },
  {
    purpose: "application.under_review",
    name: "smegear_under_review",
    body: "Hello {{customerName}}, your application {{applicationReference}} is now under review.\n\nWe will update you when there is further progress. Thank you for your patience.",
  },
  {
    purpose: "application.completed",
    name: "smegear_application_completed",
    body: "Congratulations {{customerName}}. Your {{serviceName}} application has been completed.\n\nReference: {{applicationReference}}\n\nPlease sign in to your SME GEAR account to see the outcome and your documents.",
  },
  {
    purpose: "conversation.staff_replied",
    name: "smegear_new_message",
    body: "Hello {{customerName}}, our team has replied about your {{serviceName}} application ({{applicationReference}}).\n\nSign in to your SME GEAR account to read it, or reply here.",
  },
  {
    purpose: "application.reminder",
    name: "smegear_follow_up",
    body: "Hello {{customerName}}, your {{serviceName}} application is still waiting for your attention.\n\nPlease sign in to your SME GEAR account to continue.\n\nReference: {{applicationReference}}. If you need help, simply reply to this message.",
  },
  {
    purpose: "management.alert",
    name: "smegear_management_alert",
    body: "SME GEAR MANAGEMENT ALERT\n\nApplication: {{applicationReference}}\nService: {{serviceName}}\nStatus: {{applicationStatus}}\nAssigned officer: {{staffName}}\nTime overdue: {{overdueDuration}}\nReason: {{escalationReason}}\n\nPlease review the application through the SME GEAR admin dashboard.",
  },
  {
    purpose: "management.summary",
    name: "smegear_management_summary",
    body: "SME GEAR summary for {{summaryPeriod}}\n\nNew applications: {{newApplications}}\nCompleted: {{completedApplications}}\nOverdue: {{overdueApplications}}\nWaiting on applicants: {{awaitingCustomers}}\nWaiting on our team: {{awaitingStaff}}\nWaiting on agencies: {{awaitingAuthorities}}\nUnanswered messages: {{unreadMessages}}\nUnassigned: {{unassignedApplications}}\nOpen escalations: {{openEscalations}}\n\nDetails are in the SME GEAR admin dashboard.",
  },
];
