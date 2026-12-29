import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { Prisma, type WhatsAppMessageKind } from "@/generated/prisma/client";
import { fieldContext, getCipher } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { getDocumentStorage } from "@/lib/storage";
import { advances, type InboundMessage, mapStatus, parseWebhook, replaceableBy, type StatusUpdate } from "@/lib/whatsapp/payload";
import { getWhatsAppProvider, WhatsAppProviderError } from "@/lib/whatsapp/provider";
import { appendMessage, ensureConversation, MESSAGE_MAX_LENGTH } from "@/modules/conversations/conversations.service";
import { publishEvent } from "@/modules/events/events.service";
import { ownedApplications } from "@/modules/registrations/actor";
import { uuidv7 } from "@/modules/registrations/ids";
import { checkFile } from "@/modules/uploads/file-check";
import { DOCUMENT_KINDS } from "@/registration-engine/uploads";

import { parseManagementAttempt, redeemManagementCode } from "@/modules/management/recipients.service";

import { type ContactRow, findOrCreateContact, optIn, optOut, parseLinkAttempt, phoneIndex, redeemLinkCode } from "./contacts.service";
import { encryptContent, queueSystemReply } from "./outbox.service";
import { toE164 } from "./phone";

/**
 * Meta's webhook deliveries. The route checks the signature and stores the raw delivery
 * (`storeWebhook`); this module handles stored deliveries afterwards, so Meta gets its 200 at
 * once and a failure here is retried instead of lost.
 *
 * Handled once: a delivery is stored once (by body hash), each incoming message once (by
 * Meta's message id), and statuses only ever move a message forward. Nothing in a payload is
 * trusted to name a customer or application: senders are matched by number, and a number
 * leads to an account only if its holder connected it with a code.
 */

export const MAX_EVENT_ATTEMPTS = 6;
/** Tries a status for an unknown message gets before it is set aside (about 20 minutes with the backoff). */
const UNKNOWN_STATUS_ATTEMPTS = 4;
const BACKOFF_MINUTES = [1, 5, 15, 60, 240];
const STALE_MINUTES = 10;
/** Unmatched files wait this long for staff to link them, then the upload cleanup removes them. */
const UNMATCHED_FILE_DAYS = 30;
export const WEBHOOK_RETENTION_DAYS = 30;

const payloadContext = (id: string) => fieldContext("whatsapp_webhook_events", "payload", id);

/** Stores a verified delivery. A repeat of the same body (Meta retries) is recognised and not stored twice. */
export async function storeWebhook(rawBody: Uint8Array): Promise<{ id: string; duplicate: boolean }> {
  const db = getDb();
  const bodyHash = createHash("sha256").update(rawBody).digest("hex");
  const id = uuidv7();
  const { count } = await db.whatsAppWebhookEvent.createMany({
    data: [{ id, bodyHash, payload: getCipher().encrypt(Buffer.from(rawBody).toString("utf8"), payloadContext(id)) }],
    skipDuplicates: true,
  });
  if (count === 1) return { id, duplicate: false };
  const existing = await db.whatsAppWebhookEvent.findUniqueOrThrow({ where: { bodyHash }, select: { id: true } });
  return { id: existing.id, duplicate: true };
}

class RetryLater extends Error {}

export type WebhookSummary = { claimed: number; processed: number; retrying: number; dead: number };

