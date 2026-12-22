import "server-only";

import { randomInt } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher, keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { recordAudit } from "@/modules/audit/audit.service";
import { maskEmail } from "@/modules/notifications/outbox";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { uuidv7 } from "@/modules/registrations/ids";

import { maskPhone, toWaDigits } from "./phone";

/**
 * WhatsApp contacts and how customers connect their number.
 *
 * A number is linked to a customer account only when the account holder proves they hold
 * it: they ask for a one-time code while signed in, then send it from WhatsApp. Typing a
 * number into a form, or messaging us from one, never links it, so knowing someone's number
 * gives no access to their account or their messages.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

/** Meta's customer-service window: free-form messages only within 24 hours of the customer's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const LINK_CODE_TTL_MINUTES = 30;
export const CONSENT_PURPOSE = "whatsapp_updates";

export type ContactRow = { id: string; userId: string | null; verifiedAt: Date | null; optedOutAt: Date | null; lastInboundAt: Date | null };
const contactSelect = { id: true, userId: true, verifiedAt: true, optedOutAt: true, lastInboundAt: true } as const;

export const windowOpenUntil = (lastInboundAt: Date | null) => (lastInboundAt ? new Date(lastInboundAt.getTime() + SERVICE_WINDOW_MS) : null);
export const isWindowOpen = (contact: { lastInboundAt: Date | null }, now = new Date()) => {
  const until = windowOpenUntil(contact.lastInboundAt);
  return Boolean(until && until > now);
};
/** Linked to an account, proven, and not opted out: updates may be sent. */
export const isConnected = (contact: { userId: string | null; verifiedAt: Date | null; optedOutAt: Date | null } | null) =>
  Boolean(contact?.userId && contact.verifiedAt && !contact.optedOutAt);

export const phoneIndex = (e164: string) => keyed.blindIndex("phone", toWaDigits(e164));
const phoneContext = (id: string) => fieldContext("whatsapp_contacts", "phone", id);
const nameContext = (id: string) => fieldContext("whatsapp_contacts", "profileName", id);

export function contactPhone(contact: { id: string; phone: string }): string {
  return getCipher().decrypt(contact.phone, phoneContext(contact.id));
}
export function contactName(contact: { id: string; profileName: string | null }): string | null {
  return contact.profileName ? getCipher().decrypt(contact.profileName, nameContext(contact.id)) : null;
}

/** The contact for a number, created on first sight (unlinked). */
export async function findOrCreateContact(db: Client, e164: string, profileName?: string | null): Promise<ContactRow> {
  const index = phoneIndex(e164);
  const existing = await db.whatsAppContact.findUnique({ where: { phoneIndex: index }, select: contactSelect });
  if (existing) {
    if (profileName) {
      await db.whatsAppContact.update({ where: { id: existing.id }, data: { profileName: getCipher().encrypt(profileName.slice(0, 256), nameContext(existing.id)) } });
    }
    return existing;
  }
  const id = uuidv7();
  const cipher = getCipher();
  await db.whatsAppContact.createMany({
    data: [{ id, phoneIndex: index, phone: cipher.encrypt(e164, phoneContext(id)), profileName: profileName ? cipher.encrypt(profileName.slice(0, 256), nameContext(id)) : null }],
    skipDuplicates: true,
  });
  // A concurrent delivery may have created it first.
  return db.whatsAppContact.findUniqueOrThrow({ where: { phoneIndex: index }, select: contactSelect });
}

// ─── Customers ───────────────────────────────────────────────────────────────

export type CustomerWhatsApp = {
  /** WhatsApp is switched on for the site. */
  available: boolean;
  connected: boolean;
  /** Masked: +234 803 ••• 4567. */
  phone: string | null;
  connectedAt: Date | null;
};

