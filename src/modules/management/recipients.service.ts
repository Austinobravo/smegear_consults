import "server-only";

import { randomInt } from "node:crypto";

import type { ManagementAlertType, Prisma, SummaryFrequency } from "@/generated/prisma/client";
import { fieldContext, getCipher, keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import type { RequestMeta } from "@/lib/security/request-meta";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { recordAudit } from "@/modules/audit/audit.service";
import { phoneIndex } from "@/modules/whatsapp/contacts.service";
import { maskPhone, toWaDigits } from "@/modules/whatsapp/phone";
import { uuidv7 } from "@/modules/registrations/ids";
import { normalizePhone } from "@/registration-engine/formats";

/**
 * Management alert recipients. A super admin registers a name with a WhatsApp number, an email
 * address or both, and chooses what each receives. A number receives nothing until its holder
 * sends a one-time code from it to the business number: typing a number into the form proves
 * nothing, and the code only counts when it arrives from that very number.
 */

type Context = { meta?: RequestMeta; requestId?: string };
type Admin = { adminId: string };

export const CODE_TTL_MINUTES = 7 * 24 * 60;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codeHash = (code: string) => keyed.hashToken(`management-link:${code}`);
const phoneContext = (id: string) => fieldContext("management_recipients", "phone", id);
export const confirmMessage = (code: string) => `Confirm SME GEAR management alerts: ${code.slice(0, 4)}-${code.slice(4)}`;

/** Reads a confirmation attempt. Null: not one. Empty string: one without a readable code. */
export function parseManagementAttempt(text: string): string | null {
  if (!/confirm sme ?gear management alerts/i.test(text)) return null;
  const match = /\b([A-HJ-NP-Z2-9]{4})-?([A-HJ-NP-Z2-9]{4})\b/.exec(text.toUpperCase().replace(/^[\s\S]*ALERTS\s*:?/, ""));
  return match ? `${match[1]}${match[2]}` : "";
}

const select = {
  id: true,
  name: true,
  email: true,
  phone: true,
  phoneVerifiedAt: true,
  codeExpiresAt: true,
  alerts: true,
  immediate: true,
  summary: true,
  summaryHour: true,
  active: true,
  createdAt: true,
  contact: { select: { optedOutAt: true } },
} satisfies Prisma.ManagementRecipientSelect;
type Row = Prisma.ManagementRecipientGetPayload<{ select: typeof select }>;

export type RecipientView = {
  id: string;
  name: string;
  email: string | null;
  /** Masked, e.g. +234 803 *** 4567. */
  phone: string | null;
  whatsapp: "none" | "waiting_for_code" | "code_expired" | "confirmed" | "stopped";
  alerts: ManagementAlertType[];
  immediate: boolean;
  summary: SummaryFrequency;
  summaryHour: number;
  active: boolean;
  createdAt: Date;
};

function toView(row: Row, now = new Date()): RecipientView {
  const phone = row.phone ? getCipher().decrypt(row.phone, phoneContext(row.id)) : null;
  const whatsapp: RecipientView["whatsapp"] = !phone
    ? "none"
    : row.phoneVerifiedAt
      ? row.contact?.optedOutAt
        ? "stopped"
        : "confirmed"
      : row.codeExpiresAt && row.codeExpiresAt > now
        ? "waiting_for_code"
        : "code_expired";
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: phone ? maskPhone(phone) : null,
    whatsapp,
    alerts: row.alerts,
    immediate: row.immediate,
    summary: row.summary,
    summaryHour: row.summaryHour,
    active: row.active,
    createdAt: row.createdAt,
  };
}

export async function listRecipients(): Promise<RecipientView[]> {
  const rows = await getDb().managementRecipient.findMany({ select, orderBy: { createdAt: "asc" } });
  return rows.map((row) => toView(row));
}

export type ConfirmCode = { code: string; message: string; url: string | null; expiresAt: Date };

function newCode(now: Date): { code: string; hash: string; expiresAt: Date } {
  const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  return { code, hash: codeHash(code), expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000) };
}

