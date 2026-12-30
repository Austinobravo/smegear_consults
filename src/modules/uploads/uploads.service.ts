import "server-only";

import { createHash } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { Permission } from "@/lib/rbac/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getDocumentStorage, type StoredFile } from "@/lib/storage";
import { recordAudit } from "@/modules/audit/audit.service";
import { ownedApplications, ownedUploads, type RegistrationActor, uploadOwner } from "@/modules/registrations/actor";
import { uuidv7 } from "@/modules/registrations/ids";
import { SERVICE_SLUGS, type ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition, serviceDefinitions } from "@/registration-engine/definitions";
import { documentTypesOf, documentTypesOfAll } from "@/registration-engine/documents";

import { checkFile, type FileRejection, REJECTION_MESSAGES } from "./file-check";

/** Staged (not yet attached) uploads one actor may hold at a time. */
export const MAX_STAGED_UPLOADS = 100;

/** Statuses an application accepts new files in: a draft, or corrections staff asked for. */
const OPEN_FOR_UPLOADS = ["DRAFT", "ACTION_REQUIRED"] as const;
/** Statuses staff can amend submitted answers in, replacing files too (same list as AMENDABLE_STATUSES). */
const OPEN_FOR_STAFF_REPLACEMENT = ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"] as const;

export type UploadFailure =
  | { ok: false; reason: "storage_unavailable" | "storage_failed" | "too_many_staged" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number }
  | { ok: false; reason: "not_found" | "invalid_status" | "invalid_document_type" }
  | { ok: false; reason: "invalid_file"; rejection: FileRejection; message: string };

export type StagedUpload = {
  id: string;
  filename: string;
  bytes: number;
  mime: string;
  documentType: string;
  applicationId: string | null;
  expiresAt: Date;
};

const isServiceSlug = (slug: string): slug is ServiceSlug => (SERVICE_SLUGS as readonly string[]).includes(slug);
const actorKey = (actor: RegistrationActor) => `${actor.type}:${actor.id}`;

const storedFile = (upload: { cloudinaryPublicId: string; resourceType: "IMAGE" | "RAW"; format: string }): StoredFile => ({
  publicId: upload.cloudinaryPublicId,
  resourceType: upload.resourceType,
  format: upload.format,
});

/**
 * Validates and stores one file, staged for later attachment.
 *
 * Order matters because storage cannot join a database transaction: the row is
 * written first (STAGED, with an expiry), then the bytes go to Cloudinary. If
 * the upload fails the row is marked FAILED; if the process dies in between,
 * the row simply expires. Either way the cleanup job removes whatever reached
 * Cloudinary, so no file is ever stored without a row that tracks it.
 */
