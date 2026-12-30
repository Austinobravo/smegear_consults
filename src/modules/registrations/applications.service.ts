import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher, keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";
import { recordApplicationEvent } from "@/modules/events/application-events";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { type ServiceSlug, SERVICE_SLUGS } from "@/registration-engine/catalogue";
import { type FormProgress, progress, pruneHidden, walkFields, topLevelFields } from "@/registration-engine/conditions";
import { documentTypesOf } from "@/registration-engine/documents";
import { fieldLabel } from "@/registration-engine/labels";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { ISSUED_OUTPUTS, normalizeRegistrationNumber } from "@/registration-engine/issued";
import { type ApplicationStatus, canTransition } from "@/registration-engine/status";
import type { Field, FormValues, ServiceDefinition } from "@/registration-engine/types";
import { FILE_KINDS } from "@/registration-engine/uploads";

import { applicationOwner, historyActor, ownedApplications, ownedUploads, type RegistrationActor } from "./actor";
import { type DocumentLink, PersistContext, persisters } from "./persisters";
import { generateReference } from "./reference";
import type { StaffTargetStatus } from "./staff-statuses";
import { cleanDraft, type FieldIssue, validateSubmission } from "./validation";

export type RegistrationFailure =
  | "not_found"
  | "duplicate_external_reference"
  | "service_unavailable"
  | "invalid_status"
  | "conflict"
  | "invalid_draft"
  | "too_large"
  | "invalid"
  | "invalid_uploads"
  | "email_not_verified"
  | "unknown_customer";

export type Failure = { ok: false; reason: RegistrationFailure; issues?: FieldIssue[] };

/** Submission transactions write many rows; allow more than Prisma's 5 s default. */
const TRANSACTION_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

const draftContext = (applicationId: string) => fieldContext("registration_applications", "draft_data", applicationId);
const submittedContext = (applicationId: string) => fieldContext("registration_applications", "submitted_data", applicationId);

/** Statuses in which the applicant may change their answers: a draft, or corrections staff asked for. */
export const EDITABLE_STATUSES = ["DRAFT", "ACTION_REQUIRED"] as const satisfies readonly ApplicationStatus[];
export const isEditable = (status: ApplicationStatus) => (EDITABLE_STATUSES as readonly ApplicationStatus[]).includes(status);

/** After these, no correction can be requested, so the copy of the submitted answers is erased. */
const FINAL_STATUSES: readonly ApplicationStatus[] = ["APPROVED", "REJECTED", "COMPLETED", "CANCELLED"];

/** Thrown inside a transaction to roll it back with a typed result. */
class Abort extends Error {
  constructor(readonly failure: Failure) {
    super(failure.reason);
  }
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const isServiceSlug = (slug: string): slug is ServiceSlug => (SERVICE_SLUGS as readonly string[]).includes(slug);

async function findOwnedApplication(actor: RegistrationActor, applicationId: string) {
  return getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null, ...ownedApplications(actor) },
    select: {
      id: true,
      reference: true,
      status: true,
      version: true,
      draftData: true,
      draftSavedAt: true,
      submittedData: true,
      service: { select: { slug: true } },
    },
  });
}

/**
 * The answers being edited: the saved draft, or, while corrections are
 * requested and none have been saved yet, the answers last submitted.
 */
function readDraft(application: { id: string; status: ApplicationStatus; draftData: string | null; submittedData: string | null }): FormValues {
  if (application.draftData) {
    return JSON.parse(getCipher().decrypt(application.draftData, draftContext(application.id))) as FormValues;
  }
  if (application.status === "ACTION_REQUIRED" && application.submittedData) {
    return JSON.parse(getCipher().decrypt(application.submittedData, submittedContext(application.id))) as FormValues;
  }
  return {};
}

/** Every upload id in a validated submission, wherever it appears. */
function uploadIdsIn(definition: ServiceDefinition, data: unknown): string[] {
  const ids: string[] = [];
  const visit = (fields: ServiceDefinition["steps"][number]["sections"][number]["fields"], scope: unknown) => {
    if (!scope || typeof scope !== "object") return;
    const values = scope as Record<string, unknown>;
    for (const field of fields) {
      const value = values[field.key];
      if (field.type === "file" && Array.isArray(value)) ids.push(...(value as string[]));
      if (field.type === "group") {
        for (const item of field.repeat ? ((value as unknown[]) ?? []) : [value]) visit(field.fields, item);
      }
    }
  };
  visit(
    definition.steps.flatMap((s) => s.sections.flatMap((sec) => [...sec.fields])),
    data,
  );
  return ids;
}

// ---------------------------------------------------------------------------

export type DraftCreated = { ok: true; applicationId: string; reference: string; version: number };

