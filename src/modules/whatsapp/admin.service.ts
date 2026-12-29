import "server-only";

import type { DeliveryStatus } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { checkWhatsAppConfig, type WhatsAppConfigStatus } from "@/lib/whatsapp/config";
import { getWhatsAppProvider, WhatsAppProviderError } from "@/lib/whatsapp/provider";
import { recordAudit } from "@/modules/audit/audit.service";
import { appendMessage, ensureConversation } from "@/modules/conversations/conversations.service";
import { publishEvent } from "@/modules/events/events.service";
import { normalizePhone } from "@/registration-engine/formats";

import { contactName, contactPhone } from "./contacts.service";
import { decryptContent } from "./outbox.service";
import { maskPhone, toWaDigits } from "./phone";
import { parseTemplateBody } from "./template-rules";
import { processWebhookEvents, storeWebhook } from "./webhook.service";

/**
 * Staff tools for WhatsApp: the health overview, a test send, and the messages from numbers
 * that could not be matched to an application, which staff link or dismiss.
 */

type Context = { meta?: RequestMeta; requestId?: string };

// ─── Overview ────────────────────────────────────────────────────────────────

export type WhatsAppOverview = {
  config: WhatsAppConfigStatus;
  /** Outbound messages by status, last 30 days. */
  outbound: Partial<Record<DeliveryStatus, number>>;
  unmatched: number;
  connectedCustomers: number;
  lastWebhookAt: Date | null;
  webhookFailures: number;
  activeTemplates: number;
};