/** Handles stored deliveries that are due. Safe to run from several workers at once. */
export async function processWebhookEvents({ limit = 25, now = new Date(), deadline }: { limit?: number; now?: Date; deadline?: number } = {}): Promise<WebhookSummary> {
  const db = getDb();
  const worker = randomUUID();
  const summary: WebhookSummary = { claimed: 0, processed: 0, retrying: 0, dead: 0 };
  const candidates = await db.whatsAppWebhookEvent.findMany({
    where: {
      OR: [
        { status: { in: ["PENDING", "FAILED"] }, nextAttemptAt: { lte: now } },
        { status: "PROCESSING", lockedAt: { lt: new Date(now.getTime() - STALE_MINUTES * 60_000) } },
      ],
    },
    select: { id: true, status: true, attempts: true },
    orderBy: { receivedAt: "asc" },
    take: limit,
  });

  for (const candidate of candidates) {
    if (deadline !== undefined && Date.now() > deadline) break;
    const { count } = await db.whatsAppWebhookEvent.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: "PROCESSING", lockedAt: now, lockedBy: worker, attempts: { increment: 1 } },
    });
    if (count === 0) continue;
    summary.claimed++;
    const attempt = candidate.attempts + 1;
    const mine = { id: candidate.id, lockedBy: worker };
    // A claim that went stale means the worker died handling it. Past the limit it stops here,
    // so one delivery that kills its worker cannot hold the front of the queue for ever.
    if (candidate.status === "PROCESSING" && attempt > MAX_EVENT_ATTEMPTS) {
      await db.whatsAppWebhookEvent.updateMany({ where: mine, data: { status: "DEAD", lastError: "INTERRUPTED", lockedAt: null, lockedBy: null } });
      log.warn("whatsapp.webhook_failed", { webhookEventId: candidate.id, attempt, code: "INTERRUPTED", gaveUp: true });
      summary.dead++;
      continue;
    }
    const row = await db.whatsAppWebhookEvent.findUniqueOrThrow({ where: { id: candidate.id }, select: { id: true, payload: true } });

    let outcome: "done" | "malformed" | Error;
    try {
      outcome = await handleDelivery(getCipher().decrypt(row.payload, payloadContext(row.id)), now);
    } catch (error) {
      outcome = error instanceof Error ? error : new Error("unknown");
    }

    // Statuses for a message we never stored (sent elsewhere, or its send was interrupted) are
    // given a few tries for the send to catch up, then set aside rather than failed.
    const unknownOnly = outcome instanceof RetryLater && attempt >= UNKNOWN_STATUS_ATTEMPTS;
    if (outcome === "done" || unknownOnly) {
      await db.whatsAppWebhookEvent.updateMany({ where: mine, data: { status: "DONE", processedAt: new Date(), lastError: unknownOnly ? "UNKNOWN_MESSAGE" : null, lockedAt: null, lockedBy: null } });
      summary.processed++;
      continue;
    }
    const code = outcome === "malformed" ? "MALFORMED" : outcome instanceof RetryLater ? "UNKNOWN_MESSAGE" : outcome.name;
    const giveUp = outcome === "malformed" || attempt >= MAX_EVENT_ATTEMPTS;
    const delay = BACKOFF_MINUTES[Math.min(attempt - 1, BACKOFF_MINUTES.length - 1)]!;
    await db.whatsAppWebhookEvent.updateMany({
      where: mine,
      data: { status: giveUp ? "DEAD" : "FAILED", lastError: code, nextAttemptAt: new Date(now.getTime() + delay * 60_000), lockedAt: null, lockedBy: null },
    });
    log.warn("whatsapp.webhook_failed", { webhookEventId: row.id, attempt, code, gaveUp: giveUp });
    if (giveUp) summary.dead++;
    else summary.retrying++;
  }
  return summary;
}

async function handleDelivery(raw: string, now: Date): Promise<"done" | "malformed"> {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return "malformed";
  }
  const parsed = parseWebhook(body);
  if (!parsed.ok) return "malformed";
  const env = getEnv();
  let unknownStatus = false;
  for (const change of parsed.changes) {
    // Another number on the same business account is not ours to handle.
    if (env.WHATSAPP_MODE === "live" && env.WHATSAPP_PHONE_NUMBER_ID && change.phoneNumberId !== env.WHATSAPP_PHONE_NUMBER_ID) {
      log.warn("whatsapp.webhook_other_number", { messages: change.messages.length, statuses: change.statuses.length });
      continue;
    }
    if (change.skipped > 0) log.warn("whatsapp.webhook_items_skipped", { count: change.skipped });
    for (const message of change.messages) await handleInbound(message, change.profiles.get(message.from) ?? null, now);
    for (const status of change.statuses) if (!(await handleStatus(status))) unknownStatus = true;
  }
  // A status can arrive before the send that produced it has saved Meta's id: try again shortly.
  if (unknownStatus) throw new RetryLater("status for a message not stored yet");
  return "done";
}

// ─── Statuses ────────────────────────────────────────────────────────────────

