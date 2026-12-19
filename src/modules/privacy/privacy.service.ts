import "server-only";

import type { DataSubjectRequestStatus, Prisma } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { generateToken, hashPassword } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { contactPhone } from "@/modules/whatsapp/contacts.service";
import { recordAudit } from "@/modules/audit/audit.service";
import { listMessages, type MessageView } from "@/modules/conversations/conversations.service";
import { enqueueEmails, scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { ownedApplications } from "@/modules/registrations/actor";
import { staffAnswers } from "@/modules/registrations/applications.service";
import { type ApplicationStatus, isTerminal } from "@/registration-engine/status";

/**
 * Data subject rights under the NDPA: a customer can download a copy of their
 * data at any time, and ask for their account to be deleted. Deletion is
 * handled by staff (`privacy.manage`), because filed applications may have to
 * be kept for a legal period and active ones must be finished or cancelled first.
 */

/** Short reference used in emails and on screen, e.g. DSR-1A2B3C4D. */
export const privacyReference = (id: string) => `DSR-${id.replace(/-/g, "").slice(-8).toUpperCase()}`;

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] || "there";

/** Applications in these states block erasure: they are mid-process with a government agency or with us. */
export const blocksErasure = (status: ApplicationStatus) => status !== "DRAFT" && !isTerminal(status);

// ─── Access (self-service export) ────────────────────────────────────────────

/**
 * Everything we hold about a customer, as they would see it: their account,
 * consents, applications with their answers, customer-facing history and notices.
 * Staff notes and internal wording are not personal data of the customer's own
 * making and are excluded, as in the customer's account pages.
 */
/** Every customer-visible message of a conversation, oldest first. */
async function allCustomerMessages(conversationId: string) {
  const all: MessageView[] = [];
  let before: string | undefined;
  do {
    const page = await listMessages(conversationId, { audience: "customer", before, limit: 50 });
    all.push(...page.messages);
    before = page.nextCursor ?? undefined;
  } while (before);
  return all.reverse();
}

export async function exportCustomerData(userId: string, meta?: RequestMeta) {
  const db = getDb();
  const user = await db.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, fullName: true, email: true, phone: true, emailVerifiedAt: true, lastLoginAt: true, createdAt: true },
  });
  if (!user) return null;
  const [consents, applications, notifications, requests] = await Promise.all([
    db.consentRecord.findMany({ where: { userId }, orderBy: { grantedAt: "asc" }, select: { purpose: true, policyVersion: true, grantedAt: true, withdrawnAt: true } }),
    db.registrationApplication.findMany({
      where: { deletedAt: null, ...ownedApplications({ type: "USER", id: userId }) },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        reference: true,
        status: true,
        createdAt: true,
        submittedAt: true,
        service: { select: { name: true } },
        statusHistory: { orderBy: { createdAt: "asc" }, select: { fromStatus: true, toStatus: true, reason: true, createdAt: true } },
        documents: { where: { supersededById: null }, select: { documentType: true, upload: { select: { originalFilename: true, bytes: true } } } },
        conversation: { select: { id: true } },
      },
    }),
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { title: true, body: true, readAt: true, createdAt: true } }),
    db.dataSubjectRequest.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { id: true, type: true, status: true, createdAt: true, completedAt: true } }),
  ]);

  const withAnswers = [];
  for (const app of applications) {
    const answers = await staffAnswers(app.id, { reveal: true });
    // What the customer can read in the portal: their messages and our replies, never internal notes.
    const messages = app.conversation ? await allCustomerMessages(app.conversation.id) : [];
    withAnswers.push({
      reference: app.reference,
      service: app.service.name,
      status: app.status,
      createdAt: app.createdAt.toISOString(),
      submittedAt: app.submittedAt?.toISOString() ?? null,
      answers: answers?.values ?? {},
      documents: app.documents.map((d) => ({ type: d.documentType, filename: d.upload.originalFilename, bytes: d.upload.bytes })),
      history: app.statusHistory.map((h) => ({ from: h.fromStatus, to: h.toStatus, message: h.reason, at: h.createdAt.toISOString() })),
      messages: messages.map((m) => ({
        from: m.authorType === "CUSTOMER" ? "you" : "SME GEAR",
        text: m.body,
        files: m.attachments.map((a) => a.filename),
        at: m.createdAt.toISOString(),
      })),
    });
  }

  const whatsapp = await db.whatsAppContact.findUnique({ where: { userId }, select: { id: true, phone: true, verifiedAt: true, optedOutAt: true } });
  await recordAudit({ actorType: "USER", actorId: userId, action: "privacy.data_exported", entityType: "User", entityId: userId, meta });
  return {
    exportedAt: new Date().toISOString(),
    controller: "SME GEAR",
    account: {
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      emailVerified: user.emailVerifiedAt !== null,
      lastSignIn: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    },
    consents: consents.map((c) => ({ ...c, grantedAt: c.grantedAt.toISOString(), withdrawnAt: c.withdrawnAt?.toISOString() ?? null })),
    whatsapp: whatsapp
      ? {
          phone: contactPhone(whatsapp),
          connectedAt: whatsapp.verifiedAt?.toISOString() ?? null,
          optedOutAt: whatsapp.optedOutAt?.toISOString() ?? null,
        }
      : null,
    applications: withAnswers,
    notifications: notifications.map((n) => ({ ...n, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })),
    privacyRequests: requests.map((r) => ({
      reference: privacyReference(r.id),
      type: r.type,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
    })),
  };
}