/** Starts an application for a service, as a draft owned by the actor. */
export type DraftOptions = {
  serviceSlug: string;
  meta?: RequestMeta;
  /** API clients: their own identifier for the application, unique per client. */
  externalReference?: string;
  /** API clients: the person applying, who has no SME GEAR account. */
  guest?: { fullName: string; email: string; phone?: string };
  /** The privacy policy version the applicant accepted. */
  consentPolicyVersion?: string;
  /** Staff: the customer account this application is for (or send `guest` for someone without one). */
  customerId?: string;
};

export async function createDraft(actor: RegistrationActor, input: DraftOptions): Promise<DraftCreated | Failure> {
  if (!isServiceSlug(input.serviceSlug)) return { ok: false, reason: "not_found" };
  const definition = getServiceDefinition(input.serviceSlug);
  const db = getDb();
  const service = await db.registrationService.findUnique({
    where: { slug: input.serviceSlug },
    select: { id: true, code: true, isActive: true, currentVersion: true },
  });
  // The published version must be the one this code validates against.
  if (!service?.isActive || service.currentVersion !== definition.version) {
    return { ok: false, reason: "service_unavailable" };
  }
  const versionRow = await db.serviceDefinitionVersion.findUnique({
    where: { serviceId_version: { serviceId: service.id, version: service.currentVersion } },
    select: { id: true },
  });
  if (!versionRow) return { ok: false, reason: "service_unavailable" };
  if (input.externalReference !== undefined && actor.type !== "API_CLIENT") {
    throw new Error("Only API clients set an external reference");
  }
  if (input.customerId !== undefined && actor.type !== "ADMIN") throw new Error("Only staff apply for a customer");
  // Staff always apply for someone: a customer account, or a person without one.
  if (actor.type === "ADMIN" && Boolean(input.customerId) === Boolean(input.guest)) {
    throw new Error("Staff must name either a customer or a guest applicant");
  }
  if (input.customerId) {
    const customer = await db.user.findFirst({ where: { id: input.customerId, deletedAt: null }, select: { id: true } });
    if (!customer) return { ok: false, reason: "unknown_customer" };
  }
  if (input.externalReference) {
    const taken = await db.registrationApplication.findFirst({
      where: { apiClientId: actor.id, externalReference: input.externalReference },
      select: { id: true },
    });
    if (taken) return { ok: false, reason: "duplicate_external_reference" };
  }

  for (let attempt = 0; ; attempt++) {
    const reference = generateReference(service.code);
    try {
      const application = await db.$transaction(async (tx) => {
        const created = await tx.registrationApplication.create({
          data: {
            reference,
            serviceId: service.id,
            definitionVersionId: versionRow.id,
            status: "DRAFT",
            externalReference: input.externalReference ?? null,
            ...applicationOwner(actor),
            ...(input.customerId ? { applicantUserId: input.customerId } : {}),
            ...(input.guest ? { guestApplicant: { create: input.guest } } : {}),
          },
          select: { id: true, version: true },
        });
        if (input.consentPolicyVersion) {
          await tx.consentRecord.create({
            data: {
              applicationId: created.id,
              userId: actor.type === "USER" ? actor.id : (input.customerId ?? null),
              purpose: "registration_processing",
              policyVersion: input.consentPolicyVersion,
              ipHash: input.meta?.ip ? keyed.hashIp(input.meta.ip) : null,
            },
          });
        }
        await tx.registrationStatusHistory.create({
          data: { applicationId: created.id, fromStatus: null, toStatus: "DRAFT", ...historyActor(actor) },
        });
        await recordAudit(
          {
            actorType: actor.type,
            actorId: actor.id,
            action: "registration.draft_created",
            entityType: "RegistrationApplication",
            entityId: created.id,
            meta: input.meta,
            metadata: {
              reference,
              service: input.serviceSlug,
              ...(actor.type === "ADMIN" ? { onBehalfOf: input.customerId ? "customer" : "guest", customerId: input.customerId ?? null } : {}),
            },
          },
          tx,
        );
        return created;
      });
      return { ok: true, applicationId: application.id, reference, version: application.version };
    } catch (error) {
      // A reference collision is astronomically rare; try a fresh one.
      if (isUniqueViolation(error) && attempt < 3) continue;
      throw error;
    }
  }
}

export type DraftSaved = { ok: true; version: number; savedAt: Date; progress: FormProgress };

/**
 * Saves partial answers. The draft is validated leniently, stored encrypted,
 * and guarded by the version the client last saw.
 */