/** Applies one status. False when the message is not known (yet). */
async function handleStatus(update: StatusUpdate): Promise<boolean> {
  const next = mapStatus(update.status);
  if (!next) return true;
  const db = getDb();
  const row = await db.whatsAppMessage.findUnique({ where: { providerMessageId: update.id }, select: { id: true, status: true, conversationMessageId: true, deliveredAt: true } });
  if (!row) {
    // Test messages from the settings page are not stored, so this is the only place Meta's reason
    // for refusing one shows up (e.g. 131042: no payment method). Code and title only: no number.
    if (next === "FAILED") {
      const error = update.errors?.[0];
      log.warn("whatsapp.unstored_message_failed", { code: error?.code ?? null, title: error?.title?.slice(0, 200) ?? null });
    }
    return false;
  }
  if (!row.status || !advances(row.status, next)) return true;
  const at = new Date(Number(update.timestamp) * 1000);
  const failureCode = next === "FAILED" ? `meta_${update.errors?.[0]?.code ?? "unknown"}` : null;
  const { count } = await db.whatsAppMessage.updateMany({
    where: { id: row.id, status: row.status },
    data: {
      status: next,
      statusAt: at,
      ...(next === "SENT" ? { sentAt: at } : {}),
      ...(next === "DELIVERED" ? { deliveredAt: at } : {}),
      // Read implies delivered, even when the delivered status is late or lost.
      ...(next === "READ" ? { readAt: at, ...(row.deliveredAt ? {} : { deliveredAt: at }) } : {}),
      ...(next === "FAILED" ? { failedAt: at, failureCode } : {}),
    },
  });
  if (count === 1 && row.conversationMessageId) {
    // Conditional: two workers applying "delivered" and "read" at once never leave the conversation behind.
    await db.conversationMessage.updateMany({
      where: { id: row.conversationMessageId, OR: [{ deliveryStatus: null }, { deliveryStatus: { in: replaceableBy(next) } }] },
      data: { deliveryStatus: next, ...(failureCode ? { failureCode } : {}) },
    });
  }
  // A lost race with another status: let the delivery be handled again.
  return count === 1 || (await handleStatus(update));
}

// ─── Incoming messages ───────────────────────────────────────────────────────

const STOP_WORDS = new Set(["STOP", "STOP ALL", "UNSUBSCRIBE", "OPT OUT", "OPTOUT", "QUIT", "END"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE", "OPT IN", "OPTIN"]);

const REPLIES = {
  linked: (account: string) => `Your WhatsApp is now connected to the SME GEAR account ${account}. We will send updates about your applications here, and you can message us here too. If that is not your account, or to stop at any time, reply STOP.`,
  badCode: "That code has expired or is not right. Get a new one from your SME GEAR account (Notifications, then WhatsApp) and send it again.",
  stopped: "You will not get any more WhatsApp messages from SME GEAR. Reply START to get them again. Your account and emails are not affected.",
  started: "WhatsApp updates from SME GEAR are back on. Reply STOP at any time to stop.",
  startUnlinked: "To get updates here, connect this number from your SME GEAR account: Notifications, then WhatsApp.",
  managementConfirmed: "This number will now receive SME GEAR management alerts. Reply STOP at any time to stop them.",
  managementBadCode: "That code has expired or is not for this number. Ask a super admin for a new code.",
} as const;

const UNSUPPORTED: Record<string, string> = {
  audio: "a voice note",
  video: "a video",
  sticker: "a sticker",
  location: "a location",
  contacts: "a contact card",
};

function messageText(message: InboundMessage): string {
  return (
    message.text?.body ??
    message.button?.text ??
    message.interactive?.button_reply?.title ??
    message.interactive?.list_reply?.title ??
    message.image?.caption ??
    message.document?.caption ??
    ""
  ).trim();
}

type StagedFile = { uploadId: string } | { note: string };

/** Downloads a photo or document and stores it like a portal attachment (checked, private). */
async function stageMedia(message: InboundMessage, contact: ContactRow, folder: string): Promise<StagedFile> {
  const media = message.image ?? message.document;
  if (!media) return { note: "" };
  const provider = getWhatsAppProvider();
  const storage = getDocumentStorage();
  const failed = { note: "(A file was sent on WhatsApp but could not be saved. Ask the applicant to upload it in their account.)" };
  if (!provider || !storage) return failed;
  const env = getEnv();
  let file: { data: Uint8Array; mime: string };
  try {
    file = await provider.fetchMedia(media.id, env.UPLOAD_MAX_FILE_BYTES);
  } catch (error) {
    // A temporary failure is worth another try of the whole delivery; anything else is noted.
    if (error instanceof WhatsAppProviderError && error.retryable) throw error;
    return failed;
  }
  const name = message.document?.filename ?? `whatsapp-photo.${file.mime.split("/")[1] ?? "jpg"}`;
  const checked = await checkFile({ name, declaredType: file.mime, data: file.data }, { maxBytes: env.UPLOAD_MAX_FILE_BYTES, kinds: DOCUMENT_KINDS });
  if (!checked.ok) return { note: "(A file was sent on WhatsApp in a format we do not accept. Only PDF files and photos come through.)" };
  const uploadId = uuidv7();
  const publicId = `${env.CLOUDINARY_FOLDER}/${folder}/${uploadId}${checked.file.resourceType === "RAW" ? `.${checked.file.format}` : ""}`;
  const db = getDb();
  await db.upload.create({
    data: {
      id: uploadId,
      cloudinaryPublicId: publicId,
      resourceType: checked.file.resourceType,
      format: checked.file.format,
      bytes: file.data.byteLength,
      sha256: createHash("sha256").update(file.data).digest("hex"),
      detectedMime: checked.file.mime,
      originalFilename: checked.file.filename,
      status: "STAGED",
      documentType: "message_attachment",
      ownerUserId: contact.userId,
      expiresAt: new Date(Date.now() + UNMATCHED_FILE_DAYS * 86_400_000),
    },
  });
  try {
    await storage.put({ publicId, resourceType: checked.file.resourceType, format: checked.file.format, data: file.data, mime: checked.file.mime });
  } catch {
    await db.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } });
    return failed;
  }
  return { uploadId };
}

