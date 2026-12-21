import "server-only";

import type { Prisma, WhatsAppTemplateCategory, WhatsAppTemplateStatus } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getWhatsAppProvider, WhatsAppProviderError } from "@/lib/whatsapp/provider";
import { recordAudit } from "@/modules/audit/audit.service";

import { isTemplatePurpose, parseTemplateBody, TEMPLATE_NAME_PATTERN, TEMPLATE_PURPOSES } from "./template-rules";

/**
 * Message templates. Admins write them here; Meta reviews them; an approved template becomes
 * ACTIVE for its purpose (automatically when it is the first, or by choice). Only the ACTIVE
 * template for a purpose is ever sent. Every change is audited.
 */

type Context = { meta?: RequestMeta; requestId?: string };
type Admin = { adminId: string };

export type TemplateView = {
  id: string;
  purpose: string;
  purposeLabel: string;
  name: string;
  language: string;
  category: WhatsAppTemplateCategory;
  status: WhatsAppTemplateStatus;
  body: string;
  rejectionReason: string | null;
  providerStatus: string | null;
  submittedAt: Date | null;
  lastSyncedAt: Date | null;
  updatedAt: Date;
  updatedBy: string | null;
};

const select = {
  id: true,
  purpose: true,
  name: true,
  language: true,
  category: true,
  status: true,
  body: true,
  rejectionReason: true,
  providerStatus: true,
  submittedAt: true,
  lastSyncedAt: true,
  updatedAt: true,
  updatedBy: { select: { fullName: true } },
} satisfies Prisma.WhatsAppTemplateSelect;

function toView(row: Prisma.WhatsAppTemplateGetPayload<{ select: typeof select }>): TemplateView {
  return {
    ...row,
    purposeLabel: isTemplatePurpose(row.purpose) ? TEMPLATE_PURPOSES[row.purpose] : row.purpose,
    updatedBy: row.updatedBy?.fullName ?? null,
  };
}

export async function listTemplates(): Promise<TemplateView[]> {
  const rows = await getDb().whatsAppTemplate.findMany({ select, orderBy: [{ purpose: "asc" }, { createdAt: "asc" }] });
  return rows.map(toView);
}

export type TemplateInput = { purpose: string; name: string; language: string; category: WhatsAppTemplateCategory; body: string };
export type TemplateFailure =
  | { ok: false; reason: "invalid"; errors: { path: string; message: string }[] }
  | { ok: false; reason: "not_found" | "name_taken" | "not_editable" | "not_submittable" | "not_approved" | "not_configured" }
  | { ok: false; reason: "provider"; code: string };

function validate(input: TemplateInput): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = [];
  if (!isTemplatePurpose(input.purpose)) errors.push({ path: "purpose", message: "Choose what the template is for." });
  if (!TEMPLATE_NAME_PATTERN.test(input.name)) errors.push({ path: "name", message: "Use lower-case letters, digits and underscores only." });
  const parsed = parseTemplateBody(input.body, input.purpose);
  if (!parsed.ok) for (const message of parsed.errors) errors.push({ path: "body", message });
  return errors;
}

async function audit(tx: Prisma.TransactionClient, admin: Admin, action: string, id: string, metadata: Record<string, unknown>, context: Context) {
  await recordAudit({ actorType: "ADMIN", actorId: admin.adminId, action, entityType: "WhatsAppTemplate", entityId: id, meta: context.meta, requestId: context.requestId, metadata }, tx);
}

const nameTaken = async (name: string, language: string, except?: string) =>
  (await getDb().whatsAppTemplate.count({ where: { name, language, ...(except ? { id: { not: except } } : {}) } })) > 0;

export async function createTemplate(admin: Admin, input: TemplateInput, context: Context = {}): Promise<{ ok: true; template: TemplateView } | TemplateFailure> {
  const errors = validate(input);
  if (errors.length > 0) return { ok: false, reason: "invalid", errors };
  if (await nameTaken(input.name, input.language)) return { ok: false, reason: "name_taken" };
  const row = await getDb().$transaction(async (tx) => {
    const created = await tx.whatsAppTemplate.create({ data: { ...input, body: input.body.replace(/\r\n?/g, "\n").trim(), updatedById: admin.adminId }, select });
    await audit(tx, admin, "whatsapp_template.created", created.id, { name: created.name, purpose: created.purpose }, context);
    return created;
  });
  return { ok: true, template: toView(row) };
}