export async function saveDraft(
  actor: RegistrationActor,
  input: { applicationId: string; version: number; values: unknown },
): Promise<DraftSaved | Failure> {
  const application = await findOwnedApplication(actor, input.applicationId);
  if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
  if (!isEditable(application.status)) return { ok: false, reason: "invalid_status" };

  const slug = application.service.slug;
  const cleaned = cleanDraft(slug, input.values);
  if (!cleaned.ok) return { ok: false, reason: cleaned.reason };

  const savedAt = new Date();
  const { count } = await getDb().registrationApplication.updateMany({
    where: { id: application.id, version: input.version, status: application.status },
    data: {
      draftData: getCipher().encrypt(JSON.stringify(cleaned.values), draftContext(application.id)),
      draftSavedAt: savedAt,
      version: { increment: 1 },
    },
  });
  if (count === 0) return { ok: false, reason: "conflict" };
  return { ok: true, version: input.version + 1, savedAt, progress: progress(getServiceDefinition(slug), cleaned.values) };
}

export type DraftView = {
  ok: true;
  applicationId: string;
  reference: string;
  serviceSlug: ServiceSlug;
  status: ApplicationStatus;
  version: number;
  savedAt: Date | null;
  values: FormValues;
  progress: FormProgress;
};

export async function loadDraft(actor: RegistrationActor, applicationId: string): Promise<DraftView | Failure> {
  const application = await findOwnedApplication(actor, applicationId);
  if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
  const values = isEditable(application.status) ? readDraft(application) : {};
  return {
    ok: true,
    applicationId: application.id,
    reference: application.reference,
    serviceSlug: application.service.slug,
    status: application.status,
    version: application.version,
    savedAt: application.draftSavedAt,
    values,
    progress: progress(getServiceDefinition(application.service.slug), values),
  };
}

export type Submitted = { ok: true; reference: string; version: number; documents: number; resubmitted: boolean };

async function attachUploads(
  tx: Prisma.TransactionClient,
  actor: RegistrationActor,
  applicationId: string,
  documents: readonly DocumentLink[],
): Promise<{ id: string; documentType: string }[]> {
  if (documents.length === 0) return [];
  const ids = documents.map((d) => d.uploadId);
  const invalid = (uploadIds: string[]): never => {
    throw new Abort({
      ok: false,
      reason: "invalid_uploads",
      issues: uploadIds.map((id) => ({
        path: documents.find((d) => d.uploadId === id)?.documentType ?? "",
        message: "This file is missing, has expired, or belongs to someone else. Upload it again.",
      })),
    });
  };
  if (new Set(ids).size !== ids.length) {
    invalid(ids.filter((id, index) => ids.indexOf(id) !== index));
  }
  const now = new Date();
  const uploads = await tx.upload.findMany({
    where: {
      id: { in: ids },
      status: "STAGED",
      deletedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...ownedUploads(actor),
    },
    select: { id: true, detectedMime: true, applicationId: true, documentType: true },
  });
  const usable = new Map(uploads.map((u) => [u.id, u]));
  // A file uploaded for a specific application or document type may only be attached there.
  const rejected = documents
    .filter((d) => {
      const upload = usable.get(d.uploadId);
      return (
        !upload ||
        !d.kinds.some((kind) => FILE_KINDS[kind].mime === upload.detectedMime) ||
        (upload.applicationId !== null && upload.applicationId !== applicationId) ||
        (upload.documentType !== null && upload.documentType !== d.documentType)
      );
    })
    .map((d) => d.uploadId);
  if (rejected.length > 0) invalid(rejected);

  // Conditional on STAGED, so a file can never be attached to two applications at once.
  const { count } = await tx.upload.updateMany({
    where: { id: { in: ids }, status: "STAGED" },
    data: { status: "ATTACHED", expiresAt: null },
  });
  if (count !== ids.length) invalid(ids);

  return tx.registrationDocument.createManyAndReturn({
    data: documents.map((d) => ({
      applicationId,
      documentType: d.documentType,
      uploadId: d.uploadId,
      personId: d.personId ?? null,
      productId: d.productId ?? null,
    })),
    select: { id: true, documentType: true },
  });
}

/**
 * Removes the relational rows written at the last submission, so a
 * resubmission can write them again from the corrected answers. Documents stay:
 * their links to people and products are re-made by `reconcileDocuments`.
 */
async function clearSubmittedRows(tx: Prisma.TransactionClient, applicationId: string): Promise<void> {
  const where = { applicationId };
  // Trustee, director, shareholder and witness roles cascade from people; ingredients from products.
  await tx.person.deleteMany({ where });
  await tx.product.deleteMany({ where });
  await tx.address.deleteMany({ where });
  await tx.businessDetail.deleteMany({ where });
  await tx.bankAccount.deleteMany({ where });
  await tx.registrationResponse.deleteMany({ where });
}

/**
 * Brings the documents in line with corrected answers. Files that stay are
 * re-linked; new files are attached; a file taken out is marked as superseded
 * by a new file of the same document type (history kept), or, with no
 * replacement, detached and queued for deletion from storage.
 */
