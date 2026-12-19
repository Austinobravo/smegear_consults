import { z } from "@/lib/zod";

import { paginationQuery } from "@/lib/api/pagination";

import { decodeCursor, MESSAGE_MAX_LENGTH, PAGE_MAX } from "./cursor";
import { INBOX_VIEWS } from "./inbox-views";

const cursor = (description: string) =>
  z
    .string()
    .max(200)
    .refine((value) => decodeCursor(value) !== null, "Invalid cursor.")
    .optional()
    .meta({ description });

export const messagesQuery = z
  .strictObject({
    before: cursor("Older messages: the `nextCursor` of the previous page."),
    after: cursor("Only messages newer than this: the `latestCursor` of an earlier response (for polling)."),
    limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(30).meta({ description: `Messages per page, 1 to ${PAGE_MAX}.` }),
  })
  .refine((q) => !(q.before && q.after), { message: "Send before or after, not both.", path: ["after"] });

const clientKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, "Use 8 to 64 letters, digits, - or _.")
  .optional()
  .meta({ description: "Your id for this message (e.g. a UUID). Sending again with the same key returns the stored message instead of a copy." });

const text = z.string().max(MESSAGE_MAX_LENGTH * 2).default("").meta({ description: `Plain text, up to ${MESSAGE_MAX_LENGTH} characters. May be empty when a file is attached.` });

export const customerMessageBody = z.strictObject({ body: text, clientKey }).meta({ id: "SendMessageRequest" });

export const staffMessageBody = z
  .strictObject({
    body: text,
    clientKey,
    internal: z.boolean().default(false).meta({ description: "An internal note: never shown to the applicant (needs notes.write)." }),
    whatsapp: z.boolean().default(false).meta({
      description:
        "Also send the reply to the applicant's WhatsApp. Only when they connected WhatsApp, have not opted out, and wrote there in the last 24 hours (409 WHATSAPP_UNAVAILABLE otherwise). With a file, the text is the caption (up to 1024 characters).",
    }),
  })
  .meta({ id: "StaffSendMessageRequest" });

/** Multipart fields arrive as strings. */
export const staffMessageFields = staffMessageBody.extend({
  internal: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  whatsapp: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const attachmentView = z.strictObject({
  id: z.uuid(),
  filename: z.string(),
  bytes: z.number().int(),
  mime: z.string(),
});

export const messageView = z
  .strictObject({
    id: z.uuid(),
    channel: z.enum(["PORTAL", "WHATSAPP", "EMAIL", "SYSTEM"]),
    authorType: z.enum(["CUSTOMER", "STAFF", "SYSTEM"]),
    authorName: z.string().nullable().meta({ description: "Customers see the staff member's first name only." }),
    internal: z.boolean().meta({ description: "Internal note (staff only; customers never receive these)." }),
    body: z.string(),
    deliveryStatus: z.string().nullable(),
    attachments: z.array(attachmentView).meta({ description: "Download each through /api/v1/message-attachments/{id}/download." }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Message" });

export const messagePage = z
  .strictObject({
    messages: z.array(messageView).meta({ description: "Newest first." }),
    nextCursor: z.string().nullable().meta({ description: "Pass as `before` for older messages; null at the start." }),
    latestCursor: z.string().nullable().meta({ description: "Pass as `after` to fetch only newer messages." }),
  })
  .meta({ id: "MessagePage" });

export const inboxQuery = z.strictObject({
  ...paginationQuery,
  view: z.enum(INBOX_VIEWS).default("open").meta({
    description:
      "open (default), needs_reply (the applicant wrote last), mine, unassigned, unread, awaiting_customer (we replied last) or resolved.",
  }),
  q: z.string().trim().max(100).optional().meta({ description: "Reference, applicant name or email." }),
});

export const conversationParams = z.object({ id: z.uuid().meta({ description: "Conversation id." }) });
export const attachmentParams = z.object({ id: z.uuid().meta({ description: "Attachment id." }) });

export const conversationUpdateBody = z
  .strictObject({
    status: z.enum(["OPEN", "RESOLVED"]).optional().meta({ description: "Resolve when nothing more is needed; a new message from the applicant reopens it." }),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  })
  .refine((b) => b.status !== undefined || b.priority !== undefined, { message: "Send status or priority.", path: ["status"] })
  .meta({ id: "UpdateConversationRequest" });

export const staffConversationView = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(["OPEN", "RESOLVED"]),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
    awaiting: z.enum(["NONE", "STAFF", "CUSTOMER"]).meta({ description: "STAFF when the applicant wrote last, CUSTOMER when we did." }),
    resolvedAt: z.iso.datetime().nullable(),
    lastMessageAt: z.iso.datetime().nullable(),
    assignee: z.strictObject({ id: z.uuid(), fullName: z.string() }).nullable(),
    canMessageCustomer: z.boolean().meta({ description: "False for partner and guest applications: internal notes only." }),
    channelNote: z.string().nullable(),
    application: z.strictObject({
      id: z.uuid(),
      reference: z.string(),
      status: z.string(),
      waitingOn: z.string(),
      serviceName: z.string(),
      applicant: z.strictObject({ name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), hasAccount: z.boolean() }),
    }),
  })
  .meta({ id: "Conversation" });

export const staffWhatsAppView = z
  .strictObject({
    connected: z.boolean(),
    optedOut: z.boolean(),
    phone: z.string().nullable().meta({ description: "Masked, e.g. +234 803 ••• 4567." }),
    windowOpenUntil: z.iso.datetime().nullable().meta({ description: "Free-form WhatsApp replies are possible until then; null when closed." }),
  })
  .meta({ id: "ConversationWhatsApp" });

export const staffConversationDetail = staffConversationView
  .extend({
    whatsapp: staffWhatsAppView.nullable().meta({ description: "Null when WhatsApp is off, or the applicant has no account (partner and guest applications)." }),
  })
  .meta({ id: "ConversationDetail" });

export const inboxItem = staffConversationView
  .extend({
    lastCustomerMessageAt: z.iso.datetime().nullable(),
    preview: z.strictObject({ authorType: z.enum(["CUSTOMER", "STAFF", "SYSTEM"]), internal: z.boolean(), text: z.string() }).nullable(),
    unread: z.number().int().meta({ description: "Applicant messages you have not read." }),
  })
  .meta({ id: "InboxItem" });

export const openConversationResponse = z.strictObject({ conversationId: z.uuid() }).meta({ id: "OpenConversationResponse" });
export const markedRead = z.strictObject({ read: z.literal(true) }).meta({ id: "MarkedRead" });
