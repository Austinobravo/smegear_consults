import "server-only";

import { createHash } from "node:crypto";

import { type ConversationPriority, Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { Permission } from "@/lib/rbac/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getDocumentStorage } from "@/lib/storage";
import { recordAudit } from "@/modules/audit/audit.service";
import { publishEvent } from "@/modules/events/events.service";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { ownedApplications } from "@/modules/registrations/actor";
import { uuidv7 } from "@/modules/registrations/ids";
import { checkFile, REJECTION_MESSAGES } from "@/modules/uploads/file-check";
import { type StaffWhatsAppState, whatsappForApplicant, whatsappReplyTarget } from "@/modules/whatsapp/contacts.service";
import { CAPTION_MAX, queueConversationMessage } from "@/modules/whatsapp/outbox.service";
import { DOCUMENT_KINDS } from "@/registration-engine/uploads";

import {
  appendMessage,
  cleanMessageBody,
  ensureConversation,
  getMessage,
  listMessages,
  markRead,
  MESSAGE_MAX_LENGTH,
  type MessageView,
} from "./conversations.service";
import type { InboxView } from "./inbox-views";

/**
 * Messages between applicants and staff, on top of the conversation data layer.
 *
 * Who may do what:
 * - A customer reads and writes the conversation of an application they own (signed in;
 *   never with an API key, and never for an application a partner submitted).
 * - Staff need `registrations.read`, and see a conversation when it is assigned to them,
 *   or every conversation with `conversations.read_all`. Writing needs `conversations.reply`;
 *   internal notes also need `notes.write`. Notes are never shown to customers.
 * - Only applications with a customer account can receive messages: partners talk to their
 *   own customers, and guests are reached by email (staff can still keep notes there).
 */

export type StaffActor = { adminId: string; permissions: ReadonlySet<Permission> };
export type CustomerActor = { userId: string };

export type MessageFile = { filename: string; declaredType?: string | null; data: Uint8Array };

export type SendInput = { body: string; clientKey?: string | null; file?: MessageFile | null; meta?: RequestMeta; requestId?: string };

export type MessagingFailure =
  | {
      ok: false;
      reason: "not_found" | "forbidden" | "draft" | "no_customer" | "empty" | "too_long" | "key_conflict" | "storage_unavailable" | "storage_failed";
    }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number }
  | { ok: false; reason: "invalid_file"; message: string }
  | { ok: false; reason: "whatsapp_unavailable"; detail: "not_configured" | "not_connected" | "opted_out" | "window_closed" }
  | { ok: false; reason: "whatsapp_caption_too_long" };

export type SentMessage = { ok: true; message: MessageView; duplicate: boolean };

const ATTACHMENT_TYPE = "message_attachment";

const canSeeAll = (actor: StaffActor) => actor.permissions.has("conversations.read_all");

/** Applications this staff member may see conversations for. */
function staffApplications(actor: StaffActor): Prisma.RegistrationApplicationWhereInput {
  return { deletedAt: null, ...(canSeeAll(actor) ? {} : { assignedAdminId: actor.adminId }) };
}

/** True when the applicant has a customer account we can message. */
const hasCustomer = (app: { applicantUserId: string | null; applicant: { deletedAt: Date | null } | null }) =>
  Boolean(app.applicantUserId && app.applicant && !app.applicant.deletedAt);

// ─── Sending ─────────────────────────────────────────────────────────────────

type Sender =
  | { kind: "customer"; userId: string }
  /** `whatsappContactId`: the reply also goes to the applicant's WhatsApp. */
  | { kind: "staff"; adminId: string; internal: boolean; whatsappContactId?: string | null };

/** The stored message, as the sender sees it; null when a reused key belongs to someone else's message. */
async function readBack(messageId: string, sender: Sender): Promise<MessageView | null> {
  // A client key is the sender's own: the same key from someone else is not a retry.
  const row = await getDb().conversationMessage.findUnique({ where: { id: messageId }, select: { authorUserId: true, authorAdminId: true, visibility: true } });
  const own =
    sender.kind === "customer"
      ? row?.authorUserId === sender.userId
      : row?.authorAdminId === sender.adminId && (row.visibility === "INTERNAL") === sender.internal;
  return own ? getMessage(messageId, sender.kind === "customer" ? "customer" : "staff") : null;
}