async function reconcileDocuments(
  tx: Prisma.TransactionClient,
  actor: RegistrationActor,
  applicationId: string,
  links: readonly DocumentLink[],
): Promise<{ added: number; replaced: number; removed: number }> {
  // Only the applicant's documents: issued ones are SME GEAR's and never touched by the form.
  const current = await tx.registrationDocument.findMany({
    where: { applicationId, supersededById: null, source: "APPLICANT" },
    select: { id: true, uploadId: true, documentType: true },
  });
  const byUpload = new Map(current.map((d) => [d.uploadId, d]));
  const kept = links.filter((link) => byUpload.has(link.uploadId));
  const misplaced = kept.filter((link) => byUpload.get(link.uploadId)!.documentType !== link.documentType);
  if (misplaced.length > 0) {
    throw new Abort({
      ok: false,
      reason: "invalid_uploads",
      issues: misplaced.map((link) => ({ path: link.documentType, message: "This file was uploaded for a different document. Upload it again here." })),
    });
  }
  for (const link of kept) {
    await tx.registrationDocument.update({
      where: { id: byUpload.get(link.uploadId)!.id },
      data: { personId: link.personId ?? null, productId: link.productId ?? null },
    });
  }

  const added = await attachUploads(tx, actor, applicationId, links.filter((link) => !byUpload.has(link.uploadId)));
  const keptIds = new Set(kept.map((link) => link.uploadId));
  const available = [...added];
  let replaced = 0;
  let removed = 0;
  for (const old of current.filter((d) => !keptIds.has(d.uploadId))) {
    const index = available.findIndex((doc) => doc.documentType === old.documentType);
    if (index >= 0) {
      await tx.registrationDocument.update({ where: { id: old.id }, data: { supersededById: available[index]!.id } });
      available.splice(index, 1);
      replaced++;
    } else {
      await tx.registrationDocument.delete({ where: { id: old.id } });
      // The cleanup job deletes the file from storage, then stamps deletedAt.
      await tx.upload.update({ where: { id: old.uploadId }, data: { status: "DELETED", deletedAt: null } });
      removed++;
    }
  }
  return { added: added.length, replaced, removed };
}

/**
 * Submits a draft: validates the answers strictly (the given values, or the
 * saved draft), then in one transaction writes the relational rows, attaches
 * the uploaded files, clears the draft and moves the status to SUBMITTED.
 */