function confirmCode(code: string, expiresAt: Date): ConfirmCode {
  const business = checkWhatsAppConfig(getEnv()).businessNumber;
  const message = confirmMessage(code);
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, message, url: business ? `https://wa.me/${toWaDigits(business)}?text=${encodeURIComponent(message)}` : null, expiresAt };
}

export type RecipientInput = {
  name: string;
  email?: string | null;
  phone?: string | null;
  alerts: ManagementAlertType[];
  immediate: boolean;
  summary: SummaryFrequency;
  summaryHour: number;
  active?: boolean;
};
export type RecipientFailure = { ok: false; reason: "invalid_phone" | "no_channel" | "phone_taken" | "not_found" };

/** Registers a recipient. With a number, returns the code its holder must send from it. */
export async function createRecipient(
  admin: Admin,
  input: RecipientInput,
  context: Context = {},
): Promise<{ ok: true; recipient: RecipientView; code: ConfirmCode | null } | RecipientFailure> {
  const e164 = input.phone ? normalizePhone(input.phone) : null;
  if (input.phone && !e164) return { ok: false, reason: "invalid_phone" };
  const email = input.email?.trim().toLowerCase() || null;
  if (!e164 && !email) return { ok: false, reason: "no_channel" };
  const index = e164 ? phoneIndex(e164) : null;
  const db = getDb();
  if (index && (await db.managementRecipient.count({ where: { phoneIndex: index } })) > 0) return { ok: false, reason: "phone_taken" };

  const now = new Date();
  const id = uuidv7();
  const code = e164 ? newCode(now) : null;
  const row = await db.$transaction(async (tx) => {
    const created = await tx.managementRecipient.create({
      data: {
        id,
        name: input.name.trim(),
        email,
        phone: e164 ? getCipher().encrypt(e164, phoneContext(id)) : null,
        phoneIndex: index,
        codeHash: code?.hash ?? null,
        codeExpiresAt: code?.expiresAt ?? null,
        alerts: [...new Set(input.alerts)],
        immediate: input.immediate,
        summary: input.summary,
        summaryHour: input.summaryHour,
        active: input.active ?? true,
        createdById: admin.adminId,
      },
      select,
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: admin.adminId,
        action: "management_recipient.created",
        entityType: "ManagementRecipient",
        entityId: id,
        meta: context.meta,
        requestId: context.requestId,
        metadata: { phone: e164 ? maskPhone(e164) : null, email: Boolean(email), alerts: input.alerts, summary: input.summary },
      },
      tx,
    );
    return created;
  });
  return { ok: true, recipient: toView(row, now), code: code ? confirmCode(code.code, code.expiresAt) : null };
}

/**
 * Changes what a recipient receives, their name or email, or switches them off. A new number
 * starts unconfirmed again, with a new code.
 */