/**
 * Stores a message (and its file) for an application the caller has already been
 * checked against. Storage cannot join a transaction, so a file is stored first as a
 * STAGED upload and attached in the transaction that stores the message; anything
 * left behind is removed by the upload cleanup job.
 */
async function deliver(
  application: { id: string; reference: string },
  sender: Sender,
  input: SendInput,
): Promise<SentMessage | MessagingFailure> {
  const text = cleanMessageBody(input.body);
  if (!text && !input.file) return { ok: false, reason: "empty" };
  if (text.length > MESSAGE_MAX_LENGTH) return { ok: false, reason: "too_long" };
  const db = getDb();

  // A retried send returns the stored message before any file is uploaded again.
  if (input.clientKey) {
    const existing = await db.conversationMessage.findFirst({
      where: { clientKey: input.clientKey, conversation: { applicationId: application.id } },
      select: { id: true },
    });
    if (existing) {
      const message = await readBack(existing.id, sender);
      return message ? { ok: true, message, duplicate: true } : { ok: false, reason: "key_conflict" };
    }
  }

  let uploadId: string | null = null;
  let uploadIsImage = false;
  if (input.file) {
    const storage = getDocumentStorage();
    if (!storage) return { ok: false, reason: "storage_unavailable" };
    const actorKey = sender.kind === "customer" ? `USER:${sender.userId}` : `ADMIN:${sender.adminId}`;
    const limit = await consumeRateLimit(`upload:${actorKey}`, RATE_LIMITS.uploadActor);
    if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
    const env = getEnv();
    const checked = await checkFile(
      { name: input.file.filename, declaredType: input.file.declaredType, data: input.file.data },
      { maxBytes: env.UPLOAD_MAX_FILE_BYTES, kinds: DOCUMENT_KINDS },
    );
    if (!checked.ok) return { ok: false, reason: "invalid_file", message: REJECTION_MESSAGES[checked.reason] };

    uploadId = uuidv7();
    const file = checked.file;
    uploadIsImage = file.resourceType === "IMAGE";
    const publicId = `${env.CLOUDINARY_FOLDER}/applications/${application.reference}/messages/${uploadId}${file.resourceType === "RAW" ? `.${file.format}` : ""}`;
    await db.upload.create({
      data: {
        id: uploadId,
        cloudinaryPublicId: publicId,
        resourceType: file.resourceType,
        format: file.format,
        bytes: input.file.data.byteLength,
        sha256: createHash("sha256").update(input.file.data).digest("hex"),
        detectedMime: file.mime,
        originalFilename: file.filename,
        status: "STAGED",
        applicationId: application.id,
        documentType: ATTACHMENT_TYPE,
        expiresAt: new Date(Date.now() + env.STAGED_UPLOAD_TTL_HOURS * 3_600_000),
        ...(sender.kind === "customer" ? { ownerUserId: sender.userId } : { ownerAdminId: sender.adminId }),
      },
    });
    try {
      await storage.put({ publicId, resourceType: file.resourceType, format: file.format, data: input.file.data, mime: file.mime });
    } catch {
      await db.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } });
      return { ok: false, reason: "storage_failed" };
    }
  }

  const internal = sender.kind === "staff" && sender.internal;
  const whatsappContactId = sender.kind === "staff" && !internal ? (sender.whatsappContactId ?? null) : null;
  const stored = await db.$transaction(async (tx) => {
    const conversation = await ensureConversation(tx, application.id);
    const appended = await appendMessage(tx, {
      conversationId: conversation.id,
      channel: whatsappContactId ? "WHATSAPP" : "PORTAL",
      deliveryStatus: whatsappContactId ? "QUEUED" : null,
      author: sender.kind === "customer" ? { type: "CUSTOMER", userId: sender.userId } : { type: "STAFF", adminId: sender.adminId },
      visibility: internal ? "INTERNAL" : "CUSTOMER",
      body: text,
      clientKey: input.clientKey ?? null,
      hasAttachment: Boolean(uploadId),
    });
    if (appended.duplicate) return { conversationId: conversation.id, messageId: appended.id, duplicate: true };
    if (uploadId) {
      await tx.upload.update({ where: { id: uploadId }, data: { status: "ATTACHED", expiresAt: null } });
      await tx.messageAttachment.create({ data: { messageId: appended.id, uploadId } });
    }
    if (whatsappContactId) {
      await queueConversationMessage(tx, {
        contactId: whatsappContactId,
        applicationId: application.id,
        conversationMessageId: appended.id,
        kind: uploadId ? (uploadIsImage ? "IMAGE" : "DOCUMENT") : "TEXT",
      });
    }
    await publishEvent(tx, {
      type: "conversation.message_created",
      key: `message:${appended.id}`,
      applicationId: application.id,
      actor: sender.kind === "customer" ? { type: "USER", id: sender.userId } : { type: "ADMIN", id: sender.adminId },
      payload: { reference: application.reference, messageId: appended.id, author: sender.kind === "customer" ? "CUSTOMER" : "STAFF", internal },
      correlationId: input.requestId ?? null,
    });
    if (sender.kind === "staff") {
      await recordAudit(
        {
          actorType: "ADMIN",
          actorId: sender.adminId,
          action: internal ? "conversation.note_added" : "conversation.message_sent",
          entityType: "RegistrationApplication",
          entityId: application.id,
          meta: input.meta,
          requestId: input.requestId,
          // Never the text: it can hold personal details.
          metadata: { reference: application.reference, messageId: appended.id, attachment: Boolean(uploadId), whatsapp: Boolean(whatsappContactId) },
        },
        tx,
      );
    }
    return { conversationId: conversation.id, messageId: appended.id, duplicate: false };
  });

  // A concurrent retry stored the message first: this copy of the file is not needed.
  if (stored.duplicate && uploadId) await db.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } });
  if (!stored.duplicate) scheduleOutboxDelivery();
  // The sender has read everything up to their own message.
  const message = await readBack(stored.messageId, sender);
  if (!message) return { ok: false, reason: "key_conflict" };
  await markRead(stored.conversationId, sender.kind === "customer" ? { userId: sender.userId } : { adminId: sender.adminId });
  return { ok: true, message, duplicate: stored.duplicate };
}