export async function submitApplication(
  actor: RegistrationActor,
  input: { applicationId: string; version: number; values?: unknown; meta?: RequestMeta },
): Promise<Submitted | Failure> {
  const application = await findOwnedApplication(actor, input.applicationId);
  if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
  // Answering a correction request resubmits; anything else submits for the first time.
  const resubmission = application.status === "ACTION_REQUIRED";
  const target = resubmission ? "RESUBMITTED" : "SUBMITTED";
  if (!canTransition(application.status, target)) return { ok: false, reason: "invalid_status" };
  if (application.version !== input.version) return { ok: false, reason: "conflict" };
  if (actor.type === "USER") {
    const user = await getDb().user.findUnique({ where: { id: actor.id }, select: { emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) return { ok: false, reason: "email_not_verified" };
  }

  const slug = application.service.slug;
  const definition = getServiceDefinition(slug);
  const raw = input.values ?? readDraft(application);
  const validation = validateSubmission(slug, raw);
  if (!validation.ok) return { ok: false, reason: "invalid", issues: validation.issues };
  // validateSubmission accepted `raw` as form values; keep the visible answers for later corrections.
  const answers = pruneHidden(definition, raw as FormValues);

  try {
    const documents = await getDb().$transaction(async (tx) => {
      const now = new Date();
      const { count } = await tx.registrationApplication.updateMany({
        where: { id: application.id, version: input.version, status: application.status },
        data: {
          status: target,
          ...(resubmission ? {} : { submittedAt: now }),
          draftData: null,
          draftSavedAt: null,
          submittedData: getCipher().encrypt(JSON.stringify(answers), submittedContext(application.id)),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new Abort({ ok: false, reason: "conflict" });

      if (resubmission) await clearSubmittedRows(tx, application.id);
      const ctx = new PersistContext(tx, application.id, definition);
      await (persisters[slug] as (c: PersistContext, d: unknown) => Promise<void>)(ctx, validation.data);

      // Every file in the answers must have been linked by the persister.
      const expected = uploadIdsIn(definition, validation.data).sort();
      const linked = ctx.documents.map((d) => d.uploadId).sort();
      if (expected.join() !== linked.join()) throw new Error(`Persister for ${slug} did not link every file`);
      const changes = resubmission
        ? await reconcileDocuments(tx, actor, application.id, ctx.documents)
        : { added: (await attachUploads(tx, actor, application.id, ctx.documents)).length, replaced: 0, removed: 0 };
      if (resubmission) {
        await tx.correctionRequest.updateMany({
          where: { applicationId: application.id, status: "OPEN" },
          data: { status: "RESOLVED", resolvedAt: now },
        });
      }

      const history = await tx.registrationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: application.status,
          toStatus: target,
          ...historyActor(actor),
        },
        select: { id: true },
      });
      await recordApplicationEvent(tx, {
        applicationId: application.id,
        reference: application.reference,
        historyId: history.id,
        from: application.status,
        actor: { type: actor.type, id: actor.id },
        event: {
          kind: "submitted",
          resubmitted: resubmission,
          channel: actor.type === "API_CLIENT" ? "partner" : actor.type === "ADMIN" ? "staff" : "customer",
        },
      });
      await recordAudit(
        {
          actorType: actor.type,
          actorId: actor.id,
          action: resubmission ? "registration.resubmitted" : "registration.submitted",
          entityType: "RegistrationApplication",
          entityId: application.id,
          meta: input.meta,
          metadata: { reference: application.reference, service: slug, documents: ctx.documents.length, ...(resubmission ? changes : {}) },
        },
        tx,
      );
      return ctx.documents.length;
    }, TRANSACTION_OPTIONS);
    await scheduleOutboxDelivery();
    return { ok: true, reference: application.reference, version: input.version + 1, documents, resubmitted: resubmission };
  } catch (error) {
    if (error instanceof Abort) return error.failure;
    // The database's one-NIN-per-application constraint backs up the schema check.
    if (isUniqueViolation(error)) {
      return { ok: false, reason: "invalid", issues: [{ path: "", message: "The same person was entered twice." }] };
    }
    throw error;
  }
}

/** Withdraws an application the actor owns while it is still a draft, submitted or awaiting their action. */
export async function cancelApplication(
  actor: RegistrationActor,
  input: { applicationId: string; version: number; reason?: string; meta?: RequestMeta },
): Promise<{ ok: true; version: number } | Failure> {
  const application = await findOwnedApplication(actor, input.applicationId);
  if (!application) return { ok: false, reason: "not_found" };
  if (!canTransition(application.status, "CANCELLED")) return { ok: false, reason: "invalid_status" };

  try {
    await getDb().$transaction(async (tx) => {
      const { count } = await tx.registrationApplication.updateMany({
        where: { id: application.id, version: input.version, status: application.status },
        data: { status: "CANCELLED", draftData: null, submittedData: null, decidedAt: new Date(), version: { increment: 1 } },
      });
      if (count === 0) throw new Abort({ ok: false, reason: "conflict" });
      await tx.correctionRequest.updateMany({ where: { applicationId: application.id, status: "OPEN" }, data: { status: "CANCELLED" } });
      const history = await tx.registrationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: application.status,
          toStatus: "CANCELLED",
          reason: input.reason?.slice(0, 500),
          ...historyActor(actor),
        },
        select: { id: true },
      });
      // A draft was never acknowledged, so withdrawing it sends nothing.
      if (application.status !== "DRAFT") {
        await recordApplicationEvent(tx, {
          applicationId: application.id,
          reference: application.reference,
          historyId: history.id,
          from: application.status,
          actor: { type: actor.type, id: actor.id },
          event: { kind: "status", status: "CANCELLED" },
        });
      }
      await recordAudit(
        {
          actorType: actor.type,
          actorId: actor.id,
          action: "registration.cancelled",
          entityType: "RegistrationApplication",
          entityId: application.id,
          meta: input.meta,
          metadata: { reference: application.reference, from: application.status },
        },
        tx,
      );
    });
    await scheduleOutboxDelivery();
    return { ok: true, version: input.version + 1 };
  } catch (error) {
    if (error instanceof Abort) return error.failure;
    throw error;
  }
}


// ─── Staff operations ────────────────────────────────────────────────────────

export type StaffActor = { adminId: string };

export type CorrectionItemInput = { kind: "FIELD" | "DOCUMENT"; target: string; note?: string };

/** Field paths (`directors.surname`; list indexes are ignored) and document types a correction may point at. */
function correctionTargets(definition: ServiceDefinition) {
  const fields = new Set<string>();
  walkFields(topLevelFields(definition), (field, path) => {
    if (field.type !== "file") fields.add(path);
  });
  return { fields, documents: new Set(documentTypesOf(definition).keys()) };
}

function checkCorrections(definition: ServiceDefinition, items: readonly CorrectionItemInput[]): FieldIssue[] {
  const targets = correctionTargets(definition);
  return items.flatMap((item, index) => {
    const known =
      item.kind === "DOCUMENT" ? targets.documents.has(item.target) : targets.fields.has(item.target.replace(/\.\d+(?=\.|$)/g, ""));
    return known ? [] : [{ path: `corrections.${index}.target`, message: `"${item.target}" is not a ${item.kind === "DOCUMENT" ? "document" : "field"} of this service.` }];
  });
}