/**
 * Which application a connected customer's message is about: the one they replied to (quoted),
 * else the one we last messaged them about on WhatsApp, else their most recently active one.
 * Only their own, submitted, non-partner applications. Null: staff decide.
 */
async function routeToApplication(contact: ContactRow, quotedId: string | undefined): Promise<{ id: string; reference: string } | null> {
  if (!contact.userId || !contact.verifiedAt) return null;
  const db = getDb();
  const mine: Prisma.RegistrationApplicationWhereInput = {
    deletedAt: null,
    apiClientId: null,
    status: { not: "DRAFT" },
    ...ownedApplications({ type: "USER", id: contact.userId }),
  };
  const select = { id: true, reference: true } as const;
  if (quotedId) {
    const quoted = await db.whatsAppMessage.findUnique({ where: { providerMessageId: quotedId }, select: { applicationId: true } });
    if (quoted?.applicationId) {
      const app = await db.registrationApplication.findFirst({ where: { id: quoted.applicationId, ...mine }, select });
      if (app) return app;
    }
  }
  const last = await db.whatsAppMessage.findFirst({
    where: { contactId: contact.id, applicationId: { not: null }, application: mine },
    orderBy: { createdAt: "desc" },
    select: { application: { select } },
  });
  if (last?.application) return last.application;
  return db.registrationApplication.findFirst({ where: mine, orderBy: { updatedAt: "desc" }, select });
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const kindOf = (message: InboundMessage): WhatsAppMessageKind =>
  message.image ? "IMAGE" : message.document ? "DOCUMENT" : message.type === "text" || message.type === "button" || message.type === "interactive" ? "TEXT" : "OTHER";

async function handleInbound(message: InboundMessage, profileName: string | null, now: Date): Promise<void> {
  const db = getDb();
  if (message.type === "reaction" || message.type === "system" || message.type === "unsupported") return;
  if (await db.whatsAppMessage.findUnique({ where: { providerMessageId: message.id }, select: { id: true } })) return;

  const sentAt = new Date(Number(message.timestamp) * 1000);
  let contact = await findOrCreateContact(db, toE164(message.from), profileName);
  // The window runs from their latest message, whatever order deliveries arrive in.
  await db.whatsAppContact.updateMany({ where: { id: contact.id, OR: [{ lastInboundAt: null }, { lastInboundAt: { lt: sentAt } }] }, data: { lastInboundAt: sentAt } });

  const text = messageText(message);
  const command = text.toUpperCase().replace(/\s+/g, " ");
  const record = (tx: Prisma.TransactionClient, kind: WhatsAppMessageKind = "TEXT") =>
    tx.whatsAppMessage.create({ data: { direction: "INBOUND", kind, contactId: contact.id, providerMessageId: message.id } });

  // Connecting a number, confirming a management number, STOP and START are handled here and
  // never stored as conversation messages.
  const management = message.type === "text" ? parseManagementAttempt(text) : null;
  if (management !== null) {
    const e164 = toE164(message.from);
    await inTransactionOnce(async (tx) => {
      await record(tx);
      const confirmed = management ? await redeemManagementCode(tx, management, { id: contact.id, phoneIndex: phoneIndex(e164) }, now) : false;
      await queueSystemReply(tx, { contactId: contact.id, text: confirmed ? REPLIES.managementConfirmed : REPLIES.managementBadCode, purpose: "system.link", dedupeKey: `reply:${message.id}` });
    });
    return;
  }
  const code = message.type === "text" ? parseLinkAttempt(text) : null;
  if (code !== null) {
    await inTransactionOnce(async (tx) => {
      await record(tx);
      const linked = code ? await redeemLinkCode(tx, code, contact.id, now) : { ok: false as const };
      // Names the (masked) account, so whoever sent the code can see which account it was.
      await queueSystemReply(tx, { contactId: contact.id, text: linked.ok ? REPLIES.linked(linked.account) : REPLIES.badCode, purpose: "system.link", dedupeKey: `reply:${message.id}` });
    });
    return;
  }
  if (STOP_WORDS.has(command)) {
    await inTransactionOnce(async (tx) => {
      await record(tx);
      await optOut(tx, contact, now);
      await queueSystemReply(tx, { contactId: contact.id, text: REPLIES.stopped, purpose: "system.opt_out", dedupeKey: `reply:${message.id}` });
    });
    return;
  }
  if (START_WORDS.has(command)) {
    await inTransactionOnce(async (tx) => {
      await record(tx);
      const resumed = await optIn(tx, contact, now);
      await queueSystemReply(tx, { contactId: contact.id, text: resumed ? REPLIES.started : REPLIES.startUnlinked, purpose: "system.opt_in", dedupeKey: `reply:${message.id}` });
    });
    return;
  }

  // A number flooding us is cut off for the hour: its messages are not kept or their files fetched.
  const allowed = await consumeRateLimit(`whatsapp-inbound:${contact.id}`, RATE_LIMITS.whatsappInboundContact);
  if (!allowed.allowed) {
    await inTransactionOnce((tx) => record(tx, kindOf(message)));
    log.warn("whatsapp.inbound_rate_limited", { contactId: contact.id });
    return;
  }

  contact = (await db.whatsAppContact.findUniqueOrThrow({ where: { id: contact.id }, select: { id: true, userId: true, verifiedAt: true, optedOutAt: true, lastInboundAt: true } })) as ContactRow;
  const application = await routeToApplication(contact, message.context?.id);
  const kind = kindOf(message);
  const staged = kind === "IMAGE" || kind === "DOCUMENT" ? await stageMedia(message, contact, application ? `applications/${application.reference}/messages` : "whatsapp/unmatched") : null;
  const uploadId = staged && "uploadId" in staged ? staged.uploadId : null;
  const notes = [staged && "note" in staged ? staged.note : "", UNSUPPORTED[message.type] ? `(Sent ${UNSUPPORTED[message.type]} on WhatsApp. Only text, photos and PDF files come through.)` : ""].filter(Boolean);
  let body = [text, ...notes].filter(Boolean).join("\n\n");
  if (body.length > MESSAGE_MAX_LENGTH) body = `${body.slice(0, MESSAGE_MAX_LENGTH - 1)}…`;
  if (!body && !uploadId) body = "(A WhatsApp message of a kind that cannot be shown here.)";

  const stored = await inTransactionOnce(async (tx) => {
    if (!application) {
      // Unknown or unconnected sender: held for staff, outside every customer's thread.
      const id = uuidv7();
      await tx.whatsAppMessage.create({
        data: { id, direction: "INBOUND", kind, contactId: contact.id, providerMessageId: message.id, content: encryptContent(id, { text: body, sentAt: sentAt.toISOString() }), uploadId },
      });
      return true;
    }
    const conversation = await ensureConversation(tx, application.id);
    const appended = await appendMessage(tx, {
      conversationId: conversation.id,
      channel: "WHATSAPP",
      author: { type: "CUSTOMER", userId: contact.userId },
      body,
      providerMessageId: message.id,
      hasAttachment: Boolean(uploadId),
    });
    await tx.whatsAppMessage.create({
      data: { direction: "INBOUND", kind, contactId: contact.id, applicationId: application.id, providerMessageId: message.id, conversationMessageId: appended.id },
    });
    if (uploadId) {
      await tx.upload.update({ where: { id: uploadId }, data: { status: "ATTACHED", expiresAt: null, applicationId: application.id } });
      await tx.messageAttachment.create({ data: { messageId: appended.id, uploadId } });
    }
    await publishEvent(tx, {
      type: "conversation.message_created",
      key: `message:${appended.id}`,
      applicationId: application.id,
      actor: contact.userId ? { type: "USER", id: contact.userId } : { type: "SYSTEM", id: null },
      payload: { reference: application.reference, messageId: appended.id, author: "CUSTOMER", internal: false },
      correlationId: null,
    });
    return true;
  });
  // Delivered twice at the same moment: the other copy stored it, so this file is not needed.
  if (!stored && uploadId) await db.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } });
}

/** Runs the work in a transaction; false when another worker already stored this message. */
async function inTransactionOnce(work: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<boolean> {
  try {
    await getDb().$transaction(work);
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/** Old deliveries are deleted: they hold phone numbers and message text. */
export async function purgeWebhookEvents(now = new Date()): Promise<number> {
  const { count } = await getDb().whatsAppWebhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - WEBHOOK_RETENTION_DAYS * 86_400_000) } } });
  return count;
}