// ─── Customers ───────────────────────────────────────────────────────────────

async function customerApplication(customer: CustomerActor, applicationId: string) {
  return getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null, ...ownedApplications({ type: "USER", id: customer.userId }) },
    select: { id: true, reference: true, status: true, service: { select: { name: true } }, conversation: { select: { id: true } } },
  });
}

/** A customer's message about one of their applications (not drafts: nobody is looking at those yet). */
export async function sendCustomerMessage(customer: CustomerActor, applicationId: string, input: SendInput): Promise<SentMessage | MessagingFailure> {
  const application = await customerApplication(customer, applicationId);
  if (!application) return { ok: false, reason: "not_found" };
  if (application.status === "DRAFT") return { ok: false, reason: "draft" };
  return deliver(application, { kind: "customer", userId: customer.userId }, input);
}

/** The customer's view of an application's conversation: their messages and staff replies, never notes. */
export async function customerThread(customer: CustomerActor, applicationId: string, page: { before?: string; after?: string; limit?: number }) {
  const application = await customerApplication(customer, applicationId);
  if (!application) return null;
  const thread = application.conversation
    ? await listMessages(application.conversation.id, { audience: "customer", ...page })
    : { messages: [], nextCursor: null, latestCursor: page.after ?? null };
  return { application: { id: application.id, reference: application.reference, status: application.status, serviceName: application.service.name }, ...thread };
}

export async function markCustomerRead(customer: CustomerActor, applicationId: string): Promise<boolean> {
  const application = await customerApplication(customer, applicationId);
  if (!application) return false;
  if (application.conversation) await markRead(application.conversation.id, { userId: customer.userId });
  // The "new message" notice has done its job.
  await getDb().notification.updateMany({ where: { userId: customer.userId, applicationId, type: "message.received", readAt: null }, data: { readAt: new Date() } });
  return true;
}

