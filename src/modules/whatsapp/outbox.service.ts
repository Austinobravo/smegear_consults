import "server-only";

import type { DeliveryStatus, Prisma, WhatsAppMessageKind } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { fieldContext, getCipher } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getDocumentStorage } from "@/lib/storage";
import { getWhatsAppProvider, type WhatsAppProvider, WhatsAppProviderError } from "@/lib/whatsapp/provider";
import { replaceableBy } from "@/lib/whatsapp/payload";
import { recordAudit } from "@/modules/audit/audit.service";
import { uuidv7 } from "@/modules/registrations/ids";

import { contactPhone, isWindowOpen } from "./contacts.service";
import { maskPhone, toWaDigits } from "./phone";
import { isManagementPurpose, templateParams, type TemplatePurpose, type TemplateValues } from "./template-rules";

/**
 * The WhatsApp send queue. Rows are written by the code that decides to send (usually inside
 * its transaction) and sent afterwards by `processWhatsAppOutbox`, never inside a transaction.
 * A send that the provider accepts is ACCEPTED, nothing more: SENT, DELIVERED and READ come
 * only from Meta's status webhooks.
 *
 * Checked again at send time, because things change while a message waits: the customer may
 * have opted out, the 24-hour window may have closed, the template may have been withdrawn.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

export const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 240] as const;
export const MAX_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1;
/** A message due for this long without being sent is old news: it is cancelled, not sent late. */
export const EXPIRE_AFTER_HOURS = 48;
export const STALE_CLAIM_MINUTES = 10;
/** Meta's caption limit for photos and documents. */
export const CAPTION_MAX = 1024;

const contentContext = (id: string) => fieldContext("whatsapp_messages", "content", id);
export const encryptContent = (id: string, value: unknown) => getCipher().encrypt(JSON.stringify(value), contentContext(id));
export function decryptContent<T>(row: { id: string; content: string | null }): T | null {
  if (!row.content) return null;
  try {
    return JSON.parse(getCipher().decrypt(row.content, contentContext(row.id))) as T;
  } catch {
    return null;
  }
}

/** A notification template, once per dedupe key however often it is queued. */
export async function queueTemplateMessage(
  db: Client,
  input: { contactId: string; applicationId: string | null; purpose: TemplatePurpose; values: TemplateValues; dedupeKey: string },
): Promise<void> {
  const id = uuidv7();
  await db.whatsAppMessage.createMany({
    data: [
      {
        id,
        direction: "OUTBOUND",
        kind: "TEMPLATE",
        contactId: input.contactId,
        applicationId: input.applicationId,
        purpose: input.purpose,
        content: encryptContent(id, input.values),
        status: "QUEUED",
        nextAttemptAt: new Date(),
        dedupeKey: input.dedupeKey,
      },
    ],
    skipDuplicates: true,
  });
}

/** The WhatsApp copy of a staff reply; its text and file are read from the conversation message when sent. */
export async function queueConversationMessage(
  db: Client,
  input: { contactId: string; applicationId: string; conversationMessageId: string; kind: WhatsAppMessageKind },
): Promise<void> {
  await db.whatsAppMessage.create({
    data: {
      direction: "OUTBOUND",
      kind: input.kind,
      contactId: input.contactId,
      applicationId: input.applicationId,
      conversationMessageId: input.conversationMessageId,
      status: "QUEUED",
      nextAttemptAt: new Date(),
      dedupeKey: `message:${input.conversationMessageId}`,
    },
  });
}

/**
 * An automatic reply to something the customer just sent (connection result, STOP, START).
 * It is inside the window by definition. `system.opt_out` is the one message sent after STOP:
 * the confirmation.
 */