/** Drafts and rejected templates can be changed; a changed rejected template is a draft again. */
export async function updateTemplate(admin: Admin, id: string, input: TemplateInput, context: Context = {}): Promise<{ ok: true; template: TemplateView } | TemplateFailure> {
  const db = getDb();
  const current = await db.whatsAppTemplate.findUnique({ where: { id }, select: { status: true } });
  if (!current) return { ok: false, reason: "not_found" };
  if (current.status !== "DRAFT" && current.status !== "REJECTED") return { ok: false, reason: "not_editable" };
  const errors = validate(input);
  if (errors.length > 0) return { ok: false, reason: "invalid", errors };
  if (await nameTaken(input.name, input.language, id)) return { ok: false, reason: "name_taken" };
  const row = await db.$transaction(async (tx) => {
    const { count } = await tx.whatsAppTemplate.updateMany({
      where: { id, status: current.status },
      data: { ...input, body: input.body.replace(/\r\n?/g, "\n").trim(), status: "DRAFT", rejectionReason: null, providerTemplateId: null, providerStatus: null, updatedById: admin.adminId },
    });
    if (count === 0) return null;
    await audit(tx, admin, "whatsapp_template.updated", id, { name: input.name, purpose: input.purpose }, context);
    return tx.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select });
  });
  return row ? { ok: true, template: toView(row) } : { ok: false, reason: "not_editable" };
}

/** Sends a draft to Meta for review. */
export async function submitTemplate(admin: Admin, id: string, context: Context = {}): Promise<{ ok: true; template: TemplateView } | TemplateFailure> {
  const provider = getWhatsAppProvider();
  if (!provider) return { ok: false, reason: "not_configured" };
  const db = getDb();
  const template = await db.whatsAppTemplate.findUnique({ where: { id }, select: { status: true, name: true, language: true, category: true, body: true, purpose: true } });
  if (!template) return { ok: false, reason: "not_found" };
  if (template.status !== "DRAFT") return { ok: false, reason: "not_submittable" };
  const parsed = parseTemplateBody(template.body, template.purpose);
  if (!parsed.ok) return { ok: false, reason: "invalid", errors: parsed.errors.map((message) => ({ path: "body", message })) };
  let result: { id: string; status: string; category: string };
  try {
    result = await provider.createTemplate({ name: template.name, language: template.language, category: template.category, body: parsed.numbered, examples: parsed.examples });
  } catch (error) {
    return { ok: false, reason: "provider", code: error instanceof WhatsAppProviderError ? error.code : "unexpected_error" };
  }
  const now = new Date();
  const category = (["UTILITY", "MARKETING", "AUTHENTICATION"] as const).find((c) => c === result.category) ?? template.category;
  const row = await db.$transaction(async (tx) => {
    await tx.whatsAppTemplate.update({
      where: { id },
      data: { status: "SUBMITTED", providerTemplateId: result.id, providerStatus: result.status, category, submittedAt: now, lastSyncedAt: now, updatedById: admin.adminId },
    });
    await audit(tx, admin, "whatsapp_template.submitted", id, { name: template.name }, context);
    await applyProviderStatus(tx, id, result.status, null, admin, context);
    return tx.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select });
  });
  return { ok: true, template: toView(row) };
}