/** Unread staff replies per conversation, for one customer. */
async function customerUnread(userId: string, conversationIds: string[]): Promise<Map<string, number>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await getDb().$queryRaw<{ id: string; n: number }[]>`
    SELECT m."conversationId" AS id, count(*)::int AS n
    FROM conversation_messages m
    LEFT JOIN conversation_read_states r ON r."conversationId" = m."conversationId" AND r."userId" = ${userId}
    WHERE m."conversationId" IN (${Prisma.join(conversationIds)})
      AND m.visibility = 'CUSTOMER' AND m."authorType" IN ('STAFF', 'SYSTEM')
      AND (r."lastReadAt" IS NULL OR m."createdAt" > r."lastReadAt")
    GROUP BY m."conversationId"`;
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Total unread staff replies across the customer's applications (for the account menu). */
export async function customerUnreadTotal(userId: string): Promise<number> {
  const conversations = await getDb().conversation.findMany({
    where: { application: { deletedAt: null, ...ownedApplications({ type: "USER", id: userId }) }, lastStaffMessageAt: { not: null } },
    select: { id: true },
  });
  const counts = await customerUnread(userId, conversations.map((c) => c.id));
  return [...counts.values()].reduce((a, b) => a + b, 0);
}

/** The customer's conversations, most recent first, with the latest visible message. */
export async function customerConversations(customer: CustomerActor) {
  const db = getDb();
  const rows = await db.conversation.findMany({
    where: { application: { deletedAt: null, ...ownedApplications({ type: "USER", id: customer.userId }) }, lastMessageAt: { not: null } },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true,
      application: { select: { id: true, reference: true, status: true, service: { select: { name: true } } } },
      messages: {
        where: { visibility: "CUSTOMER" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { id: true, body: true, authorType: true, createdAt: true, attachments: { select: { id: true } } },
      },
    },
  });
  const unread = await customerUnread(customer.userId, rows.map((r) => r.id));
  return rows
    .filter((r) => r.messages.length > 0)
    .map((r) => {
      const last = r.messages[0]!;
      return {
        applicationId: r.application.id,
        reference: r.application.reference,
        status: r.application.status,
        serviceName: r.application.service.name,
        lastMessageAt: last.createdAt,
        preview: { fromYou: last.authorType === "CUSTOMER", text: previewText(last) },
        unread: unread.get(r.id) ?? 0,
      };
    });
}

// ─── Staff ───────────────────────────────────────────────────────────────────

const PREVIEW_LENGTH = 140;