export async function whatsappOverview(): Promise<WhatsAppOverview> {
  const db = getDb();
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [grouped, unmatched, connectedCustomers, lastWebhook, webhookFailures, activeTemplates] = await Promise.all([
    db.whatsAppMessage.groupBy({ by: ["status"], where: { direction: "OUTBOUND", createdAt: { gte: since } }, _count: { _all: true } }),
    db.whatsAppMessage.count({ where: unmatchedWhere }),
    db.whatsAppContact.count({ where: { userId: { not: null }, verifiedAt: { not: null }, optedOutAt: null } }),
    db.whatsAppWebhookEvent.findFirst({ orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
    db.whatsAppWebhookEvent.count({ where: { status: { in: ["FAILED", "DEAD"] } } }),
    db.whatsAppTemplate.count({ where: { status: "ACTIVE" } }),
  ]);
  const outbound: Partial<Record<DeliveryStatus, number>> = {};
  for (const group of grouped) if (group.status) outbound[group.status] = group._count._all;
  return { config: checkWhatsAppConfig(getEnv()), outbound, unmatched, connectedCustomers, lastWebhookAt: lastWebhook?.receivedAt ?? null, webhookFailures, activeTemplates };
}

/**
 * Sends a template to a number, to prove the token, number id and delivery work: one of our own
 * templates in use (filled with its example values), or Meta's `hello_world` before any is in use.
 * Meta only lets `hello_world` go out from its public test numbers (error 131058), so a real
 * business number needs an approved template. Not queued: the answer is immediate. Each test is
 * a real, charged message, so it is rate limited and audited (with the number masked).
 */
export async function sendTestMessage(
  adminId: string,
  phone: string,
  context: Context = {},
): Promise<{ ok: true; providerMessageId: string; template: string } | { ok: false; reason: "invalid_phone" | "not_configured" } | { ok: false; reason: "rate_limited"; retryAfterSeconds: number } | { ok: false; reason: "provider"; code: string }> {
  const e164 = normalizePhone(phone);
  if (!e164) return { ok: false, reason: "invalid_phone" };
  const provider = getWhatsAppProvider();
  if (!provider) return { ok: false, reason: "not_configured" };
  const limit = await consumeRateLimit(`whatsapp-test:ADMIN:${adminId}`, RATE_LIMITS.whatsappTestActor);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  const template = await testTemplate();
  try {
    const sent = await provider.sendTemplate(toWaDigits(e164), template);
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.test_sent", meta: context.meta, requestId: context.requestId, metadata: { to: maskPhone(e164), ok: true, template: template.name } });
    return { ok: true, providerMessageId: sent.providerMessageId, template: template.name };
  } catch (error) {
    const code = error instanceof WhatsAppProviderError ? error.code : "unexpected_error";
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.test_sent", meta: context.meta, requestId: context.requestId, metadata: { to: maskPhone(e164), ok: false, code, template: template.name } });
    return { ok: false, reason: "provider", code };
  }
}

/**
 * Subscribes the app to the WhatsApp Business Account's webhooks. When a number is added by hand,
 * Meta can pass "Verify and save" yet send no messages until this is done. Safe to repeat; audited.
 */
export async function subscribeWebhooks(
  adminId: string,
  context: Context = {},
): Promise<{ ok: true; apps: string[] } | { ok: false; reason: "not_configured" } | { ok: false; reason: "rate_limited"; retryAfterSeconds: number } | { ok: false; reason: "provider"; code: string }> {
  const provider = getWhatsAppProvider();
  if (!provider) return { ok: false, reason: "not_configured" };
  const limit = await consumeRateLimit(`whatsapp-subscribe:ADMIN:${adminId}`, RATE_LIMITS.whatsappTestActor);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  try {
    const { apps } = await provider.subscribeWebhooks();
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.webhooks_subscribed", meta: context.meta, requestId: context.requestId, metadata: { ok: true, apps: apps.length } });
    return { ok: true, apps };
  } catch (error) {
    const code = error instanceof WhatsAppProviderError ? error.code : "unexpected_error";
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.webhooks_subscribed", meta: context.meta, requestId: context.requestId, metadata: { ok: false, code } });
    return { ok: false, reason: "provider", code };
  }
}

/** A customer-facing template in use (the submitted notice first), else Meta's hello_world. */
async function testTemplate(): Promise<{ name: string; language: string; params: string[] }> {
  const candidates = await getDb().whatsAppTemplate.findMany({
    where: { status: "ACTIVE", NOT: { purpose: { startsWith: "management." } } },
    orderBy: [{ purpose: "asc" }, { name: "asc" }],
    select: { name: true, language: true, body: true, purpose: true },
  });
  const ordered = [...candidates.filter((t) => t.purpose === "application.submitted"), ...candidates.filter((t) => t.purpose !== "application.submitted")];
  for (const template of ordered) {
    const parsed = parseTemplateBody(template.body, template.purpose);
    if (parsed.ok) return { name: template.name, language: template.language, params: parsed.examples };
  }
  return { name: "hello_world", language: "en_US", params: [] };
}

/**
 * Mock mode only (never production): feeds a made-up incoming message through the same
 * storage and handling as a real webhook delivery, so the flow can be tried without Meta.
 */
export async function simulateIncoming(
  adminId: string,
  input: { phone: string; text: string; name?: string | null },
  context: Context = {},
): Promise<{ ok: true } | { ok: false; reason: "not_mock" | "invalid_phone" }> {
  const env = getEnv();
  if (env.WHATSAPP_MODE !== "mock" || env.NODE_ENV === "production" || !checkWhatsAppConfig(env).ready) return { ok: false, reason: "not_mock" };
  const e164 = normalizePhone(input.phone);
  if (!e164) return { ok: false, reason: "invalid_phone" };
  const from = toWaDigits(e164);
  const body = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "mock",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: env.WHATSAPP_PHONE_NUMBER_ID ?? "mock" },
              contacts: [{ wa_id: from, profile: { name: input.name ?? "WhatsApp user" } }],
              messages: [{ from, id: `wamid.mock.in.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: input.text } }],
            },
          },
        ],
      },
    ],
  };
  await storeWebhook(new TextEncoder().encode(JSON.stringify(body)));
  await processWebhookEvents({ limit: 5 });
  await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.simulated_incoming", meta: context.meta, requestId: context.requestId, metadata: { from: maskPhone(e164) } });
  return { ok: true };
}

// ─── Unmatched messages ──────────────────────────────────────────────────────

const unmatchedWhere = { direction: "INBOUND" as const, applicationId: null, dismissedAt: null, content: { not: null } };

export const countUnmatched = () => getDb().whatsAppMessage.count({ where: unmatchedWhere });

export type UnmatchedMessage = {
  id: string;
  from: string;
  profileName: string | null;
  /** The number belongs to a customer account (connected). Still not proof it is about their application. */
  knownCustomer: boolean;
  text: string;
  hasFile: boolean;
  receivedAt: Date;
};

export async function listUnmatched({ page, pageSize }: { page: number; pageSize: number }) {
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.whatsAppMessage.findMany({
      where: unmatchedWhere,
      select: { id: true, content: true, uploadId: true, createdAt: true, contact: { select: { id: true, phone: true, profileName: true, userId: true, verifiedAt: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
    }),
    db.whatsAppMessage.count({ where: unmatchedWhere }),
  ]);
  const items: UnmatchedMessage[] = rows.map((row) => {
    const content = decryptContent<{ text: string; sentAt?: string }>(row);
    return {
      id: row.id,
      from: maskPhone(contactPhone(row.contact)),
      profileName: contactName(row.contact),
      knownCustomer: Boolean(row.contact.userId && row.contact.verifiedAt),
      text: content?.text ?? "",
      hasFile: Boolean(row.uploadId),
      receivedAt: content?.sentAt ? new Date(content.sentAt) : row.createdAt,
    };
  });
  return { items, meta: pageMeta(page, pageSize, total) };
}

/**
 * Files an unmatched message under an application, where it appears in the conversation as a
 * WhatsApp message. Staff decide this; the sender gains no access to anything. Audited.
 */
const LINKED_PREFIX = "Filed from WhatsApp. The number is not confirmed as the applicant's: check before acting on it or passing it on.";

export async function linkUnmatched(
  adminId: string,
  id: string,
  reference: string,
  context: Context = {},
): Promise<{ ok: true; conversationId: string } | { ok: false; reason: "not_found" | "application_not_found" }> {
  const db = getDb();
  const row = await db.whatsAppMessage.findFirst({ where: { id, ...unmatchedWhere }, select: { id: true, content: true, uploadId: true, providerMessageId: true } });
  if (!row) return { ok: false, reason: "not_found" };
  const application = await db.registrationApplication.findFirst({ where: { reference: reference.trim().toUpperCase(), deletedAt: null }, select: { id: true, reference: true } });
  if (!application) return { ok: false, reason: "application_not_found" };
  const text = decryptContent<{ text: string }>(row)?.text ?? "";

  const conversationId = await db.$transaction(async (tx) => {
    const { count } = await tx.whatsAppMessage.updateMany({ where: { id, applicationId: null, dismissedAt: null }, data: { applicationId: application.id, linkedAt: new Date() } });
    if (count === 0) return null;
    const conversation = await ensureConversation(tx, application.id);
    // Filed as an internal note by the staff member who linked it: the number was never proven to
    // be the applicant's, so the applicant sees it (and its file) only if staff pass it on. A message
    // filed under the wrong reference, or a stranger's link or file, never appears in their thread.
    // Meta's id stays on the WhatsApp row (notes carry no delivery details).
    const appended = await appendMessage(tx, {
      conversationId: conversation.id,
      channel: "WHATSAPP",
      visibility: "INTERNAL",
      author: { type: "STAFF", adminId },
      body: `${LINKED_PREFIX}${text ? `\n\n${text}` : ""}`,
      hasAttachment: Boolean(row.uploadId),
    });
    await tx.whatsAppMessage.update({ where: { id }, data: { conversationMessageId: appended.id, content: null } });
    if (row.uploadId) {
      await tx.upload.update({ where: { id: row.uploadId }, data: { status: "ATTACHED", expiresAt: null, applicationId: application.id } });
      await tx.messageAttachment.create({ data: { messageId: appended.id, uploadId: row.uploadId } });
    }
    await publishEvent(tx, {
      type: "conversation.message_created",
      key: `message:${appended.id}`,
      applicationId: application.id,
      actor: { type: "ADMIN", id: adminId },
      payload: { reference: application.reference, messageId: appended.id, author: "STAFF", internal: true },
      correlationId: context.requestId ?? null,
    });
    await recordAudit(
      { actorType: "ADMIN", actorId: adminId, action: "whatsapp.message_linked", entityType: "RegistrationApplication", entityId: application.id, meta: context.meta, requestId: context.requestId, metadata: { reference: application.reference, whatsappMessageId: id } },
      tx,
    );
    return conversation.id;
  });
  return conversationId ? { ok: true, conversationId } : { ok: false, reason: "not_found" };
}

/** Spam or nothing to act on: hidden from the list, kept for the audit trail. */
export async function dismissUnmatched(adminId: string, id: string, context: Context = {}): Promise<boolean> {
  const db = getDb();
  return db.$transaction(async (tx) => {
    const { count } = await tx.whatsAppMessage.updateMany({ where: { id, ...unmatchedWhere }, data: { dismissedAt: new Date(), content: null } });
    if (count === 0) return false;
    await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "whatsapp.message_dismissed", entityType: "WhatsAppMessage", entityId: id, meta: context.meta, requestId: context.requestId }, tx);
    return true;
  });
}
