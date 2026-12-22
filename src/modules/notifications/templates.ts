import { z } from "@/lib/zod";

import { siteConfig } from "@/config/site";
import { BRAND, button, escapeHtml, greeting, layout, type RenderedEmail } from "@/lib/mailer/templates";
import { APPLICATION_STATUSES, STATUS_META } from "@/registration-engine/status";

/**
 * Outbox email templates. The outbox stores a template name and a small
 * payload; the email is rendered when it is sent. Payloads are validated on the
 * way in and on the way out, and hold only what the email shows: a first name,
 * the reference, the service name and staff wording. Never identity numbers,
 * bank details, documents, codes or links with secrets.
 */

const name = z.string().trim().min(1).max(160);
const reference = z.string().regex(/^[A-Z0-9-]{6,40}$/);
const serviceName = z.string().trim().min(1).max(160);
/** Customers with an account get a link to it; people a partner applied for get their reference only. */
const audience = z.enum(["account", "guest"]);
const staffText = z.string().trim().max(1000).optional();

const applicationBase = { name, reference, serviceName, audience };

export const TEMPLATE_PAYLOADS = {
  "application.submitted": z.strictObject({ ...applicationBase, resubmitted: z.boolean().default(false) }),
  "application.status_changed": z.strictObject({
    ...applicationBase,
    status: z.enum(APPLICATION_STATUSES),
    reason: staffText,
    /** On completion: the number the agency assigned (public on the agency's register, not personal data). */
    registrationNumber: z.string().max(40).optional(),
  }),
  "application.action_required": z.strictObject({ ...applicationBase, reason: staffText }),
  "application.approved": z.strictObject({ ...applicationBase, reason: staffText }),
  "application.rejected": z.strictObject({ ...applicationBase, reason: staffText }),
  "application.created_by_staff": z.strictObject({ ...applicationBase }),
  /** No message text: only that there is a message, and where to read it after signing in. */
  "conversation.staff_replied": z.strictObject({ name, reference, serviceName, applicationId: z.uuid() }),
  /** A follow-up reminder to an account holder; never says what is missing (that stays in their account). */
  "application.reminder": z.strictObject({ name, reference, serviceName, applicationId: z.uuid(), reason: z.enum(["action", "reply", "draft"]), attempt: z.number().int().min(1).max(5) }),
  /** An email copy of a staff portal notice, for staff who asked for one. Labels and references only. */
  "staff.notice": z.strictObject({
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().max(300),
    path: z.string().regex(/^\/admin(\/[a-z0-9-]+)*$/),
  }),
  /** A management alert (see the management alert recipients). Labels, reference and staff-facing reason only. */
  "management.alert": z.strictObject({
    title: z.string().trim().min(1).max(160),
    reference: reference.optional(),
    serviceName: serviceName.optional(),
    status: z.string().trim().max(60).optional(),
    staffName: z.string().trim().max(160).optional(),
    overdue: z.string().trim().max(60).optional(),
    reason: z.string().trim().min(1).max(600),
    path: z.string().regex(/^\/admin(\/[a-z0-9-]+)*$/),
  }),
  /** The daily or weekly management summary: counts only. */
  "management.summary": z.strictObject({
    period: z.string().trim().min(1).max(80),
    counts: z.array(z.strictObject({ label: z.string().trim().min(1).max(60), value: z.number().int().min(0) })).min(1).max(20),
  }),
  "staff.new_submission": z.strictObject({ reference, serviceName, channel: z.enum(["customer", "partner", "staff"]), resubmitted: z.boolean().default(false) }),
  "privacy.deletion_requested": z.strictObject({ name, reference }),
  "privacy.deletion_completed": z.strictObject({ name, reference }),
  "privacy.deletion_declined": z.strictObject({ name, reference, reason: staffText }),
} as const;

export type TemplateName = keyof typeof TEMPLATE_PAYLOADS;
export type TemplatePayload<T extends TemplateName> = z.input<(typeof TEMPLATE_PAYLOADS)[T]>;
export const TEMPLATE_NAMES = Object.keys(TEMPLATE_PAYLOADS) as TemplateName[];

export const isTemplateName = (value: string): value is TemplateName => value in TEMPLATE_PAYLOADS;

/**
 * Staff wording is checked before it is emailed: long digit runs (NIN, BVN,
 * account and phone numbers) are removed. The full text stays in the
 * applicant's account, behind sign-in.
 */
export function redactSensitive(text: string): string {
  return text.replace(/\+?\d(?:[\s./-]?\d){9,}/g, "[number removed]");
}