export async function queueSystemReply(db: Client, input: { contactId: string; text: string; purpose: "system.link" | "system.opt_out" | "system.opt_in"; dedupeKey: string }) {
  const id = uuidv7();
  await db.whatsAppMessage.createMany({
    data: [
      {
        id,
        direction: "OUTBOUND",
        kind: "TEXT",
        contactId: input.contactId,
        purpose: input.purpose,
        content: encryptContent(id, { text: input.text }),
        status: "QUEUED",
        nextAttemptAt: new Date(),
        dedupeKey: input.dedupeKey,
      },
    ],
    skipDuplicates: true,
  });
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export type WhatsAppSummary = { claimed: number; accepted: number; retrying: number; failed: number; cancelled: number; skipped?: "not_configured" };

class Stop extends Error {
  constructor(
    public readonly status: "FAILED" | "CANCELLED",
    public readonly code: string,
  ) {
    super(code);
  }
}

/** Template purposes that announce an application's status. */
const STATUS_PURPOSES: ReadonlySet<string> = new Set(
  ["submitted", "resubmitted", "under_review", "action_required", "approved", "rejected", "completed", "cancelled"].map((s) => `application.${s}`),
);

const sendSelect = {
  id: true,
  kind: true,
  purpose: true,
  content: true,
  nextAttemptAt: true,
  conversationMessageId: true,
  applicationId: true,
  createdAt: true,
  application: { select: { applicantUserId: true } },
  contact: { select: { id: true, phone: true, userId: true, verifiedAt: true, optedOutAt: true, lastInboundAt: true, management: { select: { active: true, phoneVerifiedAt: true } } } },
  conversationMessage: {
    select: {
      id: true,
      body: true,
      attachments: { take: 1, select: { upload: { select: { cloudinaryPublicId: true, resourceType: true, format: true, originalFilename: true, status: true } } } },
    },
  },
} satisfies Prisma.WhatsAppMessageSelect;
type SendRow = Prisma.WhatsAppMessageGetPayload<{ select: typeof sendSelect }>;

async function sendOne(provider: WhatsAppProvider, row: SendRow, now: Date): Promise<{ providerMessageId: string; templateId: string | null }> {
  // Due for more than two days (WhatsApp was off, or the queue stalled): too late to be useful.
  if (row.nextAttemptAt && row.nextAttemptAt.getTime() < now.getTime() - EXPIRE_AFTER_HOURS * 3_600_000) throw new Stop("CANCELLED", "expired");
  const contact = row.contact;
  const system = row.purpose?.startsWith("system.") ?? false;
  if (contact.optedOutAt && row.purpose !== "system.opt_out") throw new Stop("CANCELLED", "opted_out");
  // Management alerts only to an active recipient's confirmed number; everything else to customers'
  // own numbers; automatic replies may go to anyone who just wrote to us.
  if (row.purpose && isManagementPurpose(row.purpose)) {
    if (!contact.management?.active || !contact.management.phoneVerifiedAt) throw new Stop("CANCELLED", "not_connected");
  } else if (!system && (!contact.userId || !contact.verifiedAt)) throw new Stop("CANCELLED", "not_connected");
  // About an application: only to its applicant's number. A number that moved to another account
  // since this was queued (or a staff retry later) never carries one applicant's news to another.
  else if (!system && row.application && row.application.applicantUserId !== contact.userId) throw new Stop("CANCELLED", "not_applicant");
  const to = toWaDigits(contactPhone(contact));

  if (row.kind === "TEMPLATE") {
    const db = getDb();
    // A status update retried after a later one went out would tell the applicant something
    // already out of date ("under review" after "approved"): it is dropped instead.
    if (row.applicationId && row.purpose && STATUS_PURPOSES.has(row.purpose)) {
      const newer = await db.whatsAppMessage.count({
        where: {
          applicationId: row.applicationId,
          direction: "OUTBOUND",
          purpose: { in: [...STATUS_PURPOSES] },
          createdAt: { gt: row.createdAt },
          status: { in: ["ACCEPTED", "SENT", "DELIVERED", "READ"] },
        },
      });
      if (newer > 0) throw new Stop("CANCELLED", "outdated");
    }
    const template = row.purpose ? await db.whatsAppTemplate.findFirst({ where: { purpose: row.purpose, status: "ACTIVE" }, select: { id: true, name: true, language: true, body: true } }) : null;
    if (!template) throw new Stop("FAILED", "template_unavailable");
    const values = decryptContent<TemplateValues>(row);
    const params = values ? templateParams(template.body, values, row.purpose) : null;
    if (!params) throw new Stop("FAILED", "template_invalid");
    const sent = await provider.sendTemplate(to, { name: template.name, language: template.language, params });
    return { providerMessageId: sent.providerMessageId, templateId: template.id };
  }

  // Free-form messages: only inside the customer-service window.
  if (!isWindowOpen(contact, now)) throw new Stop("FAILED", "window_closed");
  if (system) {
    const text = decryptContent<{ text: string }>(row)?.text;
    if (!text) throw new Stop("FAILED", "invalid_content");
    return { providerMessageId: (await provider.sendText(to, text)).providerMessageId, templateId: null };
  }
  const message = row.conversationMessage;
  if (!message) throw new Stop("CANCELLED", "message_deleted");
  const text = getCipher().decrypt(message.body, fieldContext("conversation_messages", "body", message.id));
  const upload = message.attachments[0]?.upload;
  if (upload && upload.status === "ATTACHED") {
    const storage = getDocumentStorage();
    if (!storage) throw new Stop("FAILED", "storage_unavailable");
    // Meta fetches the file at once; the link lasts a few minutes.
    const link = storage.signedUrl(
      { publicId: upload.cloudinaryPublicId, resourceType: upload.resourceType, format: upload.format },
      { expiresAt: new Date(now.getTime() + getEnv().SIGNED_URL_TTL_SECONDS * 1000) },
    );
    const sent = await provider.sendMedia(to, {
      kind: upload.resourceType === "IMAGE" ? "image" : "document",
      link,
      filename: upload.originalFilename,
      caption: text ? text.slice(0, CAPTION_MAX) : undefined,
    });
    return { providerMessageId: sent.providerMessageId, templateId: null };
  }
  if (!text) throw new Stop("CANCELLED", "empty");
  return { providerMessageId: (await provider.sendText(to, text)).providerMessageId, templateId: null };
}

/** Keeps the conversation message's delivery state in step with its WhatsApp copy. */
async function mirror(db: Client, conversationMessageId: string | null, data: { deliveryStatus: DeliveryStatus; providerMessageId?: string; failureCode?: string | null }) {
  if (!conversationMessageId) return;
  await db.conversationMessage.update({ where: { id: conversationMessageId }, data });
}

/**
 * Sends due messages. Each row is claimed with a conditional update, so workers never send the
 * same row twice. A claim that went stale (the worker died mid-send) is not retried blindly:
 * the message may have gone, so it is marked failed for staff to retry if it did not.
 */
export async function processWhatsAppOutbox({ limit = 25, now = new Date(), deadline }: { limit?: number; now?: Date; deadline?: number } = {}): Promise<WhatsAppSummary> {
  const summary: WhatsAppSummary = { claimed: 0, accepted: 0, retrying: 0, failed: 0, cancelled: 0 };
  const provider = getWhatsAppProvider();
  if (!provider) return { ...summary, skipped: "not_configured" };
  const db = getDb();

  const stale = await db.whatsAppMessage.findMany({
    where: { direction: "OUTBOUND", status: "PROCESSING", lockedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MINUTES * 60_000) } },
    select: { id: true, conversationMessageId: true },
    take: limit,
  });
  for (const row of stale) {
    const { count } = await db.whatsAppMessage.updateMany({ where: { id: row.id, status: "PROCESSING" }, data: { status: "FAILED", failureCode: "interrupted", failedAt: now, lockedAt: null } });
    if (count) await mirror(db, row.conversationMessageId, { deliveryStatus: "FAILED", failureCode: "interrupted" });
  }

  const candidates = await db.whatsAppMessage.findMany({
    where: { direction: "OUTBOUND", status: "QUEUED", nextAttemptAt: { lte: now } },
    select: { id: true, attempts: true },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
  });

  for (const candidate of candidates) {
    if (deadline !== undefined && Date.now() > deadline) break;
    const { count } = await db.whatsAppMessage.updateMany({
      where: { id: candidate.id, status: "QUEUED", attempts: candidate.attempts },
      data: { status: "PROCESSING", lockedAt: now, attempts: { increment: 1 } },
    });
    if (count === 0) continue;
    summary.claimed++;
    const attempt = candidate.attempts + 1;
    const row = await db.whatsAppMessage.findUnique({ where: { id: candidate.id }, select: sendSelect });
    if (!row) continue;
    const mine = { id: candidate.id, status: "PROCESSING" as const };

    try {
      const sent = await sendOne(provider, row, now);
      await db.whatsAppMessage.updateMany({
        where: mine,
        data: { status: "ACCEPTED", providerMessageId: sent.providerMessageId, templateId: sent.templateId, failureCode: null, lockedAt: null, nextAttemptAt: null },
      });
      // Conditional: a fast "sent" status from the webhook may already have moved it on.
      if (row.conversationMessageId) {
        await db.conversationMessage.updateMany({
          where: { id: row.conversationMessageId, OR: [{ deliveryStatus: null }, { deliveryStatus: { in: replaceableBy("ACCEPTED") } }] },
          data: { deliveryStatus: "ACCEPTED", providerMessageId: sent.providerMessageId, failureCode: null },
        });
      }
      log.info("whatsapp.accepted", { whatsappMessageId: row.id, kind: row.kind, purpose: row.purpose, attempt });
      summary.accepted++;
    } catch (error) {
      if (error instanceof Stop) {
        await db.whatsAppMessage.updateMany({ where: mine, data: { status: error.status, failureCode: error.code, lockedAt: null, nextAttemptAt: null, ...(error.status === "FAILED" ? { failedAt: now } : {}) } });
        await mirror(db, row.conversationMessageId, { deliveryStatus: error.status, failureCode: error.code });
        log.warn("whatsapp.not_sent", { whatsappMessageId: row.id, purpose: row.purpose, status: error.status, code: error.code });
        if (error.status === "FAILED") summary.failed++;
        else summary.cancelled++;
        continue;
      }
      const failure = error instanceof WhatsAppProviderError ? error : new WhatsAppProviderError("unexpected_error", true);
      // After a timeout, or an answer we could not read, Meta may well have accepted the message:
      // sending again could duplicate it, so it is marked failed for staff to check and retry.
      const uncertain = failure.code === "timeout" || failure.code === "unexpected_response";
      const giveUp = uncertain || !failure.retryable || attempt >= MAX_ATTEMPTS;
      const delay = RETRY_BACKOFF_MINUTES[Math.min(attempt - 1, RETRY_BACKOFF_MINUTES.length - 1)]!;
      // Meta's template errors mean the template itself was refused.
      const final: DeliveryStatus = failure.code === "template_error" ? "REJECTED" : "FAILED";
      await db.whatsAppMessage.updateMany({
        where: mine,
        data: giveUp
          ? { status: final, failureCode: failure.code, failedAt: now, lockedAt: null, nextAttemptAt: null }
          : { status: "QUEUED", failureCode: failure.code, lockedAt: null, nextAttemptAt: new Date(now.getTime() + delay * 60_000) },
      });
      if (giveUp) await mirror(db, row.conversationMessageId, { deliveryStatus: final, failureCode: failure.code });
      log.warn("whatsapp.attempt_failed", { whatsappMessageId: row.id, purpose: row.purpose, attempt, code: failure.code, providerCode: failure.providerCode ?? null, gaveUp: giveUp });
      if (giveUp) summary.failed++;
      else summary.retrying++;
    }
  }
  return summary;
}

