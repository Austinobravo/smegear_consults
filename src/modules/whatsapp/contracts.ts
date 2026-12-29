import { paginationQuery } from "@/lib/api/pagination";
import { z } from "@/lib/zod";

import { TEMPLATE_BODY_MAX, TEMPLATE_PURPOSES } from "./template-rules";

const DELIVERY_STATUSES = ["QUEUED", "PROCESSING", "ACCEPTED", "SENT", "DELIVERED", "READ", "FAILED", "REJECTED", "CANCELLED"] as const;
const TEMPLATE_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "ACTIVE", "ARCHIVED"] as const;
const CATEGORIES = ["UTILITY", "MARKETING", "AUTHENTICATION"] as const;

// ─── Customers ───────────────────────────────────────────────────────────────

export const customerWhatsAppView = z
  .strictObject({
    available: z.boolean().meta({ description: "WhatsApp is switched on for the site." }),
    connected: z.boolean(),
    phone: z.string().nullable().meta({ description: "Your connected number, masked." }),
    connectedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "CustomerWhatsApp" });

export const linkCodeView = z
  .strictObject({
    code: z.string().meta({ description: "Send this from the WhatsApp number you want to connect, within 30 minutes." }),
    message: z.string().meta({ description: "The exact message to send." }),
    url: z.url().meta({ description: "Opens WhatsApp with the message ready to send." }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "WhatsAppLinkCode" });

// ─── Staff ───────────────────────────────────────────────────────────────────

export const whatsappStatusView = z
  .strictObject({
    config: z.strictObject({
      enabled: z.boolean(),
      mode: z.enum(["live", "mock"]),
      ready: z.boolean().meta({ description: "Enabled and fully configured." }),
      problems: z.array(z.string()).meta({ description: "What is missing, by variable name. Values are never shown." }),
      apiVersion: z.string(),
      businessNumber: z.string().nullable(),
    }),
    outbound: z.record(z.string(), z.number().int()).meta({ description: "Messages sent in the last 30 days, by delivery status." }),
    unmatched: z.number().int().meta({ description: "Incoming messages waiting for staff to link or dismiss." }),
    connectedCustomers: z.number().int(),
    lastWebhookAt: z.iso.datetime().nullable(),
    webhookFailures: z.number().int(),
    activeTemplates: z.number().int(),
  })
  .meta({ id: "WhatsAppStatus" });

export const whatsappTestBody = z
  .strictObject({ phone: z.string().trim().min(7).max(20).meta({ description: "International (+234…) or Nigerian local format." }) })
  .meta({ id: "WhatsAppTestRequest" });

export const whatsappSubscribeResult = z
  .strictObject({ apps: z.array(z.string()).meta({ description: "The apps now receiving this WhatsApp Business Account's webhooks, by name." }) })
  .meta({ id: "WhatsAppSubscribeResult" });

export const whatsappTestResult = z
  .strictObject({ providerMessageId: z.string(), template: z.string().meta({ description: "The template sent: one in use, or Meta's hello_world before any is." }) })
  .meta({ id: "WhatsAppTestResult" });

export const whatsappSimulateBody = z
  .strictObject({
    phone: z.string().trim().min(7).max(20),
    text: z.string().trim().min(1).max(4000),
    name: z.string().trim().max(80).optional(),
  })
  .meta({ id: "WhatsAppSimulateRequest" });

export const templateView = z
  .strictObject({
    id: z.uuid(),
    purpose: z.string(),
    purposeLabel: z.string(),
    name: z.string(),
    language: z.string(),
    category: z.enum(CATEGORIES),
    status: z.enum(TEMPLATE_STATUSES),
    body: z.string().meta({ description: "With named variables, e.g. {{customerName}}." }),
    rejectionReason: z.string().nullable(),
    providerStatus: z.string().nullable(),
    submittedAt: z.iso.datetime().nullable(),
    lastSyncedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
    updatedBy: z.string().nullable(),
  })
  .meta({ id: "WhatsAppTemplate" });

export const templateBody = z
  .strictObject({
    purpose: z.enum(Object.keys(TEMPLATE_PURPOSES) as [keyof typeof TEMPLATE_PURPOSES, ...(keyof typeof TEMPLATE_PURPOSES)[]]),
    name: z.string().trim().max(512).meta({ description: "Lower-case letters, digits and underscores; unique per language." }),
    language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"),
    category: z.enum(CATEGORIES).default("UTILITY"),
    body: z
      .string()
      .max(TEMPLATE_BODY_MAX * 2)
      .meta({ description: `Up to ${TEMPLATE_BODY_MAX} characters. Variables: {{customerName}}, {{serviceName}}, {{applicationReference}}.` }),
  })
  .meta({ id: "WhatsAppTemplateRequest" });

export const templateIdParams = z.object({ id: z.uuid().meta({ description: "Template id." }) });
export const whatsappMessageParams = z.object({ id: z.uuid().meta({ description: "WhatsApp message id." }) });

export const syncResult = z.strictObject({ updated: z.number().int() }).meta({ id: "WhatsAppTemplateSyncResult" });

export const deliveriesQuery = z.strictObject({ ...paginationQuery, status: z.enum(DELIVERY_STATUSES).optional() });

export const deliveryView = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(["TEXT", "TEMPLATE", "IMAGE", "DOCUMENT", "OTHER"]),
    purpose: z.string().nullable(),
    to: z.string().meta({ description: "Masked number." }),
    reference: z.string().nullable(),
    status: z.enum(DELIVERY_STATUSES).meta({ description: "ACCEPTED: Meta took it. SENT, DELIVERED and READ come only from Meta's status updates." }),
    failureCode: z.string().nullable(),
    attempts: z.number().int(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "WhatsAppDelivery" });

export const retriedMessage = z.strictObject({ id: z.uuid(), status: z.literal("QUEUED") }).meta({ id: "WhatsAppRetried" });

export const unmatchedQuery = z.strictObject({ ...paginationQuery });

export const unmatchedView = z
  .strictObject({
    id: z.uuid(),
    from: z.string().meta({ description: "Masked number." }),
    profileName: z.string().nullable().meta({ description: "The name the sender set in WhatsApp: not verified." }),
    knownCustomer: z.boolean().meta({ description: "The number is connected to a customer account (who has no submitted application to file it under)." }),
    text: z.string(),
    hasFile: z.boolean(),
    receivedAt: z.iso.datetime(),
  })
  .meta({ id: "UnmatchedWhatsAppMessage" });

export const linkUnmatchedBody = z
  .strictObject({ reference: z.string().trim().min(3).max(40).meta({ description: "The application reference to file the message under." }) })
  .meta({ id: "LinkWhatsAppMessageRequest" });

export const linkedUnmatched = z.strictObject({ conversationId: z.uuid() }).meta({ id: "LinkedWhatsAppMessage" });