/**
 * Moves an application along the workflow on behalf of staff, guarded by the
 * transition table and the version the reviewer saw. The reason is shown to
 * the applicant; the internal note never is.
 */
export async function transitionApplication(
  staff: StaffActor,
  input: {
    applicationId: string;
    version: number;
    to: StaffTargetStatus;
    reason?: string;
    internalNote?: string;
    /** For ACTION_REQUIRED: the fields and documents to correct. */
    corrections?: readonly CorrectionItemInput[];
    /** Required for COMPLETED: the number the agency assigned. */
    registrationNumber?: string;
    meta?: RequestMeta;
    requestId?: string;
  },
): Promise<{ ok: true; version: number; status: ApplicationStatus } | Failure> {
  const db = getDb();
  const application = await db.registrationApplication.findFirst({
    where: { id: input.applicationId, deletedAt: null },
    select: { id: true, reference: true, status: true, version: true, service: { select: { slug: true } } },
  });
  if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
  if (!canTransition(application.status, input.to)) return { ok: false, reason: "invalid_status" };
  const corrections = input.corrections ?? [];
  if (input.to === "ACTION_REQUIRED") {
    // The applicant cannot act on a correction request without being told what to change.
    const issues: FieldIssue[] = input.reason?.trim() ? [] : [{ path: "reason", message: "Tell the applicant what to correct." }];
    issues.push(...checkCorrections(getServiceDefinition(application.service.slug), corrections));
    if (issues.length > 0) return { ok: false, reason: "invalid", issues };
  } else if (corrections.length > 0) {
    return { ok: false, reason: "invalid", issues: [{ path: "corrections", message: "Corrections can only be listed when asking for action." }] };
  }
  let registrationNumber: string | null = null;
  if (input.to === "COMPLETED") {
    // A completed registration always says what was registered, for the applicant and the partner.
    const { numberLabel, numberExample } = ISSUED_OUTPUTS[application.service.slug];
    registrationNumber = input.registrationNumber ? normalizeRegistrationNumber(input.registrationNumber) : null;
    if (!registrationNumber) {
      return {
        ok: false,
        reason: "invalid",
        issues: [{ path: "registrationNumber", message: `Enter the ${numberLabel}, for example ${numberExample}.` }],
      };
    }
  } else if (input.registrationNumber !== undefined) {
    return { ok: false, reason: "invalid", issues: [{ path: "registrationNumber", message: "The registration number is recorded on completion." }] };
  }

  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      const { count } = await tx.registrationApplication.updateMany({
        where: { id: application.id, version: input.version, status: application.status },
        data: {
          status: input.to,
          version: { increment: 1 },
          ...(input.to === "APPROVED" || input.to === "REJECTED" || input.to === "CANCELLED" ? { decidedAt: now } : {}),
          ...(input.to === "COMPLETED" ? { completedAt: now, registrationNumber } : {}),
          ...(FINAL_STATUSES.includes(input.to) ? { draftData: null, submittedData: null } : {}),
        },
      });
      if (count === 0) throw new Abort({ ok: false, reason: "conflict" });
      if (input.to === "ACTION_REQUIRED") {
        await tx.correctionRequest.create({
          data: {
            applicationId: application.id,
            requestedById: staff.adminId,
            message: input.reason!.trim(),
            items: { create: corrections.map((item) => ({ kind: item.kind, target: item.target, note: item.note ?? null })) },
          },
        });
      } else if (FINAL_STATUSES.includes(input.to)) {
        await tx.correctionRequest.updateMany({ where: { applicationId: application.id, status: "OPEN" }, data: { status: "CANCELLED" } });
      }
      const history = await tx.registrationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: application.status,
          toStatus: input.to,
          changedByAdminId: staff.adminId,
          reason: input.reason ?? null,
          internalNote: input.internalNote ?? null,
        },
        select: { id: true },
      });
      // Only the applicant-facing reason is emailed; the internal note never leaves the staff portal.
      await recordApplicationEvent(tx, {
        applicationId: application.id,
        reference: application.reference,
        historyId: history.id,
        from: application.status,
        actor: { type: "ADMIN", id: staff.adminId },
        correlationId: input.requestId,
        event: { kind: "status", status: input.to, reason: input.reason, registrationNumber },
      });
      await recordAudit(
        {
          actorType: "ADMIN",
          actorId: staff.adminId,
          action: "registration.status_changed",
          entityType: "RegistrationApplication",
          entityId: application.id,
          meta: input.meta,
          requestId: input.requestId,
          metadata: { reference: application.reference, from: application.status, to: input.to, corrections: corrections.length },
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof Abort) return error.failure;
    throw error;
  }
  await scheduleOutboxDelivery();
  return { ok: true, version: input.version + 1, status: input.to };
}