// ─── Staff view ──────────────────────────────────────────────────────────────

/** Puts a failed or cancelled message back in the queue with fresh attempts. Audited. */
export async function retryWhatsAppMessage(
  id: string,
  adminId: string,
  context: { meta?: RequestMeta; requestId?: string } = {},
): Promise<"retried" | "not_found" | "not_retryable"> {
  const db = getDb();
  const row = await db.whatsAppMessage.findFirst({ where: { id, direction: "OUTBOUND" }, select: { id: true, status: true, conversationMessageId: true } });
  if (!row) return "not_found";
  if (row.status !== "FAILED" && row.status !== "REJECTED" && row.status !== "CANCELLED") return "not_retryable";
  return db.$transaction(async (tx) => {
    const { count } = await tx.whatsAppMessage.updateMany({
      where: { id, status: row.status },
      data: { status: "QUEUED", attempts: 0, nextAttemptAt: new Date(), failureCode: null, failedAt: null },
    });
    if (count === 0) return "not_retryable" as const;
    await mirror(tx, row.conversationMessageId, { deliveryStatus: "QUEUED", failureCode: null });
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.message_retried", entityType: "WhatsAppMessage", entityId: id, meta: context.meta, requestId: context.requestId }, tx);
    return "retried" as const;
  });
}