// ─── Deletion requests (customer) ────────────────────────────────────────────

export type DeletionRequestView = { id: string; reference: string; status: DataSubjectRequestStatus; createdAt: string; completedAt: string | null; notes: string | null };

const OPEN_STATUSES: DataSubjectRequestStatus[] = ["OPEN", "IN_PROGRESS"];

/** The customer's latest deletion request, if any. Staff notes are shown only once the request is closed. */
export async function latestDeletionRequest(userId: string): Promise<DeletionRequestView | null> {
  const row = await getDb().dataSubjectRequest.findFirst({
    where: { userId, type: "DELETION" },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, createdAt: true, completedAt: true, notes: true },
  });
  if (!row) return null;
  return {
    id: row.id,
    reference: privacyReference(row.id),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    notes: OPEN_STATUSES.includes(row.status) ? null : row.notes,
  };
}

export async function requestDeletion(
  userId: string,
  meta?: RequestMeta,
): Promise<{ ok: true; request: DeletionRequestView } | { ok: false; reason: "not_found" | "already_open" }> {
  const db = getDb();
  const user = await db.user.findFirst({ where: { id: userId, deletedAt: null }, select: { email: true, fullName: true } });
  if (!user) return { ok: false, reason: "not_found" };
  const created = await db.$transaction(async (tx) => {
    // Serialise per user, so two clicks cannot open two requests.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dsr:${userId}`}, 0))`;
    const open = await tx.dataSubjectRequest.findFirst({ where: { userId, type: "DELETION", status: { in: OPEN_STATUSES } }, select: { id: true } });
    if (open) return null;
    const row = await tx.dataSubjectRequest.create({ data: { userId, email: user.email, type: "DELETION" } });
    await enqueueEmails(tx, [
      {
        template: "privacy.deletion_requested",
        to: user.email,
        payload: { name: firstName(user.fullName), reference: privacyReference(row.id) },
        dedupeKey: `dsr:${row.id}:requested`,
      },
    ]);
    await recordAudit({ actorType: "USER", actorId: userId, action: "privacy.deletion_requested", entityType: "DataSubjectRequest", entityId: row.id, meta }, tx);
    return row;
  });
  if (!created) return { ok: false, reason: "already_open" };
  await scheduleOutboxDelivery();
  return {
    ok: true,
    request: { id: created.id, reference: privacyReference(created.id), status: created.status, createdAt: created.createdAt.toISOString(), completedAt: null, notes: null },
  };
}

// ─── Deletion requests (staff) ───────────────────────────────────────────────

export type PrivacyFailure = "not_found" | "already_closed" | "active_applications";

export async function listPrivacyRequests({ page, pageSize, status }: { page: number; pageSize: number; status?: DataSubjectRequestStatus }) {
  const where: Prisma.DataSubjectRequestWhereInput = status ? { status } : {};
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.dataSubjectRequest.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
      select: {
        id: true,
        type: true,
        status: true,
        email: true,
        notes: true,
        createdAt: true,
        completedAt: true,
        userId: true,
        handledBy: { select: { fullName: true } },
        user: { select: { fullName: true, deletedAt: true, applications: { where: { deletedAt: null }, select: { status: true } } } },
      },
    }),
    db.dataSubjectRequest.count({ where }),
  ]);
  return {
    items: rows.map((r) => {
      const statuses = r.user?.applications.map((a) => a.status) ?? [];
      return {
        id: r.id,
        reference: privacyReference(r.id),
        type: r.type,
        status: r.status,
        email: r.email,
        customerName: r.user && !r.user.deletedAt ? r.user.fullName : null,
        notes: r.notes,
        handledBy: r.handledBy?.fullName ?? null,
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
        applications: {
          active: statuses.filter(blocksErasure).length,
          drafts: statuses.filter((s) => s === "DRAFT").length,
          closed: statuses.filter((s) => isTerminal(s)).length,
        },
      };
    }),
    meta: pageMeta(page, pageSize, total),
  };
}

const ERASED_NAME = "Erased customer";

/**
 * Completes a deletion request: erases drafts (and queues their files for
 * removal), anonymises the account, deletes its sessions, tokens and notices,
 * and emails the customer. Closed applications are kept for the legal retention
 * period; their consent records stay as proof of consent. Refused while any
 * application is still in progress.
 */