/** Statuses in which staff may amend the submitted answers: after submission, before a decision. */
export const AMENDABLE_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"] as const satisfies readonly ApplicationStatus[];
export const isAmendable = (status: ApplicationStatus) => (AMENDABLE_STATUSES as readonly ApplicationStatus[]).includes(status);

export type StaffAnswers = { values: FormValues; source: "submitted" | "draft" | "none"; status: ApplicationStatus; version: number };

/**
 * The answers as staff see them: the submitted copy, or the draft while one is
 * open. Sensitive fields (identity numbers) are masked unless `reveal` is set,
 * which only the amend screen does, for staff with registrations.update.
 */
export async function staffAnswers(applicationId: string, { reveal }: { reveal: boolean }): Promise<StaffAnswers | null> {
  const application = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    select: { id: true, status: true, version: true, draftData: true, submittedData: true, service: { select: { slug: true } } },
  });
  if (!application || !isServiceSlug(application.service.slug)) return null;
  const base = { status: application.status, version: application.version };
  const envelope = application.submittedData ?? application.draftData;
  if (!envelope) return { ...base, values: {}, source: "none" };
  const context = application.submittedData ? submittedContext(application.id) : draftContext(application.id);
  const values = JSON.parse(getCipher().decrypt(envelope, context)) as FormValues;
  return {
    ...base,
    values: reveal ? values : maskSensitive(getServiceDefinition(application.service.slug), values),
    source: application.submittedData ? "submitted" : "draft",
  };
}

/** Replaces sensitive answers (marked `sensitive` in the definition) with their last four characters. */
function maskSensitive(definition: ServiceDefinition, values: FormValues): FormValues {
  const visit = (fields: readonly Field[], scope: FormValues): FormValues => {
    const out: FormValues = { ...scope };
    for (const field of fields) {
      const value = scope[field.key];
      if (field.type === "group") {
        if (Array.isArray(value)) out[field.key] = (value as FormValues[]).map((item) => visit(field.fields, item ?? {}));
        else if (value && typeof value === "object") out[field.key] = visit(field.fields, value as FormValues);
      } else if ("sensitive" in field && field.sensitive && typeof value === "string") {
        out[field.key] = `${"•".repeat(Math.max(0, value.length - 4))}${value.slice(-4)}`;
      }
    }
    return out;
  };
  return visit(topLevelFields(definition), values);
}

export type SensitiveAnswer = { path: string; label: string; value: string };

/** Every answered sensitive field, with its full value and a human label ("Director 2 › NIN …"). */
function sensitiveAnswers(definition: ServiceDefinition, values: FormValues): SensitiveAnswer[] {
  const found: SensitiveAnswer[] = [];
  const visit = (fields: readonly Field[], scope: FormValues, prefix: string) => {
    for (const field of fields) {
      const path = prefix ? `${prefix}.${field.key}` : field.key;
      const value = scope[field.key];
      if (field.type === "group") {
        if (Array.isArray(value)) (value as FormValues[]).forEach((item, i) => visit(field.fields, item ?? {}, `${path}.${i}`));
        else if (value && typeof value === "object") visit(field.fields, value as FormValues, path);
      } else if ("sensitive" in field && field.sensitive && typeof value === "string" && value !== "") {
        found.push({ path, label: fieldLabel(definition, path), value });
      }
    }
  };
  visit(topLevelFields(definition), values, "");
  return found;
}

/**
 * Staff with `registrations.reveal_sensitive`: the answers in full, plus a list of the sensitive ones
 * for copying into an agency's portal. Each call is audited with the field paths (never the values).
 */
export async function revealAnswers(
  staff: { adminId: string },
  applicationId: string,
  { meta, requestId }: { meta?: RequestMeta; requestId?: string } = {},
): Promise<{ values: FormValues; sensitive: SensitiveAnswer[]; source: StaffAnswers["source"] } | null> {
  const application = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    select: { reference: true, service: { select: { slug: true } } },
  });
  if (!application || !isServiceSlug(application.service.slug)) return null;
  const answers = await staffAnswers(applicationId, { reveal: true });
  if (!answers) return null;
  const sensitive = sensitiveAnswers(getServiceDefinition(application.service.slug), answers.values);
  await recordAudit({
    actorType: "ADMIN",
    actorId: staff.adminId,
    action: "registration.sensitive_revealed",
    entityType: "RegistrationApplication",
    entityId: applicationId,
    meta,
    requestId,
    metadata: { reference: application.reference, fields: sensitive.map((s) => s.path) },
  });
  return { values: answers.values, sensitive, source: answers.source };
}

/** Top-level-and-nested field paths whose answers differ (values are never recorded). */
function changedPaths(before: unknown, after: unknown, prefix = ""): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      changedPaths(before[key], after[key], prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix || "(answers)"];
}