export async function updateRecipient(
  admin: Admin,
  id: string,
  input: Partial<RecipientInput>,
  context: Context = {},
): Promise<{ ok: true; recipient: RecipientView; code: ConfirmCode | null } | RecipientFailure> {
  const db = getDb();
  const current = await db.managementRecipient.findUnique({ where: { id }, select: { id: true, email: true, phone: true, phoneIndex: true } });
  if (!current) return { ok: false, reason: "not_found" };

  const data: Prisma.ManagementRecipientUncheckedUpdateInput = {};
  let code: ReturnType<typeof newCode> | null = null;
  const now = new Date();
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.alerts !== undefined) data.alerts = [...new Set(input.alerts)];
  if (input.immediate !== undefined) data.immediate = input.immediate;
  if (input.summary !== undefined) data.summary = input.summary;
  if (input.summaryHour !== undefined) data.summaryHour = input.summaryHour;
  if (input.active !== undefined) data.active = input.active;
  if (input.email !== undefined) data.email = input.email?.trim().toLowerCase() || null;
  if (input.phone !== undefined) {
    const e164 = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && !e164) return { ok: false, reason: "invalid_phone" };
    const index = e164 ? phoneIndex(e164) : null;
    if (index !== current.phoneIndex) {
      if (index && (await db.managementRecipient.count({ where: { phoneIndex: index, id: { not: id } } })) > 0) return { ok: false, reason: "phone_taken" };
      code = e164 ? newCode(now) : null;
      Object.assign(data, {
        phone: e164 ? getCipher().encrypt(e164, phoneContext(id)) : null,
        phoneIndex: index,
        contactId: null,
        phoneVerifiedAt: null,
        codeHash: code?.hash ?? null,
        codeExpiresAt: code?.expiresAt ?? null,
      });
    }
  }
  const email = "email" in data ? data.email : current.email;
  const phone = "phone" in data ? data.phone : current.phone;
  if (!email && !phone) return { ok: false, reason: "no_channel" };

  const row = await db.$transaction(async (tx) => {
    const updated = await tx.managementRecipient.update({ where: { id }, data, select });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: admin.adminId,
        action: "management_recipient.updated",
        entityType: "ManagementRecipient",
        entityId: id,
        meta: context.meta,
        requestId: context.requestId,
        metadata: { fields: Object.keys(input).filter((k) => input[k as keyof RecipientInput] !== undefined) },
      },
      tx,
    );
    return updated;
  });
  return { ok: true, recipient: toView(row, now), code: code ? confirmCode(code.code, code.expiresAt) : null };
}

/** A fresh code for an unconfirmed (or re-confirming) number. */
export async function renewCode(admin: Admin, id: string, context: Context = {}): Promise<{ ok: true; code: ConfirmCode } | { ok: false; reason: "not_found" | "no_phone" }> {
  const db = getDb();
  const current = await db.managementRecipient.findUnique({ where: { id }, select: { phone: true } });
  if (!current) return { ok: false, reason: "not_found" };
  if (!current.phone) return { ok: false, reason: "no_phone" };
  const code = newCode(new Date());
  await db.$transaction(async (tx) => {
    await tx.managementRecipient.update({ where: { id }, data: { codeHash: code.hash, codeExpiresAt: code.expiresAt } });
    await recordAudit({ actorType: "ADMIN", actorId: admin.adminId, action: "management_recipient.code_created", entityType: "ManagementRecipient", entityId: id, meta: context.meta, requestId: context.requestId }, tx);
  });
  return { ok: true, code: confirmCode(code.code, code.expiresAt) };
}

export async function removeRecipient(admin: Admin, id: string, context: Context = {}): Promise<boolean> {
  return getDb().$transaction(async (tx) => {
    const { count } = await tx.managementRecipient.deleteMany({ where: { id } });
    if (count === 0) return false;
    await recordAudit({ actorType: "ADMIN", actorId: admin.adminId, action: "management_recipient.removed", entityType: "ManagementRecipient", entityId: id, meta: context.meta, requestId: context.requestId }, tx);
    return true;
  });
}

/**
 * Confirms a recipient's number when its code arrives from that number. The code is single
 * use. Sending it again (START also works) clears an earlier STOP.
 */
export async function redeemManagementCode(tx: Prisma.TransactionClient, code: string, contact: { id: string; phoneIndex: string }, now = new Date()): Promise<boolean> {
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return false;
  const row = await tx.managementRecipient.findUnique({ where: { codeHash: codeHash(code) }, select: { id: true, phoneIndex: true, codeExpiresAt: true } });
  if (!row || !row.codeExpiresAt || row.codeExpiresAt <= now || row.phoneIndex !== contact.phoneIndex) return false;
  const { count } = await tx.managementRecipient.updateMany({ where: { id: row.id, codeHash: codeHash(code) }, data: { codeHash: null, codeExpiresAt: null, contactId: contact.id, phoneVerifiedAt: now } });
  if (count === 0) return false;
  await tx.whatsAppContact.update({ where: { id: contact.id }, data: { optedOutAt: null } });
  await recordAudit({ actorType: "SYSTEM", actorId: null, action: "management_recipient.confirmed", entityType: "ManagementRecipient", entityId: row.id }, tx);
  return true;
}
