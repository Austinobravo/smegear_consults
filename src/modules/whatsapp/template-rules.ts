/**
 * Template bodies are written with named variables, e.g. "Hello {{customerName}}". Meta wants
 * numbered ones ({{1}}, {{2}}…) and example values, so a body is converted on submission and
 * values are sent in the same order. Only these variables exist: nothing sensitive (identity
 * numbers, bank details, codes) can ever be put in a WhatsApp template.
 */

export const TEMPLATE_VARIABLES = {
  customerName: { label: "Applicant's name", example: "Amina Bello" },
  serviceName: { label: "Service", example: "Business name registration" },
  applicationReference: { label: "Reference", example: "SMG-2026-000123" },
} as const;
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type TemplateValues = Record<TemplateVariable, string>;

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
} as const;
export type TemplatePurpose = keyof typeof TEMPLATE_PURPOSES;
export const isTemplatePurpose = (value: string): value is TemplatePurpose => value in TEMPLATE_PURPOSES;

export const TEMPLATE_BODY_MAX = 1024;
export const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;

const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

export type ParsedTemplate = { ok: true; variables: TemplateVariable[]; numbered: string; examples: string[] } | { ok: false; errors: string[] };

export function parseTemplateBody(body: string): ParsedTemplate {
  const text = body.replace(/\r\n?/g, "\n").trim();
  const errors: string[] = [];
  if (!text) errors.push("Write the message.");
  if (text.length > TEMPLATE_BODY_MAX) errors.push(`Keep it under ${TEMPLATE_BODY_MAX} characters.`);
  const variables: TemplateVariable[] = [];
  for (const match of text.matchAll(VARIABLE)) {
    const name = match[1]!;
    if (!(name in TEMPLATE_VARIABLES)) {
      errors.push(`{{${name}}} is not a variable. Use ${Object.keys(TEMPLATE_VARIABLES).map((v) => `{{${v}}}`).join(", ")}.`);
      continue;
    }
    if (!variables.includes(name as TemplateVariable)) variables.push(name as TemplateVariable);
  }
  // Meta rejects a body that starts or ends with a variable.
  if (/^\{\{/.test(text) || /\}\}$/.test(text)) errors.push("Start and end with words, not a variable.");
  if (/\{\{[^}]*$|^[^{]*\}\}/.test(text.replace(VARIABLE, ""))) errors.push("Check the curly brackets: variables look like {{customerName}}.");
  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };
  const numbered = text.replace(VARIABLE, (_, name: string) => `{{${variables.indexOf(name as TemplateVariable) + 1}}}`);
  return { ok: true, variables, numbered, examples: variables.map((v) => TEMPLATE_VARIABLES[v].example) };
}

/** The values to send, in the template's order. Long values are cut (Meta limits each to 1024). */
export function templateParams(body: string, values: TemplateValues): string[] | null {
  const parsed = parseTemplateBody(body);
  if (!parsed.ok) return null;
  return parsed.variables.map((v) => values[v].replace(/\s+/g, " ").trim().slice(0, 200) || "-");
}

/** The body with values filled in, for staff to see what was sent. */
export function renderTemplate(body: string, values: TemplateValues): string {
  return body.replace(VARIABLE, (whole, name: string) => (name in values ? values[name as TemplateVariable] : whole));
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
    body: "Hello {{customerName}}, your {{serviceName}} application needs something from you.\n\nPlease sign in to your SME GEAR account to see what we need.\n\nReference: {{applicationReference}}.",
  },
  {
    purpose: "application.under_review",
    name: "smegear_under_review",
    body: "Hello {{customerName}}, your application {{applicationReference}} is now under review.\n\nWe will update you when there is further progress. Thank you for your patience.",
  },
  {
    purpose: "application.completed",
    name: "smegear_application_completed",
    body: "Congratulations {{customerName}}. Your {{serviceName}} application has been completed.\n\nPlease sign in to your SME GEAR account to see the outcome and your documents.\n\nReference: {{applicationReference}}.",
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
];
