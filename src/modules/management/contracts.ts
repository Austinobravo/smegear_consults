import { paginationQuery } from "@/lib/api/pagination";
import { z } from "@/lib/zod";

import { ALERT_STATUSES, ALERT_TYPE_KEYS, REASON_MAX, SUMMARY_FREQUENCIES } from "./alert-types";

export const idParams = z.strictObject({ id: z.uuid() });

// ─── Recipients ──────────────────────────────────────────────────────────────

const recipientFields = {
  name: z.string().trim().min(2).max(80),
  email: z.email().max(254).nullable().optional().meta({ description: "Where emailed alerts and summaries go." }),
  phone: z.string().trim().max(30).nullable().optional().meta({ description: "A WhatsApp number (Nigerian or international). Receives nothing until confirmed with a code sent from it." }),
  alerts: z.array(z.enum(ALERT_TYPE_KEYS)).max(ALERT_TYPE_KEYS.length).meta({ description: "Which alerts this recipient receives." }),
  immediate: z.boolean().meta({ description: "Send the chosen alerts as they happen." }),
  summary: z.enum(SUMMARY_FREQUENCIES).meta({ description: "NONE, DAILY, or WEEKLY (Mondays)." }),
  summaryHour: z.number().int().min(0).max(23).meta({ description: "Lagos hour the summary is sent." }),
  active: z.boolean().optional(),
};

export const createRecipientBody = z
  .strictObject(recipientFields)
  .refine((b) => Boolean(b.email || b.phone), { path: ["email"], message: "Give a WhatsApp number, an email address, or both." })
  .meta({ id: "CreateManagementRecipient" });

export const updateRecipientBody = z
  .strictObject({
    name: recipientFields.name.optional(),
    email: recipientFields.email,
    phone: recipientFields.phone,
    alerts: recipientFields.alerts.optional(),
    immediate: recipientFields.immediate.optional(),
    summary: recipientFields.summary.optional(),
    summaryHour: recipientFields.summaryHour.optional(),
    active: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Change at least one field.")
  .meta({ id: "UpdateManagementRecipient" });

export const recipientView = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable().meta({ description: "Masked." }),
    whatsapp: z.enum(["none", "waiting_for_code", "code_expired", "confirmed", "stopped"]),
    alerts: z.array(z.enum(ALERT_TYPE_KEYS)),
    immediate: z.boolean(),
    summary: z.enum(SUMMARY_FREQUENCIES),
    summaryHour: z.number().int(),
    active: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ManagementRecipient" });

export const confirmCodeView = z
  .strictObject({
    code: z.string(),
    message: z.string().meta({ description: "What the recipient sends from their WhatsApp to the business number." }),
    url: z.string().nullable().meta({ description: "A wa.me link with the message filled in; null until WhatsApp is configured." }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "ManagementConfirmCode" });

export const recipientSaved = z.strictObject({ recipient: recipientView, code: confirmCodeView.nullable() }).meta({ id: "ManagementRecipientSaved" });

// ─── Alerts ──────────────────────────────────────────────────────────────────

export const alertsQuery = z.strictObject({ ...paginationQuery, view: z.enum(["pending", "sent", "all"]).optional().meta({ description: "pending (waiting for approval), sent, or all (default)." }) });

const counts = z.record(z.string(), z.number().int());
export const alertView = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(ALERT_TYPE_KEYS),
    typeLabel: z.string(),
    status: z.enum(ALERT_STATUSES),
    applicationId: z.uuid().nullable(),
    reference: z.string().nullable(),
    serviceName: z.string().nullable(),
    reason: z.string(),
    level: z.number().int().nullable(),
    createdBy: z.string().nullable(),
    createdByMe: z.boolean(),
    decidedBy: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    decisionNote: z.string().nullable(),
    recipients: z.number().int(),
    deliveries: z.strictObject({ whatsapp: counts, email: counts }).meta({ description: "Delivery states by channel, e.g. {\"DELIVERED\": 2}." }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ManagementAlert" });

const text = z.string().trim().max(REASON_MAX);
export const requestEscalationBody = z
  .strictObject({ reason: text.min(10).meta({ description: "What management should know. Staff-facing; never identity or account numbers." }) })
  .meta({ id: "RequestManagementEscalation" });
export const decideAlertBody = z.strictObject({ note: text.optional() }).meta({ id: "DecideManagementAlert" });
