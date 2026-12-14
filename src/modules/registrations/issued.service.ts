import "server-only";

import { createHash } from "node:crypto";

import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getDocumentStorage } from "@/lib/storage";
import { recordAudit } from "@/modules/audit/audit.service";
import { checkFile, type FileRejection, REJECTION_MESSAGES } from "@/modules/uploads/file-check";
import { SERVICE_SLUGS, type ServiceSlug } from "@/registration-engine/catalogue";
import { ISSUED_OUTPUTS, ISSUING_STATUSES, isIssuedDocumentType, normalizeRegistrationNumber } from "@/registration-engine/issued";
import { DOCUMENT_KINDS } from "@/registration-engine/uploads";

import { documentSelect, toDocument } from "./dto";
import { uuidv7 } from "./ids";

/**
 * What SME GEAR delivers on completion: certificates and reports staff attach
 * to an approved or completed application, and the registration number. The
 * applicant (or the partner who applied for them) downloads them through the
 * usual document endpoints, where they are marked `source: "issued"`.
 */

export type IssueFailure =
  | { ok: false; reason: "not_found" | "invalid_status" | "invalid_document_type" | "storage_unavailable" | "storage_failed" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number }
  | { ok: false; reason: "invalid_file"; rejection: FileRejection; message: string };

type Staff = { adminId: string };

const isServiceSlug = (slug: string): slug is ServiceSlug => (SERVICE_SLUGS as readonly string[]).includes(slug);
const canIssue = (status: string) => (ISSUING_STATUSES as readonly string[]).includes(status);

async function issuingApplication(applicationId: string) {
  const application = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    select: { id: true, reference: true, status: true, service: { select: { slug: true } } },
  });
  if (!application || !isServiceSlug(application.service.slug)) return null;
  return { ...application, slug: application.service.slug };
}

/**
 * Stores one issued document. A new file of the same type replaces the current
 * one (the old one is kept as history), except `other_document`, of which there
 * may be several. Storage cannot join a transaction, so the row is written
 * first and only becomes ATTACHED once the bytes are stored; anything left
 * behind is removed by the upload cleanup job.
 */
export async function issueDocument(
  staff: Staff,
  input: { applicationId: string; documentType: string; filename: string; declaredType?: string | null; data: Uint8Array; meta?: RequestMeta; requestId?: string },
): Promise<{ ok: true; document: ReturnType<typeof toDocument>; replaced: boolean } | IssueFailure> {
  const storage = getDocumentStorage();
  if (!storage) return { ok: false, reason: "storage_unavailable" };
  const application = await issuingApplication(input.applicationId);
  if (!application) return { ok: false, reason: "not_found" };
  if (!canIssue(application.status)) return { ok: false, reason: "invalid_status" };
  if (!isIssuedDocumentType(application.slug, input.documentType)) return { ok: false, reason: "invalid_document_type" };

  const limit = await consumeRateLimit(`upload:ADMIN:${staff.adminId}`, RATE_LIMITS.uploadActor);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const env = getEnv();
  const checked = await checkFile(
    { name: input.filename, declaredType: input.declaredType, data: input.data },
    { maxBytes: env.UPLOAD_MAX_FILE_BYTES, kinds: DOCUMENT_KINDS },
  );
  if (!checked.ok) return { ok: false, reason: "invalid_file", rejection: checked.reason, message: REJECTION_MESSAGES[checked.reason] };

  const db = getDb();
  const id = uuidv7();
  const file = checked.file;
  const folder = `${env.CLOUDINARY_FOLDER}/applications/${application.reference}/issued/${input.documentType}`;
  const publicId = `${folder}/${id}${file.resourceType === "RAW" ? `.${file.format}` : ""}`;
  await db.upload.create({
    data: {
      id,
      cloudinaryPublicId: publicId,
      resourceType: file.resourceType,
      format: file.format,
      bytes: input.data.byteLength,
      sha256: createHash("sha256").update(input.data).digest("hex"),
      detectedMime: file.mime,
      originalFilename: file.filename,
      status: "STAGED",
      applicationId: application.id,
      documentType: input.documentType,
      expiresAt: new Date(Date.now() + env.STAGED_UPLOAD_TTL_HOURS * 3_600_000),
      ownerAdminId: staff.adminId,
    },
  });
  try {
    await storage.put({ publicId, resourceType: file.resourceType, format: file.format, data: input.data, mime: file.mime });
  } catch {
    await db.upload.update({ where: { id }, data: { status: "FAILED" } });
    return { ok: false, reason: "storage_failed" };
  }

  const attached = await db.$transaction(async (tx) => {
    // The application may have moved on while the file was uploading.
    const still = await tx.registrationApplication.count({ where: { id: application.id, deletedAt: null, status: { in: [...ISSUING_STATUSES] } } });
    if (still === 0) return null;
    await tx.upload.update({ where: { id }, data: { status: "ATTACHED", expiresAt: null } });
    const previous =
      input.documentType === "other_document"
        ? null
        : await tx.registrationDocument.findFirst({
            where: { applicationId: application.id, source: "ISSUED", documentType: input.documentType, supersededById: null, upload: { status: "ATTACHED" } },
            select: { id: true },
          });
    const document = await tx.registrationDocument.create({
      data: {
        applicationId: application.id,
        documentType: input.documentType,
        source: "ISSUED",
        uploadId: id,
        issuedById: staff.adminId,
        reviewStatus: "ACCEPTED",
      },
      select: { ...documentSelect, id: true },
    });
    if (previous) await tx.registrationDocument.update({ where: { id: previous.id }, data: { supersededById: document.id } });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "registration.document_issued",
        entityType: "RegistrationApplication",
        entityId: application.id,
        meta: input.meta,
        requestId: input.requestId,
        metadata: { reference: application.reference, documentId: document.id, documentType: input.documentType, replaced: Boolean(previous) },
      },
      tx,
    );
    return { document: toDocument(document), replaced: Boolean(previous) };
  });
  if (!attached) {
    // Not attached: the cleanup job removes the stored file.
    await db.upload.update({ where: { id }, data: { status: "FAILED" } });
    return { ok: false, reason: "invalid_status" };
  }
  return { ok: true, ...attached };
}