export async function stageUpload(
  actor: RegistrationActor,
  input: {
    filename: string;
    declaredType?: string | null;
    data: Uint8Array;
    documentType: string;
    applicationId?: string | null;
    meta?: RequestMeta;
    /**
     * Staff (registrations.update, checked by the route) replacing a file of a
     * submitted application they may amend, whoever owns it. The new file is
     * staff-owned and tied to that application and document type.
     */
    staffReplacement?: boolean;
  },
): Promise<{ ok: true; upload: StagedUpload } | UploadFailure> {
  const storage = getDocumentStorage();
  if (!storage) return { ok: false, reason: "storage_unavailable" };
  // Counted before any parsing, so rejected files use up the allowance too.
  const limit = await consumeRateLimit(`upload:${actorKey(actor)}`, RATE_LIMITS.uploadActor);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const db = getDb();
  let accepted: ReturnType<typeof documentTypesOf>;
  let folder: string;
  const env = getEnv();
  if (input.applicationId) {
    const replacement = input.staffReplacement === true;
    if (replacement && actor.type !== "ADMIN") throw new Error("Only staff replace files on submitted applications");
    const application = await db.registrationApplication.findFirst({
      where: { id: input.applicationId, deletedAt: null, ...(replacement ? {} : ownedApplications(actor)) },
      select: { reference: true, status: true, service: { select: { slug: true } } },
    });
    if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
    const open: readonly string[] = replacement ? OPEN_FOR_STAFF_REPLACEMENT : OPEN_FOR_UPLOADS;
    if (!open.includes(application.status)) return { ok: false, reason: "invalid_status" };
    accepted = documentTypesOf(getServiceDefinition(application.service.slug));
    folder = `${env.CLOUDINARY_FOLDER}/applications/${application.reference}/${input.documentType}`;
  } else {
    accepted = documentTypesOfAll(Object.values(serviceDefinitions));
    folder = `${env.CLOUDINARY_FOLDER}/staging/${input.documentType}`;
  }
  const kinds = accepted.get(input.documentType);
  if (!kinds) return { ok: false, reason: "invalid_document_type" };

  const checked = await checkFile(
    { name: input.filename, declaredType: input.declaredType, data: input.data },
    { maxBytes: env.UPLOAD_MAX_FILE_BYTES, kinds },
  );
  if (!checked.ok) {
    return { ok: false, reason: "invalid_file", rejection: checked.reason, message: REJECTION_MESSAGES[checked.reason] };
  }

  const staged = await db.upload.count({
    where: { status: "STAGED", deletedAt: null, expiresAt: { gt: new Date() }, ...ownedUploads(actor) },
  });
  if (staged >= MAX_STAGED_UPLOADS) return { ok: false, reason: "too_many_staged" };

  const id = uuidv7();
  const file = checked.file;
  // Raw files keep their extension in the id, so downloads are named correctly.
  const publicId = `${folder}/${id}${file.resourceType === "RAW" ? `.${file.format}` : ""}`;
  const expiresAt = new Date(Date.now() + env.STAGED_UPLOAD_TTL_HOURS * 3_600_000);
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
      applicationId: input.applicationId ?? null,
      documentType: input.documentType,
      expiresAt,
      ...uploadOwner(actor),
    },
  });

  try {
    await storage.put({ publicId, resourceType: file.resourceType, format: file.format, data: input.data, mime: file.mime });
  } catch {
    // The file may or may not have reached Cloudinary; the cleanup job removes FAILED rows' files either way.
    await db.upload.update({ where: { id }, data: { status: "FAILED" } });
    return { ok: false, reason: "storage_failed" };
  }

  return {
    ok: true,
    upload: {
      id,
      filename: file.filename,
      bytes: input.data.byteLength,
      mime: file.mime,
      documentType: input.documentType,
      applicationId: input.applicationId ?? null,
      expiresAt,
    },
  };
}

/**
 * Removes a staged file its owner no longer wants. Attached files belong to an
 * application and cannot be deleted here. The row is claimed first (DELETED,
 * file removal pending), so a submission cannot attach it mid-delete.
 */
export async function deleteUpload(
  actor: RegistrationActor,
  uploadId: string,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "invalid_status" }> {
  const db = getDb();
  const upload = await db.upload.findFirst({ where: { id: uploadId, ...ownedUploads(actor) } });
  if (!upload || upload.status === "DELETED") return { ok: false, reason: "not_found" };
  if (upload.status !== "STAGED" && upload.status !== "FAILED") return { ok: false, reason: "invalid_status" };

  const { count } = await db.upload.updateMany({
    where: { id: upload.id, status: upload.status },
    data: { status: "DELETED", deletedAt: null },
  });
  if (count === 0) return { ok: false, reason: "invalid_status" };

  const storage = getDocumentStorage();
  if (storage) {
    try {
      await storage.remove(storedFile(upload));
      await db.upload.update({ where: { id: upload.id }, data: { deletedAt: new Date() } });
    } catch {
      // Left as DELETED with no deletedAt: the cleanup job retries the removal.
    }
  }
  return { ok: true };
}

export type CleanupResult = { examined: number; removed: number; failed: number };