/** Meta's word for a template's state, applied to ours. Approval of the first template for a purpose activates it. */
async function applyProviderStatus(tx: Prisma.TransactionClient, id: string, providerStatus: string, rejectedReason: string | null, admin: Admin | null, context: Context) {
  const row = await tx.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select: { status: true, purpose: true, name: true } });
  if (row.status === "ARCHIVED" || row.status === "DRAFT") return;
  let next: WhatsAppTemplateStatus = row.status;
  if (providerStatus === "APPROVED") {
    if (row.status !== "ACTIVE") {
      const active = await tx.whatsAppTemplate.count({ where: { purpose: row.purpose, status: "ACTIVE" } });
      next = active === 0 ? "ACTIVE" : "APPROVED";
    }
  } else if (providerStatus === "REJECTED" || providerStatus === "PAUSED" || providerStatus === "DISABLED") {
    next = "REJECTED";
  } else if (providerStatus === "PENDING" || providerStatus === "IN_APPEAL") {
    next = "SUBMITTED";
  }
  const reason = next === "REJECTED" ? (rejectedReason ?? (providerStatus === "REJECTED" ? "Rejected by Meta" : `${providerStatus.toLowerCase()} by Meta`)) : null;
  await tx.whatsAppTemplate.update({ where: { id }, data: { status: next, providerStatus, rejectionReason: reason, lastSyncedAt: new Date() } });
  if (next !== row.status) {
    await recordAudit(
      {
        actorType: admin ? "ADMIN" : "SYSTEM",
        actorId: admin?.adminId ?? null,
        action: "whatsapp_template.status_changed",
        entityType: "WhatsAppTemplate",
        entityId: id,
        meta: context.meta,
        requestId: context.requestId,
        metadata: { name: row.name, from: row.status, to: next, providerStatus },
      },
      tx,
    );
  }
}

/** Pulls review results from Meta for every submitted or approved template. */
export async function syncTemplates(admin: Admin | null, context: Context = {}): Promise<{ ok: true; updated: number } | TemplateFailure> {
  const provider = getWhatsAppProvider();
  if (!provider) return { ok: false, reason: "not_configured" };
  let remote;
  try {
    remote = await provider.listTemplates();
  } catch (error) {
    return { ok: false, reason: "provider", code: error instanceof WhatsAppProviderError ? error.code : "unexpected_error" };
  }
  const byKey = new Map(remote.map((t) => [`${t.name}|${t.language}`, t]));
  const db = getDb();
  const local = await db.whatsAppTemplate.findMany({ where: { status: { in: ["SUBMITTED", "APPROVED", "ACTIVE", "REJECTED"] } }, select: { id: true, name: true, language: true, providerStatus: true } });
  let updated = 0;
  for (const template of local) {
    const match = byKey.get(`${template.name}|${template.language}`);
    if (!match) continue;
    await db.$transaction(async (tx) => {
      await applyProviderStatus(tx, template.id, match.status, match.rejectedReason, admin, context);
      if (match.id && match.id !== "") await tx.whatsAppTemplate.update({ where: { id: template.id }, data: { providerTemplateId: match.id } });
    });
    if (match.status !== template.providerStatus) updated++;
  }
  return { ok: true, updated };
}

/** Makes an approved template the one sent for its purpose. */
export async function activateTemplate(admin: Admin, id: string, context: Context = {}): Promise<{ ok: true; template: TemplateView } | TemplateFailure> {
  const db = getDb();
  const template = await db.whatsAppTemplate.findUnique({ where: { id }, select: { status: true, purpose: true, name: true } });
  if (!template) return { ok: false, reason: "not_found" };
  if (template.status === "ACTIVE") return { ok: true, template: toView(await db.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select })) };
  if (template.status !== "APPROVED") return { ok: false, reason: "not_approved" };
  const row = await db.$transaction(async (tx) => {
    await tx.whatsAppTemplate.updateMany({ where: { purpose: template.purpose, status: "ACTIVE" }, data: { status: "APPROVED" } });
    await tx.whatsAppTemplate.update({ where: { id }, data: { status: "ACTIVE", updatedById: admin.adminId } });
    await audit(tx, admin, "whatsapp_template.activated", id, { name: template.name, purpose: template.purpose }, context);
    return tx.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select });
  });
  return { ok: true, template: toView(row) };
}

/** Takes a template out of use. It stays listed (and in the audit log); it is never deleted. */
export async function archiveTemplate(admin: Admin, id: string, context: Context = {}): Promise<{ ok: true; template: TemplateView } | TemplateFailure> {
  const db = getDb();
  const template = await db.whatsAppTemplate.findUnique({ where: { id }, select: { name: true } });
  if (!template) return { ok: false, reason: "not_found" };
  const row = await db.$transaction(async (tx) => {
    await tx.whatsAppTemplate.update({ where: { id }, data: { status: "ARCHIVED", updatedById: admin.adminId } });
    await audit(tx, admin, "whatsapp_template.archived", id, { name: template.name }, context);
    return tx.whatsAppTemplate.findUniqueOrThrow({ where: { id }, select });
  });
  return { ok: true, template: toView(row) };
}