export async function completeDeletion(
  staff: { adminId: string },
  requestId: string,
  input: { notes?: string; meta?: RequestMeta; httpRequestId?: string },
): Promise<{ ok: true; erasedDrafts: number; keptApplications: number } | { ok: false; reason: PrivacyFailure }> {
  const db = getDb();
  const passwordHash = await hashPassword(generateToken(48));
  return db.$transaction(async (tx) => {
    const request = await tx.dataSubjectRequest.findUnique({ where: { id: requestId }, select: { id: true, type: true, status: true, userId: true, email: true } });
    if (!request || request.type !== "DELETION") return { ok: false, reason: "not_found" } as const;
    if (!OPEN_STATUSES.includes(request.status)) return { ok: false, reason: "already_closed" } as const;
    const user = request.userId ? await tx.user.findUnique({ where: { id: request.userId }, select: { id: true, fullName: true, deletedAt: true } }) : null;

    let erasedDrafts = 0;
    let keptApplications = 0;
    if (user && !user.deletedAt) {
      const applications = await tx.registrationApplication.findMany({
        where: { applicantUserId: user.id, deletedAt: null },
        select: { id: true, status: true, createdByAdminId: true },
      });
      // A staff member's unsubmitted draft for this customer is theirs to finish or discard; it does not block.
      const own = applications.filter((a) => !(a.status === "DRAFT" && a.createdByAdminId));
      if (own.some((a) => blocksErasure(a.status))) return { ok: false, reason: "active_applications" } as const;
      const drafts = own.filter((a) => a.status === "DRAFT").map((a) => a.id);
      keptApplications = own.length - drafts.length;
      if (drafts.length) {
        const now = new Date();
        await tx.registrationApplication.updateMany({ where: { id: { in: drafts } }, data: { deletedAt: now, draftData: null, submittedData: null } });
        await tx.upload.updateMany({ where: { applicationId: { in: drafts }, status: { in: ["STAGED", "ATTACHED"] } }, data: { status: "DELETED", deletedAt: null } });
        erasedDrafts = drafts.length;
      }
      // Staged files never attached to anything.
      await tx.upload.updateMany({ where: { ownerUserId: user.id, status: "STAGED" }, data: { status: "DELETED", deletedAt: null } });

      await tx.user.update({
        where: { id: user.id },
        data: {
          email: `erased-${user.id}@erased.invalid`,
          fullName: ERASED_NAME,
          phone: null,
          passwordHash,
          emailVerifiedAt: null,
          failedLoginCount: 0,
          lockedUntil: null,
          deletedAt: new Date(),
        },
      });
      await tx.userSession.deleteMany({ where: { userId: user.id } });
      await tx.verificationToken.deleteMany({ where: { userId: user.id } });
      await tx.notification.deleteMany({ where: { userId: user.id } });
      // The WhatsApp number and its message log; conversation messages stay with the applications.
      await tx.whatsAppContact.deleteMany({ where: { userId: user.id } });
      await tx.whatsAppLinkCode.deleteMany({ where: { userId: user.id } });
    }

    await enqueueEmails(tx, [
      {
        template: "privacy.deletion_completed",
        to: request.email,
        payload: { name: firstName(user?.fullName ?? "there"), reference: privacyReference(request.id) },
        dedupeKey: `dsr:${request.id}:completed`,
      },
    ]);
    // The address is needed only to send that email; the outbox row is purged after delivery.
    await tx.dataSubjectRequest.update({
      where: { id: request.id },
      data: { status: "COMPLETED", completedAt: new Date(), handledById: staff.adminId, notes: input.notes ?? null, email: "erased@erased.invalid" },
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "privacy.deletion_completed",
        entityType: "DataSubjectRequest",
        entityId: request.id,
        meta: input.meta,
        requestId: input.httpRequestId,
        metadata: { erasedDrafts, keptApplications },
      },
      tx,
    );
    return { ok: true, erasedDrafts, keptApplications } as const;
  });
}

/** Declines a deletion request with a reason the customer is emailed (e.g. a legal hold). */
export async function declineDeletion(
  staff: { adminId: string },
  requestId: string,
  input: { reason: string; meta?: RequestMeta; httpRequestId?: string },
): Promise<{ ok: true } | { ok: false; reason: PrivacyFailure }> {
  const db = getDb();
  const result = await db.$transaction(async (tx) => {
    const request = await tx.dataSubjectRequest.findUnique({
      where: { id: requestId },
      select: { id: true, type: true, status: true, email: true, user: { select: { fullName: true } } },
    });
    if (!request || request.type !== "DELETION") return { ok: false, reason: "not_found" } as const;
    if (!OPEN_STATUSES.includes(request.status)) return { ok: false, reason: "already_closed" } as const;
    await tx.dataSubjectRequest.update({
      where: { id: request.id },
      data: { status: "REJECTED", completedAt: new Date(), handledById: staff.adminId, notes: input.reason },
    });
    await enqueueEmails(tx, [
      {
        template: "privacy.deletion_declined",
        to: request.email,
        payload: { name: firstName(request.user?.fullName ?? "there"), reference: privacyReference(request.id), reason: input.reason },
        dedupeKey: `dsr:${request.id}:declined`,
      },
    ]);
    await recordAudit(
      { actorType: "ADMIN", actorId: staff.adminId, action: "privacy.deletion_declined", entityType: "DataSubjectRequest", entityId: request.id, meta: input.meta, requestId: input.httpRequestId },
      tx,
    );
    return { ok: true } as const;
  });
  if (result.ok) await scheduleOutboxDelivery();
  return result;
}