/**
 * Staff amend the submitted answers (registrations.update), for example to fix
 * a typo the applicant reported. Validation is exactly the applicant's: nothing
 * is bypassed. The rows are rebuilt as at a resubmission, the status does not
 * change, and the audit records which fields changed, never their values.
 * A file can be replaced by a new one of the same document (staged through
 * the staff documents endpoint); the old one is kept as superseded history.
 * Files cannot be taken away without a replacement.
 */
export async function amendAnswers(
  staff: StaffActor,
  input: { applicationId: string; version: number; values: unknown; meta?: RequestMeta; requestId?: string },
): Promise<{ ok: true; version: number; changed: string[] } | Failure> {
  const application = await getDb().registrationApplication.findFirst({
    where: { id: input.applicationId, deletedAt: null },
    select: { id: true, reference: true, status: true, version: true, submittedData: true, service: { select: { slug: true } } },
  });
  if (!application || !isServiceSlug(application.service.slug)) return { ok: false, reason: "not_found" };
  if (!isAmendable(application.status) || !application.submittedData) return { ok: false, reason: "invalid_status" };
  if (application.version !== input.version) return { ok: false, reason: "conflict" };

  const slug = application.service.slug;
  const definition = getServiceDefinition(slug);
  const validation = validateSubmission(slug, input.values);
  if (!validation.ok) return { ok: false, reason: "invalid", issues: validation.issues };
  const answers = pruneHidden(definition, input.values as FormValues);
  const previous = JSON.parse(getCipher().decrypt(application.submittedData, submittedContext(application.id))) as FormValues;

  const changed = changedPaths(previous, answers);

  try {
    await getDb().$transaction(async (tx) => {
      const { count } = await tx.registrationApplication.updateMany({
        where: { id: application.id, version: input.version, status: application.status },
        data: {
          submittedData: getCipher().encrypt(JSON.stringify(answers), submittedContext(application.id)),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new Abort({ ok: false, reason: "conflict" });
      await clearSubmittedRows(tx, application.id);
      const ctx = new PersistContext(tx, application.id, definition);
      await (persisters[slug] as (c: PersistContext, d: unknown) => Promise<void>)(ctx, validation.data);
      // Kept files are re-linked to the rebuilt people and products; new ones supersede the files they replace.
      const documents = await reconcileDocuments(tx, { type: "ADMIN", id: staff.adminId }, application.id, ctx.documents);
      if (documents.removed > 0) {
        // The applicant's files are never deleted by staff: each one taken out needs a replacement of the same document.
        throw new Abort({
          ok: false,
          reason: "invalid_uploads",
          issues: [{ path: "", message: "A file was removed without a replacement. Upload a new file in its place, or keep the old one." }],
        });
      }
      await recordAudit(
        {
          actorType: "ADMIN",
          actorId: staff.adminId,
          action: "registration.amended",
          entityType: "RegistrationApplication",
          entityId: application.id,
          meta: input.meta,
          requestId: input.requestId,
          metadata: { reference: application.reference, fields: changed.slice(0, 50), documentsReplaced: documents.replaced },
        },
        tx,
      );
    }, TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof Abort) return error.failure;
    if (isUniqueViolation(error)) {
      return { ok: false, reason: "invalid", issues: [{ path: "", message: "The same person was entered twice." }] };
    }
    throw error;
  }
  return { ok: true, version: input.version + 1, changed };
}

/** Soft-deletes an application (staff with registrations.delete). Rows and files are kept for audit and retention. */
export async function softDeleteApplication(
  staff: StaffActor,
  input: { applicationId: string; meta?: RequestMeta; requestId?: string },
): Promise<{ ok: true } | Failure> {
  const db = getDb();
  const application = await db.registrationApplication.findFirst({
    where: { id: input.applicationId, deletedAt: null },
    select: { id: true, reference: true, status: true },
  });
  if (!application) return { ok: false, reason: "not_found" };
  await db.$transaction(async (tx) => {
    await tx.registrationApplication.update({
      where: { id: application.id },
      data: { deletedAt: new Date(), draftData: null, submittedData: null, version: { increment: 1 } },
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "registration.deleted",
        entityType: "RegistrationApplication",
        entityId: application.id,
        meta: input.meta,
        requestId: input.requestId,
        metadata: { reference: application.reference, status: application.status },
      },
      tx,
    );
  });
  return { ok: true };
}

/**
 * Removes a draft created moments ago whose immediate submission failed, so a
 * one-step API create leaves nothing behind. Soft delete keeps the audit trail coherent.
 */
export async function discardDraft(actor: RegistrationActor, applicationId: string): Promise<void> {
  await getDb().registrationApplication.updateMany({
    where: { id: applicationId, status: "DRAFT", deletedAt: null, ...ownedApplications(actor) },
    data: { deletedAt: new Date(), draftData: null },
  });
}