/**
 * Withdraws an issued document attached by mistake. It disappears from every
 * document list, its file is removed from storage, and the action is audited.
 * Any version it replaced stays replaced: upload the right file instead.
 */
export async function withdrawIssuedDocument(
  staff: Staff,
  input: { applicationId: string; documentId: string; meta?: RequestMeta; requestId?: string },
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "invalid_status" }> {
  const application = await issuingApplication(input.applicationId);
  if (!application) return { ok: false, reason: "not_found" };
  if (!canIssue(application.status)) return { ok: false, reason: "invalid_status" };
  const db = getDb();
  const document = await db.registrationDocument.findFirst({
    where: { id: input.documentId, applicationId: application.id, source: "ISSUED", upload: { status: "ATTACHED" } },
    select: { id: true, documentType: true, upload: { select: { id: true, cloudinaryPublicId: true, resourceType: true, format: true } } },
  });
  if (!document) return { ok: false, reason: "not_found" };

  const withdrawn = await db.$transaction(async (tx) => {
    const { count } = await tx.upload.updateMany({ where: { id: document.upload.id, status: "ATTACHED" }, data: { status: "DELETED", deletedAt: null } });
    if (count === 0) return false;
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "registration.document_withdrawn",
        entityType: "RegistrationApplication",
        entityId: application.id,
        meta: input.meta,
        requestId: input.requestId,
        metadata: { reference: application.reference, documentId: document.id, documentType: document.documentType },
      },
      tx,
    );
    return true;
  });
  if (!withdrawn) return { ok: false, reason: "not_found" };

  const storage = getDocumentStorage();
  if (storage) {
    try {
      await storage.remove({ publicId: document.upload.cloudinaryPublicId, resourceType: document.upload.resourceType, format: document.upload.format });
      await db.upload.update({ where: { id: document.upload.id }, data: { deletedAt: new Date() } });
    } catch {
      // Left as DELETED without deletedAt: the cleanup job retries.
    }
  }
  return { ok: true };
}

/** Records or corrects the registration number of an approved or completed application. */
export async function recordRegistrationNumber(
  staff: Staff,
  input: { applicationId: string; registrationNumber: string; meta?: RequestMeta; requestId?: string },
): Promise<
  | { ok: true; registrationNumber: string }
  | { ok: false; reason: "not_found" | "invalid_status" }
  | { ok: false; reason: "invalid"; issues: { path: string; message: string }[] }
> {
  const application = await issuingApplication(input.applicationId);
  if (!application) return { ok: false, reason: "not_found" };
  if (!canIssue(application.status)) return { ok: false, reason: "invalid_status" };
  const number = normalizeRegistrationNumber(input.registrationNumber);
  if (!number) {
    const { numberLabel, numberExample } = ISSUED_OUTPUTS[application.slug];
    return { ok: false, reason: "invalid", issues: [{ path: "registrationNumber", message: `Enter the ${numberLabel}, for example ${numberExample}.` }] };
  }
  const db = getDb();
  await db.$transaction(async (tx) => {
    const before = await tx.registrationApplication.findUniqueOrThrow({ where: { id: application.id }, select: { registrationNumber: true } });
    await tx.registrationApplication.update({ where: { id: application.id }, data: { registrationNumber: number } });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "registration.number_recorded",
        entityType: "RegistrationApplication",
        entityId: application.id,
        meta: input.meta,
        requestId: input.requestId,
        metadata: { reference: application.reference, corrected: before.registrationNumber !== null && before.registrationNumber !== number },
      },
      tx,
    );
  });
  return { ok: true, registrationNumber: number };
}