export async function customerWhatsApp(userId: string): Promise<CustomerWhatsApp> {
  const available = checkWhatsAppConfig(getEnv()).ready;
  const contact = await getDb().whatsAppContact.findUnique({ where: { userId }, select: { ...contactSelect, phone: true } });
  const connected = isConnected(contact);
  return {
    available,
    connected,
    phone: contact && connected ? maskPhone(contactPhone(contact)) : null,
    connectedAt: connected ? contact!.verifiedAt : null,
  };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codeHash = (code: string) => keyed.hashToken(`whatsapp-link:${code}`);
export const linkMessage = (code: string) => `Connect my SME GEAR account: ${code.slice(0, 4)}-${code.slice(4)}`;

/**
 * Reads a connection attempt from an incoming message. Null: not an attempt. Empty string:
 * an attempt without a readable code.
 */
export function parseLinkAttempt(text: string): string | null {
  if (!/connect my sme ?gear account/i.test(text)) return null;
  const match = /\b([A-HJ-NP-Z2-9]{4})-?([A-HJ-NP-Z2-9]{4})\b/.exec(text.toUpperCase().replace(/^[\s\S]*ACCOUNT\s*:?/, ""));
  return match ? `${match[1]}${match[2]}` : "";
}

export type LinkCode = { code: string; message: string; url: string; expiresAt: Date };

/** A new code for the signed-in customer; earlier unused codes stop working. */
export async function createLinkCode(
  userId: string,
  context: { meta?: RequestMeta; requestId?: string } = {},
): Promise<{ ok: true; link: LinkCode } | { ok: false; reason: "unavailable" } | { ok: false; reason: "rate_limited"; retryAfterSeconds: number }> {
  const config = checkWhatsAppConfig(getEnv());
  if (!config.ready || !config.businessNumber) return { ok: false, reason: "unavailable" };
  const limit = await consumeRateLimit(`whatsapp-link:USER:${userId}`, RATE_LIMITS.whatsappLinkUser);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MINUTES * 60_000);
  await getDb().$transaction(async (tx) => {
    await tx.whatsAppLinkCode.updateMany({ where: { userId, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    await tx.whatsAppLinkCode.create({ data: { userId, codeHash: codeHash(code), expiresAt } });
    await recordAudit({ actorType: "USER", actorId: userId, action: "whatsapp.link_code_created", entityType: "User", entityId: userId, meta: context.meta, requestId: context.requestId }, tx);
  });
  const message = linkMessage(code);
  return {
    ok: true,
    link: { code: `${code.slice(0, 4)}-${code.slice(4)}`, message, url: `https://wa.me/${toWaDigits(config.businessNumber)}?text=${encodeURIComponent(message)}`, expiresAt },
  };
}

/**
 * Connects the contact that sent a valid code to the account that asked for it. A number can
 * belong to one account and an account has one number, so an earlier link on either side is
 * replaced. Records consent and audits it.
 */
export async function redeemLinkCode(
  tx: Prisma.TransactionClient,
  code: string,
  contactId: string,
  now = new Date(),
): Promise<{ ok: true; userId: string; account: string } | { ok: false }> {
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return { ok: false };
  const row = await tx.whatsAppLinkCode.findUnique({
    where: { codeHash: codeHash(code) },
    select: { id: true, userId: true, usedAt: true, expiresAt: true, user: { select: { deletedAt: true, email: true } } },
  });
  if (!row || row.usedAt || row.expiresAt <= now || row.user.deletedAt) return { ok: false };
  const { count } = await tx.whatsAppLinkCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  if (count === 0) return { ok: false };

  // A number already connected to another account moves (numbers are recycled), but nothing
  // queued for the earlier account goes to the new holder, that account loses its consent, and its
  // holder is told: someone tricked into sending another account's code finds out.
  const current = await tx.whatsAppContact.findUnique({ where: { id: contactId }, select: { userId: true } });
  if (current?.userId && current.userId !== row.userId) {
    const previous = current.userId;
    await tx.whatsAppMessage.updateMany({ where: { contactId, direction: "OUTBOUND", status: "QUEUED" }, data: { status: "CANCELLED", failureCode: "number_moved" } });
    await tx.consentRecord.updateMany({ where: { userId: previous, purpose: CONSENT_PURPOSE, withdrawnAt: null }, data: { withdrawnAt: now } });
    await tx.notification.create({
      data: {
        userId: previous,
        type: "whatsapp.moved",
        title: "Your WhatsApp number was connected to another account",
        body: "We will not send WhatsApp updates for your account to that number any more. If this was not you, connect your number again from Notifications.",
      },
    });
    await recordAudit({ actorType: "SYSTEM", actorId: null, action: "whatsapp.number_moved", entityType: "User", entityId: previous, metadata: { toUserId: row.userId } }, tx);
  }

  await tx.whatsAppContact.updateMany({ where: { userId: row.userId, id: { not: contactId } }, data: { userId: null, verifiedAt: null } });
  await tx.whatsAppContact.update({ where: { id: contactId }, data: { userId: row.userId, verifiedAt: now, optedOutAt: null } });
  await tx.consentRecord.create({ data: { userId: row.userId, purpose: CONSENT_PURPOSE, policyVersion: PRIVACY_POLICY_VERSION, grantedAt: now } });
  await recordAudit({ actorType: "USER", actorId: row.userId, action: "whatsapp.connected", entityType: "User", entityId: row.userId }, tx);
  return { ok: true, userId: row.userId, account: maskEmail(row.user.email) };
}

/** The customer turns WhatsApp off: the number is unlinked and nothing more is sent to it. */
export async function disconnectWhatsApp(userId: string, context: { meta?: RequestMeta; requestId?: string } = {}): Promise<boolean> {
  const db = getDb();
  return db.$transaction(async (tx) => {
    const contact = await tx.whatsAppContact.findUnique({ where: { userId }, select: { id: true } });
    if (!contact) return false;
    const now = new Date();
    await tx.whatsAppContact.update({ where: { id: contact.id }, data: { userId: null, verifiedAt: null, optedOutAt: now } });
    await tx.consentRecord.updateMany({ where: { userId, purpose: CONSENT_PURPOSE, withdrawnAt: null }, data: { withdrawnAt: now } });
    await tx.whatsAppMessage.updateMany({ where: { contactId: contact.id, direction: "OUTBOUND", status: "QUEUED" }, data: { status: "CANCELLED", failureCode: "opted_out" } });
    await recordAudit({ actorType: "USER", actorId: userId, action: "whatsapp.disconnected", entityType: "User", entityId: userId, meta: context.meta, requestId: context.requestId }, tx);
    return true;
  });
}

/** STOP from WhatsApp: nothing more is sent until START. Consent is withdrawn. */
export async function optOut(tx: Prisma.TransactionClient, contact: ContactRow, now = new Date()): Promise<void> {
  await tx.whatsAppContact.update({ where: { id: contact.id }, data: { optedOutAt: now } });
  await tx.whatsAppMessage.updateMany({ where: { contactId: contact.id, direction: "OUTBOUND", status: "QUEUED", purpose: { not: "system.opt_out" } }, data: { status: "CANCELLED", failureCode: "opted_out" } });
  if (contact.userId) {
    await tx.consentRecord.updateMany({ where: { userId: contact.userId, purpose: CONSENT_PURPOSE, withdrawnAt: null }, data: { withdrawnAt: now } });
    await recordAudit({ actorType: "USER", actorId: contact.userId, action: "whatsapp.opted_out", entityType: "User", entityId: contact.userId }, tx);
  }
}

/** START from WhatsApp: updates resume for a number still linked to an account. */
export async function optIn(tx: Prisma.TransactionClient, contact: ContactRow, now = new Date()): Promise<boolean> {
  if (!contact.userId || !contact.verifiedAt) {
    // A confirmed management number turns its alerts back on.
    const recipient = await tx.managementRecipient.findFirst({ where: { contactId: contact.id, phoneVerifiedAt: { not: null } }, select: { id: true } });
    if (!recipient) return false;
    await tx.whatsAppContact.update({ where: { id: contact.id }, data: { optedOutAt: null } });
    await recordAudit({ actorType: "SYSTEM", actorId: null, action: "management_recipient.opted_in", entityType: "ManagementRecipient", entityId: recipient.id }, tx);
    return true;
  }
  await tx.whatsAppContact.update({ where: { id: contact.id }, data: { optedOutAt: null } });
  await tx.consentRecord.create({ data: { userId: contact.userId, purpose: CONSENT_PURPOSE, policyVersion: PRIVACY_POLICY_VERSION, grantedAt: now } });
  await recordAudit({ actorType: "USER", actorId: contact.userId, action: "whatsapp.opted_in", entityType: "User", entityId: contact.userId }, tx);
  return true;
}

// ─── Staff ───────────────────────────────────────────────────────────────────

export type StaffWhatsAppState = {
  connected: boolean;
  optedOut: boolean;
  phone: string | null;
  /** Free-form replies are possible until then; null when the window is closed. */
  windowOpenUntil: Date | null;
};

/** The applicant's WhatsApp, as staff see it next to a conversation. Null: not a customer we may message there. */
export async function whatsappForApplicant(app: { applicantUserId: string | null; apiClientId: string | null }, now = new Date()): Promise<StaffWhatsAppState | null> {
  if (!app.applicantUserId || app.apiClientId) return null;
  if (!checkWhatsAppConfig(getEnv()).ready) return null;
  const contact = await getDb().whatsAppContact.findUnique({ where: { userId: app.applicantUserId }, select: { ...contactSelect, phone: true } });
  if (!contact?.verifiedAt) return { connected: false, optedOut: false, phone: null, windowOpenUntil: null };
  const until = windowOpenUntil(contact.lastInboundAt);
  return {
    connected: isConnected(contact),
    optedOut: Boolean(contact.optedOutAt),
    phone: maskPhone(contactPhone(contact)),
    windowOpenUntil: until && until > now ? until : null,
  };
}

/**
 * Whether a staff reply can go to the applicant's WhatsApp now: WhatsApp on, number connected
 * and not opted out, and the customer wrote within 24 hours (outside that window only
 * approved templates may be sent, and the "new message" template does that automatically).
 */
export async function whatsappReplyTarget(
  app: { applicantUserId: string | null; apiClientId: string | null },
  now = new Date(),
): Promise<{ ok: true; contactId: string } | { ok: false; reason: "not_configured" | "not_connected" | "opted_out" | "window_closed" }> {
  if (!checkWhatsAppConfig(getEnv()).ready) return { ok: false, reason: "not_configured" };
  if (!app.applicantUserId || app.apiClientId) return { ok: false, reason: "not_connected" };
  const contact = await getDb().whatsAppContact.findUnique({ where: { userId: app.applicantUserId }, select: contactSelect });
  if (!contact?.verifiedAt) return { ok: false, reason: "not_connected" };
  if (contact.optedOutAt) return { ok: false, reason: "opted_out" };
  if (!isWindowOpen(contact, now)) return { ok: false, reason: "window_closed" };
  return { ok: true, contactId: contact.id };
}