export type WhatsAppDelivery = {
  id: string;
  kind: WhatsAppMessageKind;
  purpose: string | null;
  to: string;
  reference: string | null;
  status: DeliveryStatus;
  failureCode: string | null;
  attempts: number;
  createdAt: Date;
};

export async function listWhatsAppDeliveries({ page, pageSize, status }: { page: number; pageSize: number; status?: DeliveryStatus }) {
  const db = getDb();
  const where: Prisma.WhatsAppMessageWhereInput = { direction: "OUTBOUND", ...(status ? { status } : {}) };
  const [rows, total, grouped] = await Promise.all([
    db.whatsAppMessage.findMany({
      where,
      select: {
        id: true,
        kind: true,
        purpose: true,
        status: true,
        failureCode: true,
        attempts: true,
        createdAt: true,
        application: { select: { reference: true } },
        contact: { select: { id: true, phone: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
    }),
    db.whatsAppMessage.count({ where }),
    db.whatsAppMessage.groupBy({ by: ["status"], where: { direction: "OUTBOUND" }, _count: { _all: true } }),
  ]);
  const counts: Partial<Record<DeliveryStatus, number>> = {};
  for (const group of grouped) if (group.status) counts[group.status] = group._count._all;
  const items: WhatsAppDelivery[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    purpose: row.purpose,
    to: maskPhone(contactPhone(row.contact)),
    reference: row.application?.reference ?? null,
    status: row.status!,
    failureCode: row.failureCode,
    attempts: row.attempts,
    createdAt: row.createdAt,
  }));
  return { items, counts, meta: pageMeta(page, pageSize, total) };
}
