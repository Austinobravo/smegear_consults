import "server-only";

import type { MessageChannel, MessageVisibility, Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { uuidv7 } from "@/modules/registrations/ids";

import { decodeCursor, encodeCursor, MESSAGE_MAX_LENGTH, PAGE_MAX } from "./cursor";

/**
 * The conversation data layer: one thread per application, whatever channel each
 * message used. Bodies are encrypted at rest with the row id bound in. Internal notes
 * (visibility INTERNAL) are filtered out of every customer read here, and the database
 * refuses a customer-authored note or a delivered note (CHECK constraints).
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

export { decodeCursor, encodeCursor, MESSAGE_MAX_LENGTH, PAGE_MAX };

const bodyContext = (messageId: string) => fieldContext("conversation_messages", "body", messageId);

export class MessageTooLong extends Error {}
export class MessageEmpty extends Error {}

/** The application's conversation, created on first use with the application's assignee. */
export async function ensureConversation(db: Client, applicationId: string): Promise<{ id: string }> {
  const app = await db.registrationApplication.findUniqueOrThrow({ where: { id: applicationId }, select: { assignedAdminId: true } });
  return db.conversation.upsert({
    where: { applicationId },
    create: { applicationId, assignedAdminId: app.assignedAdminId },
    update: {},
    select: { id: true },
  });
}

export type MessageAuthorInput = { type: "CUSTOMER"; userId: string | null } | { type: "STAFF"; adminId: string } | { type: "SYSTEM" };

export type AppendMessageInput = {
  conversationId: string;
  channel: MessageChannel;
  author: MessageAuthorInput;
  visibility?: MessageVisibility;
  body: string;
  /** The sender's idempotency key: the same key in the same conversation stores one message. */
  clientKey?: string | null;
  deliveryStatus?: Prisma.ConversationMessageCreateInput["deliveryStatus"];
  providerMessageId?: string | null;
  /** A message that carries a file may have no text. */
  hasAttachment?: boolean;
};

export type AppendedMessage = { id: string; createdAt: Date; duplicate: boolean };

/** Plain text only: line endings normalised, control characters removed, trimmed. */
export function cleanMessageBody(body: string): string {
  return body
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

/**
 * Stores a message and updates the conversation's activity times, inside the caller's
 * transaction. A repeated client key returns the stored message instead (duplicate: true).
 */
export async function appendMessage(db: Client, input: AppendMessageInput): Promise<AppendedMessage> {
  const text = cleanMessageBody(input.body);
  if (!text && !input.hasAttachment) throw new MessageEmpty();
  if (text.length > MESSAGE_MAX_LENGTH) throw new MessageTooLong();
  const visibility = input.visibility ?? "CUSTOMER";

  if (input.clientKey) {
    const existing = await db.conversationMessage.findUnique({
      where: { conversationId_clientKey: { conversationId: input.conversationId, clientKey: input.clientKey } },
      select: { id: true, createdAt: true },
    });
    if (existing) return { ...existing, duplicate: true };
  }

  const id = uuidv7();
  const now = new Date();
  // ON CONFLICT DO NOTHING: a concurrent send with the same key does not abort the transaction.
  const { count } = await db.conversationMessage.createMany({
    data: [
      {
        id,
        conversationId: input.conversationId,
        channel: input.channel,
        authorType: input.author.type,
        authorUserId: input.author.type === "CUSTOMER" ? input.author.userId : null,
        authorAdminId: input.author.type === "STAFF" ? input.author.adminId : null,
        visibility,
        body: getCipher().encrypt(text, bodyContext(id)),
        deliveryStatus: input.deliveryStatus ?? null,
        providerMessageId: input.providerMessageId ?? null,
        clientKey: input.clientKey ?? null,
        createdAt: now,
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0 && input.clientKey) {
    const existing = await db.conversationMessage.findUniqueOrThrow({
      where: { conversationId_clientKey: { conversationId: input.conversationId, clientKey: input.clientKey } },
      select: { id: true, createdAt: true },
    });
    return { ...existing, duplicate: true };
  }

  const fromCustomer = input.author.type === "CUSTOMER";
  const toCustomer = input.author.type === "STAFF" && visibility === "CUSTOMER";
  await db.conversation.update({
    where: { id: input.conversationId },
    data: {
      lastMessageAt: now,
      ...(fromCustomer ? { lastCustomerMessageAt: now, status: "OPEN", resolvedAt: null, awaiting: "STAFF" } : {}),
      ...(toCustomer ? { lastStaffMessageAt: now, awaiting: "CUSTOMER" } : {}),
    },
  });
  return { id, createdAt: now, duplicate: false };
}

// ─── Reading ─────────────────────────────────────────────────────────────────

export type Audience = "customer" | "staff";

export type AttachmentView = { id: string; filename: string; bytes: number; mime: string };

export type MessageView = {
  id: string;
  channel: MessageChannel;
  authorType: "CUSTOMER" | "STAFF" | "SYSTEM";
  /** Staff see full names; customers see the staff member's first name only. */
  authorName: string | null;
  internal: boolean;
  body: string;
  deliveryStatus: string | null;
  attachments: AttachmentView[];
  createdAt: Date;
};

const messageSelect = {
  id: true,
  channel: true,
  authorType: true,
  visibility: true,
  body: true,
  deliveryStatus: true,
  createdAt: true,
  authorUser: { select: { fullName: true } },
  authorAdmin: { select: { fullName: true } },
  attachments: {
    where: { upload: { status: "ATTACHED", deletedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, upload: { select: { originalFilename: true, bytes: true, detectedMime: true } } },
  },
} satisfies Prisma.ConversationMessageSelect;

function toView(row: Prisma.ConversationMessageGetPayload<{ select: typeof messageSelect }>, audience: Audience): MessageView {
  const staffName = row.authorAdmin?.fullName ?? null;
  return {
    id: row.id,
    channel: row.channel,
    authorType: row.authorType,
    authorName:
      row.authorType === "STAFF"
        ? audience === "staff"
          ? staffName
          : (staffName?.split(/\s+/)[0] ?? null)
        : row.authorType === "CUSTOMER"
          ? (row.authorUser?.fullName ?? null)
          : null,
    internal: row.visibility === "INTERNAL",
    body: getCipher().decrypt(row.body, bodyContext(row.id)),
    deliveryStatus: row.deliveryStatus,
    attachments: row.attachments.map((a) => ({ id: a.id, filename: a.upload.originalFilename, bytes: a.upload.bytes, mime: a.upload.detectedMime })),
    createdAt: row.createdAt,
  };
}

/** One message, if the audience may see it (customers never see notes). */
export async function getMessage(messageId: string, audience: Audience): Promise<MessageView | null> {
  const row = await getDb().conversationMessage.findFirst({
    where: { id: messageId, ...(audience === "customer" ? { visibility: "CUSTOMER" as const } : {}) },
    select: messageSelect,
  });
  return row ? toView(row, audience) : null;
}

/**
 * One page of a conversation, newest first. `before` continues to older messages from a
 * page's `nextCursor`; `after` returns only messages newer than `latestCursor` (for polling).
 * Customers never receive internal notes.
 */
export async function listMessages(
  conversationId: string,
  { audience, before, after, limit = 30 }: { audience: Audience; before?: string; after?: string; limit?: number },
): Promise<{ messages: MessageView[]; nextCursor: string | null; latestCursor: string | null }> {
  const take = Math.min(Math.max(limit, 1), PAGE_MAX);
  const older = before ? decodeCursor(before) : null;
  const newer = after ? decodeCursor(after) : null;
  const rows = await getDb().conversationMessage.findMany({
    where: {
      conversationId,
      ...(audience === "customer" ? { visibility: "CUSTOMER" as const } : {}),
      ...(older ? { OR: [{ createdAt: { lt: older.createdAt } }, { createdAt: older.createdAt, id: { lt: older.id } }] } : {}),
      ...(newer ? { OR: [{ createdAt: { gt: newer.createdAt } }, { createdAt: newer.createdAt, id: { gt: newer.id } }] } : {}),
    },
    // Polling reads forwards from the cursor so a burst of new messages is never cut in the middle.
    orderBy: newer ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    select: messageSelect,
  });
  const page = rows.slice(0, take);
  if (newer) page.reverse();
  const messages = page.map((row) => toView(row, audience));
  const newest = messages[0];
  const oldest = messages.at(-1);
  return {
    messages,
    // Older pages exist only when reading backwards and more rows were found.
    nextCursor: !newer && rows.length > take && oldest ? encodeCursor(oldest) : null,
    latestCursor: newest ? encodeCursor(newest) : (after ?? null),
  };
}

export type Participant = { userId: string } | { adminId: string };

/** Records that a participant has read the conversation up to `at`. Never moves backwards. */
export async function markRead(conversationId: string, participant: Participant, at = new Date()): Promise<void> {
  const db = getDb();
  const where =
    "userId" in participant
      ? { conversationId_userId: { conversationId, userId: participant.userId } }
      : { conversationId_adminId: { conversationId, adminId: participant.adminId } };
  const current = await db.conversationReadState.findUnique({ where, select: { lastReadAt: true } });
  if (current && current.lastReadAt >= at) return;
  await db.conversationReadState.upsert({ where, create: { conversationId, ...participant, lastReadAt: at }, update: { lastReadAt: at } });
}

/**
 * Messages the participant has not read: written by the other side and visible to them.
 * Staff count customer messages only (colleagues' notes are not "unread mail").
 */
export async function unreadCount(conversationId: string, participant: Participant): Promise<number> {
  const db = getDb();
  const state = await db.conversationReadState.findFirst({ where: { conversationId, ...participant }, select: { lastReadAt: true } });
  const since = state ? { createdAt: { gt: state.lastReadAt } } : {};
  return db.conversationMessage.count({
    where:
      "userId" in participant
        ? { conversationId, ...since, visibility: "CUSTOMER", authorType: { in: ["STAFF", "SYSTEM"] } }
        : { conversationId, ...since, authorType: "CUSTOMER" },
  });
}