function previewText(message: { id: string; body: string; attachments: { id: string }[] }): string {
  const text = getCipher().decrypt(message.body, fieldContext("conversation_messages", "body", message.id)).replace(/\s+/g, " ").trim();
  if (!text) return message.attachments.length > 0 ? "Sent a file" : "";
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 1)}…` : text;
}

const staffConversationSelect = {
  id: true,
  status: true,
  priority: true,
  awaiting: true,
  resolvedAt: true,
  lastMessageAt: true,
  lastCustomerMessageAt: true,
  application: {
    select: {
      id: true,
      reference: true,
      status: true,
      waitingOn: true,
      applicantUserId: true,
      apiClientId: true,
      service: { select: { name: true } },
      assignedAdmin: { select: { id: true, fullName: true } },
      applicant: { select: { fullName: true, email: true, phone: true, deletedAt: true } },
      guestApplicant: { select: { fullName: true, email: true } },
      onBehalfOfName: true,
    },
  },
} satisfies Prisma.ConversationSelect;

type StaffConversationRow = Prisma.ConversationGetPayload<{ select: typeof staffConversationSelect }>;

function applicantName(app: StaffConversationRow["application"]): string {
  return app.applicant?.fullName ?? app.guestApplicant?.fullName ?? app.onBehalfOfName ?? "Applicant";
}

function toStaffConversation(row: StaffConversationRow) {
  const app = row.application;
  return {
    id: row.id,
    status: row.status,
    priority: row.priority,
    awaiting: row.awaiting,
    resolvedAt: row.resolvedAt,
    lastMessageAt: row.lastMessageAt,
    assignee: app.assignedAdmin,
    canMessageCustomer: hasCustomer(app),
    /** Why messages cannot go to the applicant, when they cannot. */
    channelNote: hasCustomer(app)
      ? null
      : app.apiClientId
        ? "This application came from a partner, who talks to the applicant. Keep internal notes here."
        : "The applicant has no SME GEAR account, so they cannot read messages here. Keep internal notes, and contact them by email or phone.",
    application: {
      id: app.id,
      reference: app.reference,
      status: app.status,
      waitingOn: app.waitingOn,
      serviceName: app.service.name,
      // Contact details only: identity numbers never appear in the inbox.
      applicant: {
        name: applicantName(app),
        email: app.applicant?.deletedAt ? null : (app.applicant?.email ?? app.guestApplicant?.email ?? null),
        phone: app.applicant?.deletedAt ? null : (app.applicant?.phone ?? null),
        hasAccount: hasCustomer(app),
      },
    },
  };
}

export type StaffConversation = ReturnType<typeof toStaffConversation>;

async function staffConversationRow(actor: StaffActor, conversationId: string) {
  return getDb().conversation.findFirst({ where: { id: conversationId, application: staffApplications(actor) }, select: staffConversationSelect });
}

/** One conversation, when this staff member may see it. */
export async function staffConversation(actor: StaffActor, conversationId: string): Promise<(StaffConversation & { whatsapp: StaffWhatsAppState | null }) | null> {
  const row = await staffConversationRow(actor, conversationId);
  if (!row) return null;
  return { ...toStaffConversation(row), whatsapp: hasCustomer(row.application) ? await whatsappForApplicant(row.application) : null };
}

/**
 * The application's conversation, created if needed, so staff can write first.
 * Needs the same access as reading it: assigned, or `conversations.read_all`.
 */
export async function openConversation(actor: StaffActor, applicationId: string): Promise<{ ok: true; conversationId: string } | { ok: false; reason: "not_found" | "forbidden" }> {
  const db = getDb();
  const application = await db.registrationApplication.findFirst({ where: { id: applicationId, deletedAt: null }, select: { id: true, assignedAdminId: true } });
  if (!application) return { ok: false, reason: "not_found" };
  if (!canSeeAll(actor) && application.assignedAdminId !== actor.adminId) return { ok: false, reason: "forbidden" };
  const conversation = await ensureConversation(db, application.id);
  return { ok: true, conversationId: conversation.id };
}

export async function staffThread(actor: StaffActor, conversationId: string, page: { before?: string; after?: string; limit?: number }) {
  const conversation = await staffConversationRow(actor, conversationId);
  if (!conversation) return null;
  return listMessages(conversation.id, { audience: "staff", ...page });
}

/** A staff reply to the applicant, or (internal) a note only staff can read. */
export async function sendStaffMessage(
  actor: StaffActor,
  conversationId: string,
  input: SendInput & { internal: boolean; whatsapp?: boolean },
): Promise<SentMessage | MessagingFailure> {
  if (!actor.permissions.has("conversations.reply")) return { ok: false, reason: "forbidden" };
  if (input.internal && !actor.permissions.has("notes.write")) return { ok: false, reason: "forbidden" };
  const row = await staffConversationRow(actor, conversationId);
  if (!row) return { ok: false, reason: "not_found" };
  if (!input.internal && !hasCustomer(row.application)) return { ok: false, reason: "no_customer" };
  let whatsappContactId: string | null = null;
  if (input.whatsapp && !input.internal) {
    // A retry of a message already stored is answered from the store, whatever WhatsApp's state now.
    const retry = input.clientKey ? await getDb().conversationMessage.count({ where: { clientKey: input.clientKey, conversationId } }) : 0;
    if (retry === 0) {
      const target = await whatsappReplyTarget(row.application);
      if (!target.ok) return { ok: false, reason: "whatsapp_unavailable", detail: target.reason };
      if (input.file && cleanMessageBody(input.body).length > CAPTION_MAX) return { ok: false, reason: "whatsapp_caption_too_long" };
      whatsappContactId = target.contactId;
    }
  }
  return deliver(row.application, { kind: "staff", adminId: actor.adminId, internal: input.internal, whatsappContactId }, input);
}

export async function markStaffRead(actor: StaffActor, conversationId: string): Promise<boolean> {
  const row = await staffConversationRow(actor, conversationId);
  if (!row) return false;
  await markRead(row.id, { adminId: actor.adminId });
  await getDb().notification.updateMany({
    where: { adminId: actor.adminId, applicationId: row.application.id, type: "staff.customer_message", readAt: null },
    data: { readAt: new Date() },
  });
  return true;
}

export type ConversationUpdate = { status?: "OPEN" | "RESOLVED"; priority?: ConversationPriority };

/** Resolves or reopens a conversation, or changes its priority. Audited. */
export async function updateConversation(
  actor: StaffActor,
  conversationId: string,
  change: ConversationUpdate,
  context: { meta?: RequestMeta; requestId?: string } = {},
): Promise<{ ok: true; conversation: StaffConversation } | { ok: false; reason: "not_found" | "forbidden" }> {
  if (!actor.permissions.has("conversations.reply")) return { ok: false, reason: "forbidden" };
  const db = getDb();
  const row = await staffConversationRow(actor, conversationId);
  if (!row) return { ok: false, reason: "not_found" };
  const current = await db.conversation.findUniqueOrThrow({ where: { id: row.id }, select: { lastCustomerMessageAt: true, lastStaffMessageAt: true } });

  const data: Prisma.ConversationUpdateInput = {};
  if (change.priority && change.priority !== row.priority) data.priority = change.priority;
  if (change.status === "RESOLVED" && row.status !== "RESOLVED") Object.assign(data, { status: "RESOLVED", resolvedAt: new Date(), awaiting: "NONE" });
  if (change.status === "OPEN" && row.status !== "OPEN") {
    const customerLast = current.lastCustomerMessageAt && (!current.lastStaffMessageAt || current.lastCustomerMessageAt > current.lastStaffMessageAt);
    Object.assign(data, { status: "OPEN", resolvedAt: null, awaiting: customerLast ? "STAFF" : current.lastStaffMessageAt ? "CUSTOMER" : "NONE" });
  }
  if (Object.keys(data).length > 0) {
    await db.$transaction(async (tx) => {
      await tx.conversation.update({ where: { id: row.id }, data });
      await recordAudit(
        {
          actorType: "ADMIN",
          actorId: actor.adminId,
          action: "conversation.updated",
          entityType: "RegistrationApplication",
          entityId: row.application.id,
          meta: context.meta,
          requestId: context.requestId,
          metadata: { reference: row.application.reference, conversationId: row.id, ...(data.status ? { status: data.status } : {}), ...(data.priority ? { priority: data.priority } : {}) },
        },
        tx,
      );
    });
  }
  const updated = await staffConversation(actor, row.id);
  return { ok: true, conversation: updated! };
}

// ─── The staff inbox ─────────────────────────────────────────────────────────


/**
 * Open conversations this staff member can see with customer messages they have not read.
 * Open only (a customer's message reopens a conversation), and filtered in the database, so the
 * list stays as small as the work in hand however much history there is.
 */
async function unreadConversationIds(actor: StaffActor): Promise<string[]> {
  const rows = await getDb().$queryRaw<{ id: string }[]>`
    SELECT c.id
    FROM conversations c
    JOIN registration_applications a ON a.id = c."applicationId" AND a."deletedAt" IS NULL
    LEFT JOIN conversation_read_states r ON r."conversationId" = c.id AND r."adminId" = ${actor.adminId}
    WHERE c.status = 'OPEN'
      AND c."lastCustomerMessageAt" IS NOT NULL
      AND (r."lastReadAt" IS NULL OR c."lastCustomerMessageAt" > r."lastReadAt")
      ${canSeeAll(actor) ? Prisma.empty : Prisma.sql`AND a."assignedAdminId" = ${actor.adminId}`}`;
  return rows.map((r) => r.id);
}

async function staffUnread(adminId: string, conversationIds: string[]): Promise<Map<string, number>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await getDb().$queryRaw<{ id: string; n: number }[]>`
    SELECT m."conversationId" AS id, count(*)::int AS n
    FROM conversation_messages m
    LEFT JOIN conversation_read_states r ON r."conversationId" = m."conversationId" AND r."adminId" = ${adminId}
    WHERE m."conversationId" IN (${Prisma.join(conversationIds)})
      AND m."authorType" = 'CUSTOMER'
      AND (r."lastReadAt" IS NULL OR m."createdAt" > r."lastReadAt")
    GROUP BY m."conversationId"`;
  return new Map(rows.map((r) => [r.id, r.n]));
}

function searchWhere(q: string): Prisma.RegistrationApplicationWhereInput {
  const contains = { contains: q, mode: "insensitive" as const };
  return {
    OR: [
      { reference: contains },
      { applicant: { OR: [{ fullName: contains }, { email: contains }] } },
      { guestApplicant: { OR: [{ fullName: contains }, { email: contains }] } },
      { onBehalfOfName: contains },
    ],
  };
}

async function viewWhere(actor: StaffActor, view: InboxView): Promise<Prisma.ConversationWhereInput> {
  switch (view) {
    case "open":
      return { status: "OPEN" };
    case "needs_reply":
      return { status: "OPEN", awaiting: "STAFF" };
    case "mine":
      return { status: "OPEN", application: { assignedAdminId: actor.adminId } };
    case "unassigned":
      return { status: "OPEN", application: { assignedAdminId: null } };
    case "unread":
      return { id: { in: await unreadConversationIds(actor) } };
    case "awaiting_customer":
      return { status: "OPEN", awaiting: "CUSTOMER" };
    case "resolved":
      return { status: "RESOLVED" };
  }
}

export async function listInbox(actor: StaffActor, filters: { view: InboxView; q?: string; page: number; pageSize: number }) {
  const db = getDb();
  const q = filters.q?.trim();
  const base = await viewWhere(actor, filters.view);
  const where: Prisma.ConversationWhereInput = {
    AND: [
      base,
      { lastMessageAt: { not: null } },
      { application: { ...staffApplications(actor), ...(q ? searchWhere(q) : {}) } },
    ],
  };
  const [total, rows] = await Promise.all([
    db.conversation.count({ where }),
    db.conversation.findMany({
      where,
      // Waiting customers first in "needs reply"; otherwise newest activity first.
      orderBy: filters.view === "needs_reply" ? [{ lastCustomerMessageAt: "asc" }, { id: "asc" }] : [{ lastMessageAt: "desc" }, { id: "desc" }],
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
      select: {
        ...staffConversationSelect,
        messages: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { id: true, body: true, authorType: true, visibility: true, createdAt: true, attachments: { select: { id: true } } },
        },
      },
    }),
  ]);
  const unread = await staffUnread(actor.adminId, rows.map((r) => r.id));
  return {
    total,
    items: rows.map(({ messages, ...row }) => {
      const last = messages[0];
      return {
        ...toStaffConversation(row),
        lastCustomerMessageAt: row.lastCustomerMessageAt,
        preview: last ? { authorType: last.authorType, internal: last.visibility === "INTERNAL", text: previewText(last) } : null,
        unread: unread.get(row.id) ?? 0,
      };
    }),
  };
}

/** Counts for the inbox tabs and the navigation badge. */
export async function inboxCounts(actor: StaffActor): Promise<{ needsReply: number; unread: number; mineNeedsReply: number }> {
  const db = getDb();
  const visible = { lastMessageAt: { not: null }, application: staffApplications(actor) } satisfies Prisma.ConversationWhereInput;
  const [needsReply, unreadIds, mineNeedsReply] = await Promise.all([
    db.conversation.count({ where: { ...visible, status: "OPEN", awaiting: "STAFF" } }),
    unreadConversationIds(actor),
    db.conversation.count({ where: { lastMessageAt: { not: null }, status: "OPEN", awaiting: "STAFF", application: { deletedAt: null, assignedAdminId: actor.adminId } } }),
  ]);
  return { needsReply, unread: unreadIds.length, mineNeedsReply };
}

// ─── Attachments ─────────────────────────────────────────────────────────────

export type AttachmentViewer = { kind: "customer"; userId: string } | { kind: "staff"; actor: StaffActor };

/**
 * The stored file of an attachment the viewer may see: customers only on messages
 * visible to them in their own applications; staff on conversations they can open.
 */
export async function findAttachment(viewer: AttachmentViewer, attachmentId: string) {
  const application =
    viewer.kind === "customer" ? { deletedAt: null, ...ownedApplications({ type: "USER", id: viewer.userId }) } : staffApplications(viewer.actor);
  return getDb().messageAttachment.findFirst({
    where: {
      id: attachmentId,
      upload: { status: "ATTACHED", deletedAt: null },
      message: { ...(viewer.kind === "customer" ? { visibility: "CUSTOMER" as const } : {}), conversation: { application } },
    },
    select: {
      id: true,
      message: { select: { conversation: { select: { applicationId: true } } } },
      upload: { select: { cloudinaryPublicId: true, resourceType: true, format: true } },
    },
  });
}