type Urls = { base: string };

function referenceBlock(reference: string): string {
  return `<p style="margin:20px 0;padding:14px 18px;background:#f1f5f9;border-radius:8px">Your reference<br><strong style="font-size:20px;letter-spacing:1px;color:${BRAND}">${escapeHtml(reference)}</strong></p>`;
}

function reasonBlock(label: string, reason: string | undefined): { html: string; text: string } {
  if (!reason) return { html: "", text: "" };
  const safe = redactSensitive(reason);
  return {
    html: `<p style="margin:16px 0 4px;font-weight:bold">${escapeHtml(label)}</p><p style="margin:0;padding:12px 16px;border-left:4px solid ${BRAND};background:#f8fafc;white-space:pre-wrap">${escapeHtml(safe)}</p>`,
    text: `\n\n${label}\n${safe}`,
  };
}

/** The next step: a link to the account, or how to reach us with the reference. */
function nextStep(audienceKind: "account" | "guest", urls: Urls, label: string): { html: string; text: string } {
  if (audienceKind === "account") {
    const url = `${urls.base}/account`;
    return { html: button(url, label), text: `\n\n${label}: ${url}` };
  }
  const contact = siteConfig.contact.email ? ` or email ${siteConfig.contact.email}` : "";
  const line = `Quote your reference when you contact us${siteConfig.contact.phone ? ` on ${siteConfig.contact.phone}` : ""}${contact}.`;
  return { html: `<p>${escapeHtml(line)}</p>`, text: `\n\n${line}` };
}

function compose(subject: string, paragraphs: { html: string; text: string }[]): RenderedEmail {
  return {
    subject,
    text: paragraphs.map((p) => p.text).join("").trim(),
    html: layout(subject, paragraphs.map((p) => p.html).join("")),
  };
}

const para = (value: string) => ({ html: `<p>${escapeHtml(value)}</p>`, text: `\n\n${value}` });

const STATUS_SENTENCES: Partial<Record<(typeof APPLICATION_STATUSES)[number], string>> = {
  UNDER_REVIEW: "Our team has started reviewing your application. We will contact you if we need anything else.",
  COMPLETED: "Your registration is complete.",
  CANCELLED: "Your application has been cancelled. If this was not expected, please contact us.",
  RESUBMITTED: "We have received your corrections and will review them shortly.",
};