/**
 * Deletes from storage every file that should no longer exist: staged uploads
 * past their expiry, failed uploads, and deletions whose file removal has not
 * succeeded yet. Safe to run concurrently and repeatedly.
 */
export async function cleanupUploads({ limit = 100, now = new Date() } = {}): Promise<CleanupResult> {
  const storage = getDocumentStorage();
  const db = getDb();
  const due: Prisma.UploadWhereInput = {
    OR: [
      { status: "STAGED", expiresAt: { lt: now } },
      { status: "FAILED" },
      { status: "DELETED", deletedAt: null },
    ],
  };
  const candidates = await db.upload.findMany({ where: due, orderBy: { createdAt: "asc" }, take: limit });
  const result: CleanupResult = { examined: candidates.length, removed: 0, failed: 0 };
  if (!storage) {
    result.failed = candidates.length;
    return result;
  }

  for (const upload of candidates) {
    // Claim: only a row still due moves to "removal pending", so an attach that won the race is left alone.
    const { count } = await db.upload.updateMany({
      where: { id: upload.id, ...due },
      data: { status: "DELETED", deletedAt: null },
    });
    if (count === 0) continue;
    try {
      await storage.remove(storedFile(upload));
      await db.upload.update({ where: { id: upload.id }, data: { deletedAt: new Date() } });
      result.removed += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

// ─── Signed links ────────────────────────────────────────────────────────────

export type SignedLink = { ok: true; url: string; expiresAt: Date };
export type LinkFailure =
  | { ok: false; reason: "not_found" | "forbidden" | "storage_unavailable" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

export async function signStoredFile(
  viewerKey: string,
  upload: { cloudinaryPublicId: string; resourceType: "IMAGE" | "RAW"; format: string },
): Promise<SignedLink | LinkFailure> {
  const storage = getDocumentStorage();
  if (!storage) return { ok: false, reason: "storage_unavailable" };
  const limit = await consumeRateLimit(`document-link:${viewerKey}`, RATE_LIMITS.documentLinkActor);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  const expiresAt = new Date(Date.now() + getEnv().SIGNED_URL_TTL_SECONDS * 1000);
  return { ok: true, url: storage.signedUrl(storedFile(upload), { expiresAt }), expiresAt };
}

/** A short-lived link to one of the actor's own uploads, staged or attached. */
export async function uploadLink(actor: RegistrationActor, uploadId: string): Promise<SignedLink | LinkFailure> {
  const upload = await getDb().upload.findFirst({
    where: { id: uploadId, status: { in: ["STAGED", "ATTACHED"] }, deletedAt: null, ...ownedUploads(actor) },
  });
  if (!upload) return { ok: false, reason: "not_found" };
  return signStoredFile(actorKey(actor), upload);
}

export type DocumentViewer =
  | { kind: "owner"; actor: RegistrationActor }
  | { kind: "staff"; adminId: string; permissions: ReadonlySet<Permission> };

/**
 * A short-lived link to a document attached to an application: for the
 * application's owner, or for staff with `documents.read`. Every link issued is audited.
 */
export async function documentLink(
  viewer: DocumentViewer,
  documentId: string,
  meta?: RequestMeta,
): Promise<SignedLink | LinkFailure> {
  if (viewer.kind === "staff" && !viewer.permissions.has("documents.read")) return { ok: false, reason: "forbidden" };
  const document = await getDb().registrationDocument.findFirst({
    where: {
      id: documentId,
      upload: { status: "ATTACHED", deletedAt: null },
      application: viewer.kind === "owner" ? { deletedAt: null, ...ownedApplications(viewer.actor) } : undefined,
    },
    select: { id: true, applicationId: true, documentType: true, upload: true },
  });
  if (!document) return { ok: false, reason: "not_found" };

  const viewerKey = viewer.kind === "owner" ? actorKey(viewer.actor) : `ADMIN:${viewer.adminId}`;
  const link = await signStoredFile(viewerKey, document.upload);
  if (link.ok) {
    await recordAudit({
      actorType: viewer.kind === "owner" ? viewer.actor.type : "ADMIN",
      actorId: viewer.kind === "owner" ? viewer.actor.id : viewer.adminId,
      action: "document.link_issued",
      entityType: "RegistrationDocument",
      entityId: document.id,
      meta,
      metadata: { applicationId: document.applicationId, documentType: document.documentType },
    });
  }
  return link;
}

// ─── Viewing a file from the form ────────────────────────────────────────────

export type FormFileViewer = { kind: "owner"; actor: RegistrationActor } | { kind: "staff"; adminId: string };
export type ViewedFile = { ok: true; body: ReadableStream<Uint8Array>; mime: string; filename: string; bytes: number };

/** How long to wait for storage before giving up on showing a file. */
const VIEW_TIMEOUT_MS = 15_000;

/**
 * The bytes of a file shown in an application's form, so it can be previewed
 * from our own origin (the page's image policy allows only that). Allowed for:
 * - a file attached to this application: its owner, or staff (the route
 *   requires `documents.read`); every view is audited, as for a download link;
 * - a staged file the viewer uploaded themselves, for this application.
 */
export async function viewFormFile(
  viewer: FormFileViewer,
  applicationId: string,
  uploadId: string,
  meta?: RequestMeta,
): Promise<ViewedFile | LinkFailure | { ok: false; reason: "storage_failed" }> {
  const db = getDb();
  const upload = await db.upload.findFirst({
    where: { id: uploadId, status: { in: ["STAGED", "ATTACHED"] }, deletedAt: null },
    select: {
      id: true,
      status: true,
      cloudinaryPublicId: true,
      resourceType: true,
      format: true,
      bytes: true,
      detectedMime: true,
      originalFilename: true,
      applicationId: true,
      ownerUserId: true,
      ownerAdminId: true,
      ownerApiClientId: true,
      document: { select: { id: true, applicationId: true, documentType: true } },
    },
  });
  if (!upload) return { ok: false, reason: "not_found" };

  const actor: RegistrationActor = viewer.kind === "owner" ? viewer.actor : { type: "ADMIN", id: viewer.adminId };
  const attachedHere = upload.status === "ATTACHED" && upload.document?.applicationId === applicationId;
  let allowed = false;
  if (attachedHere) {
    allowed =
      viewer.kind === "staff" ||
      (await db.registrationApplication.count({ where: { id: applicationId, deletedAt: null, ...ownedApplications(viewer.actor) } })) === 1;
  } else if (upload.status === "STAGED") {
    const owner = uploadOwner(actor);
    const mine = Object.entries(owner).every(([key, id]) => upload[key as keyof typeof owner] === id);
    allowed = mine && (upload.applicationId === null || upload.applicationId === applicationId);
  }
  // Not found rather than forbidden: whether a file exists is not given away.
  if (!allowed) return { ok: false, reason: "not_found" };

  const link = await signStoredFile(actorKey(actor), upload);
  if (!link.ok) return link;
  let response: Response;
  try {
    response = await fetch(link.url, { signal: AbortSignal.timeout(VIEW_TIMEOUT_MS), cache: "no-store" });
  } catch {
    return { ok: false, reason: "storage_failed" };
  }
  if (!response.ok || !response.body) return { ok: false, reason: "storage_failed" };

  if (attachedHere && upload.document) {
    await recordAudit({
      actorType: actor.type,
      actorId: actor.id,
      action: "document.viewed",
      entityType: "RegistrationDocument",
      entityId: upload.document.id,
      meta,
      metadata: { applicationId, documentType: upload.document.documentType },
    });
  }
  // The type checked when the file was uploaded, never what storage says.
  return { ok: true, body: response.body, mime: upload.detectedMime, filename: upload.originalFilename, bytes: upload.bytes };
}