const RENDERERS: { [T in TemplateName]: (payload: z.output<(typeof TEMPLATE_PAYLOADS)[T]>, urls: Urls) => RenderedEmail } = {
  "application.submitted": (p, urls) =>
    compose(`${p.resubmitted ? "Corrections received" : "Application received"}: ${p.reference}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(
        p.resubmitted
          ? `Thank you. We have received the corrections to your ${p.serviceName} application and will review them shortly.`
          : `Thank you. We have received your ${p.serviceName} application and it is now waiting for review.`,
      ),
      { html: referenceBlock(p.reference), text: `\n\nYour reference: ${p.reference}` },
      para("Keep this reference: it identifies your application whenever you contact us."),
      nextStep(p.audience, urls, "Track your application"),
    ]),

  "application.status_changed": (p, urls) =>
    compose(`${p.reference}: ${STATUS_META[p.status].label}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`The status of your ${p.serviceName} application (${p.reference}) is now: ${STATUS_META[p.status].label}.`),
      para(STATUS_SENTENCES[p.status] ?? STATUS_META[p.status].description),
      ...(p.registrationNumber ? [para(`Registration number: ${p.registrationNumber}`)] : []),
      ...(p.status === "COMPLETED"
        ? [
            para(
              p.audience === "account"
                ? "You can download your certificate and other documents from your account."
                : "Your certificate and other documents will be sent to you by our team, or by the partner you applied through.",
            ),
          ]
        : []),
      reasonBlock("Message from our team", p.reason),
      nextStep(p.audience, urls, "View your application"),
    ]),

  "application.action_required": (p, urls) =>
    compose(`Action needed on ${p.reference}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`We need a little more from you before we can continue with your ${p.serviceName} application (${p.reference}).`),
      reasonBlock("What we need", p.reason),
      para(
        p.audience === "account"
          ? "Sign in to see the full request, update your details or documents, and resubmit."
          : "Please reply through the partner you applied with, or contact us quoting your reference.",
      ),
      nextStep(p.audience, urls, "Respond to the request"),
    ]),

  "application.approved": (p, urls) =>
    compose(`Approved: ${p.reference}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`Good news: your ${p.serviceName} application (${p.reference}) has been approved.`),
      reasonBlock("Message from our team", p.reason),
      para("We will let you know as soon as your registration is complete and your documents are ready."),
      nextStep(p.audience, urls, "View your application"),
    ]),

  "application.rejected": (p, urls) =>
    compose(`Update on ${p.reference}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`We are sorry: your ${p.serviceName} application (${p.reference}) could not be approved.`),
      reasonBlock("Reason", p.reason),
      para("If you have questions or would like help with a new application, please contact us."),
      nextStep(p.audience, urls, "View your application"),
    ]),

  "application.created_by_staff": (p, urls) =>
    compose(`We have started your ${p.serviceName} application`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`Our team has created a ${p.serviceName} application for you, as agreed.`),
      { html: referenceBlock(p.reference), text: `\n\nYour reference: ${p.reference}` },
      para("We will keep you updated by email as it progresses. If you did not ask us to do this, please contact us straight away."),
      nextStep(p.audience, urls, "View your application"),
    ]),

  "conversation.staff_replied": (p, urls) => {
    const url = `${urls.base}/account/applications/${p.applicationId}/messages`;
    return compose(`New message about ${p.reference}`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(`Our team has sent you a message about your ${p.serviceName} application (${p.reference}).`),
      para("To keep your details private, we do not put messages in emails. Sign in to read it and reply."),
      { html: button(url, "Read the message"), text: `\n\nRead the message: ${url}` },
      para("We will not email you again about further messages until you have read this one."),
    ]);
  },

  "application.reminder": (p, urls) => {
    const path = { action: "", reply: "/messages", draft: "/edit" }[p.reason];
    const url = `${urls.base}/account/applications/${p.applicationId}${path}`;
    const subject = {
      action: `Reminder: your application needs you (${p.reference})`,
      reply: `Reminder: we are waiting for your reply (${p.reference})`,
      draft: `You have not finished your application (${p.reference})`,
    }[p.reason];
    const sentence = {
      action: `Your ${p.serviceName} application (${p.reference}) is still waiting for something from you. Sign in to see what we need; we cannot continue without it.`,
      reply: `Our team asked you something about your ${p.serviceName} application (${p.reference}) and is waiting for your answer.`,
      draft: `You started a ${p.serviceName} application (${p.reference}) but have not submitted it yet. Your answers are saved, so you can carry on where you stopped.`,
    }[p.reason];
    const action = { action: "See what we need", reply: "Read and reply", draft: "Continue your application" }[p.reason];
    return compose(subject, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para(sentence),
      { html: button(url, action), text: `\n\n${action}: ${url}` },
      para("If you need help, reply in your account and our team will answer. You can turn reminders off in your notification settings."),
    ]);
  },

  "staff.notice": (p, urls) => {
    const url = `${urls.base}${p.path}`;
    const settings = `${urls.base}/admin/notifications/preferences`;
    return compose(p.title, [
      para(p.body),
      { html: button(url, "Open in the staff portal"), text: `\n\nOpen in the staff portal: ${url}` },
      {
        html: `<p style="color:#64748b;font-size:13px">You asked for these emails. Change them in <a href="${escapeHtml(settings)}">your notification settings</a>.</p>`,
        text: `\n\nYou asked for these emails. Change them in your notification settings: ${settings}`,
      },
    ]);
  },

  "management.alert": (p, urls) => {
    const url = `${urls.base}${p.path}`;
    const rows = [
      ["Application", p.reference],
      ["Service", p.serviceName],
      ["Status", p.status],
      ["Assigned officer", p.staffName],
      ["Time overdue", p.overdue],
    ].filter((row): row is [string, string] => Boolean(row[1]));
    const reason = redactSensitive(p.reason);
    return compose(`SME GEAR management alert: ${p.title}${p.reference ? ` (${p.reference})` : ""}`, [
      {
        html: rows.length ? `<table style="margin:12px 0;border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:bold">${escapeHtml(v)}</td></tr>`).join("")}</table>` : "",
        text: rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
      },
      { html: `<p style="margin:16px 0 4px;font-weight:bold">Reason</p><p style="margin:0;white-space:pre-wrap">${escapeHtml(reason)}</p>`, text: `\n\nReason: ${reason}` },
      { html: button(url, "Review in the admin dashboard"), text: `\n\nReview in the admin dashboard: ${url}` },
      {
        html: `<p style="color:#64748b;font-size:13px">You receive these as a registered management contact. A super admin can change what you receive.</p>`,
        text: `\n\nYou receive these as a registered management contact. A super admin can change what you receive.`,
      },
    ]);
  },

  "management.summary": (p, urls) => {
    const url = `${urls.base}/admin/operations`;
    return compose(`SME GEAR summary for ${p.period}`, [
      { html: `<p>New and completed applications for ${escapeHtml(p.period)}; everything else as it stands now.</p>`, text: `New and completed applications for ${p.period}; everything else as it stands now.\n\n` },
      {
        html: `<table style="margin:12px 0;border-collapse:collapse">${p.counts.map((c) => `<tr><td style="padding:4px 24px 4px 0">${escapeHtml(c.label)}</td><td style="padding:4px 0;font-weight:bold;text-align:right">${c.value}</td></tr>`).join("")}</table>`,
        text: p.counts.map((c) => `${c.label}: ${c.value}`).join("\n"),
      },
      { html: button(url, "Open operations"), text: `\n\nOpen operations: ${url}` },
      {
        html: `<p style="color:#64748b;font-size:13px">You receive this summary as a registered management contact. A super admin can change it.</p>`,
        text: `\n\nYou receive this summary as a registered management contact. A super admin can change it.`,
      },
    ]);
  },

  "staff.new_submission": (p, urls) => {
    const channel = { customer: "a customer", partner: "an API partner", staff: "a staff member" }[p.channel];
    return compose(`${p.resubmitted ? "Resubmitted" : "New application"}: ${p.reference} (${p.serviceName})`, [
      para(`${p.resubmitted ? "Corrections were resubmitted" : "A new application was submitted"} by ${channel}.`),
      { html: referenceBlock(p.reference).replace("Your reference", "Reference"), text: `\n\nReference: ${p.reference}` },
      { html: button(`${urls.base}/admin`, "Open the staff portal"), text: `\n\nStaff portal: ${urls.base}/admin` },
    ]);
  },

  "privacy.deletion_requested": (p) =>
    compose(`We received your account deletion request (${p.reference})`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para("We have received your request to delete your SME GEAR account and the personal data linked to it."),
      { html: referenceBlock(p.reference).replace("Your reference", "Request reference"), text: `\n\nRequest reference: ${p.reference}` },
      para("We will reply within 30 days. Applications already filed with a government agency may need to be kept for the period the law requires; we will tell you if that applies."),
      para("If you did not make this request, please contact us straight away."),
    ]),

  "privacy.deletion_completed": (p) =>
    compose(`Your SME GEAR account has been deleted (${p.reference})`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para("As you asked, we have deleted your SME GEAR account. You can no longer sign in, and your contact details have been removed from it."),
      { html: referenceBlock(p.reference).replace("Your reference", "Request reference"), text: `\n\nRequest reference: ${p.reference}` },
      para("Records of applications already filed with a government agency are kept only for the period the law requires."),
    ]),

  "privacy.deletion_declined": (p) =>
    compose(`Update on your account deletion request (${p.reference})`, [
      { html: `<p>${escapeHtml(greeting(p.name))}</p>`, text: greeting(p.name) },
      para("We could not complete your request to delete your SME GEAR account at this time."),
      { html: referenceBlock(p.reference).replace("Your reference", "Request reference"), text: `\n\nRequest reference: ${p.reference}` },
      reasonBlock("Why", p.reason),
      para("You can contact us to discuss this, quoting your request reference."),
    ]),
};

export class InvalidPayloadError extends Error {
  constructor(template: string) {
    super(`Invalid payload for ${template}`);
    this.name = "InvalidPayloadError";
  }
}

/** Validates a payload for storage. Throws on a programming error (wrong shape), never at send time. */
export function checkPayload<T extends TemplateName>(template: T, payload: TemplatePayload<T>) {
  const result = TEMPLATE_PAYLOADS[template].safeParse(payload);
  if (!result.success) throw new InvalidPayloadError(template);
  return result.data;
}

/** Renders a stored outbox row. Unknown templates or bad payloads throw InvalidPayloadError. */
export function renderTemplate(template: string, payload: unknown, urls: Urls): RenderedEmail {
  if (!isTemplateName(template)) throw new InvalidPayloadError(template);
  const result = TEMPLATE_PAYLOADS[template].safeParse(payload);
  if (!result.success) throw new InvalidPayloadError(template);
  return (RENDERERS[template] as (p: unknown, u: Urls) => RenderedEmail)(result.data, urls);
}
