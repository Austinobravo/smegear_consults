import "server-only";

import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";

import type { StaffApplicationSummary } from "./dto";
import { WAITING_ON_LABELS } from "@/modules/events/waiting-on";

/**
 * Staff review tools that do not change the application's status: internal
 * notes and document review. Notes and review notes are staff-only; customer
 * DTOs never include them.
 */

type StaffContext = { adminId: string; meta?: RequestMeta; requestId?: string };

export const NOTE_MAX_LENGTH = 4000;

export type NoteView = { id: string; body: string; author: string | null; createdAt: string };

export async function listNotes(applicationId: string): Promise<NoteView[] | null> {
  const db = getDb();
  const application = await db.registrationApplication.findFirst({ where: { id: applicationId, deletedAt: null }, select: { id: true } });
  if (!application) return null;
  const notes = await db.applicationNote.findMany({
    where: { applicationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, body: true, createdAt: true, author: { select: { fullName: true } } },
  });
  return notes.map((n) => ({ id: n.id, body: n.body, author: n.author?.fullName ?? null, createdAt: n.createdAt.toISOString() }));
}

export async function addNote(staff: StaffContext, applicationId: string, body: string): Promise<NoteView | null> {
  const db = getDb();
  const application = await db.registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    select: { id: true, reference: true },
  });
  if (!application) return null;
  return db.$transaction(async (tx) => {
    const note = await tx.applicationNote.create({
      data: { applicationId, authorId: staff.adminId, body: body.trim() },
      select: { id: true, body: true, createdAt: true, author: { select: { fullName: true } } },
    });
    // The audit records that a note was written, not what it says.
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "registration.note_added",
        entityType: "RegistrationApplication",
        entityId: applicationId,
        meta: staff.meta,
        requestId: staff.requestId,
        metadata: { reference: application.reference, noteId: note.id },
      },
      tx,
    );
    return { id: note.id, body: note.body, author: note.author?.fullName ?? null, createdAt: note.createdAt.toISOString() };
  });
}

export type DocumentReview = { status: "ACCEPTED" | "REJECTED" | "PENDING"; note?: string | null };

export type ReviewedDocument = {
  id: string;
  applicationId: string;
  reviewStatus: "ACCEPTED" | "REJECTED" | "PENDING";
  reviewNote: string | null;
  reviewedAt: string | null;
};

/** Accepts or rejects a current document (a superseded one is history and cannot be reviewed). */
export async function reviewDocument(
  staff: StaffContext,
  documentId: string,
  review: DocumentReview,
): Promise<{ ok: true; document: ReviewedDocument } | { ok: false; reason: "not_found" | "superseded" }> {
  const db = getDb();
  const document = await db.registrationDocument.findFirst({
    // Reviewing applies to what the applicant sent; issued documents are our own.
    where: { id: documentId, source: "APPLICANT", application: { deletedAt: null } },
    select: { id: true, applicationId: true, documentType: true, supersededById: true, application: { select: { reference: true } } },
  });
  if (!document) return { ok: false, reason: "not_found" };
  if (document.supersededById) return { ok: false, reason: "superseded" };
  const pending = review.status === "PENDING";
  return db.$transaction(async (tx) => {
    const updated = await tx.registrationDocument.update({
      where: { id: document.id },
      data: {
        reviewStatus: review.status,
        reviewNote: pending ? null : review.note?.trim() || null,
        reviewedById: pending ? null : staff.adminId,
        reviewedAt: pending ? null : new Date(),
      },
      select: { id: true, applicationId: true, reviewStatus: true, reviewNote: true, reviewedAt: true },
    });
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: staff.adminId,
        action: "document.reviewed",
        entityType: "RegistrationDocument",
        entityId: document.id,
        meta: staff.meta,
        requestId: staff.requestId,
        metadata: { reference: document.application.reference, documentType: document.documentType, status: review.status },
      },
      tx,
    );
    return { ok: true as const, document: { ...updated, reviewedAt: updated.reviewedAt?.toISOString() ?? null } };
  });
}

// ─── Export ──────────────────────────────────────────────────────────────────

const CSV_COLUMNS = [
  ["Reference", (r) => r.reference],
  ["Service", (r) => r.service.name],
  ["Status", (r) => r.statusLabel],
  ["Channel", (r) => r.channel],
  ["Applicant", (r) => r.applicant?.fullName ?? ""],
  ["Applicant email", (r) => r.applicant?.email ?? ""],
  ["Business or mark", (r) => r.businessName ?? ""],
  ["External reference", (r) => r.externalReference ?? ""],
  ["Created", (r) => r.createdAt],
  ["Submitted", (r) => r.submittedAt ?? ""],
  ["Decided", (r) => r.decidedAt ?? ""],
  ["Assigned to", (r) => r.assignee?.fullName ?? ""],
  ["Waiting on", (r) => WAITING_ON_LABELS[r.waitingOn]],
] as const satisfies readonly (readonly [string, (row: StaffApplicationSummary) => string])[];

/**
 * One CSV cell. Values a spreadsheet would run as a formula (starting with
 * = + - @, tab or carriage return) are prefixed with an apostrophe.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: readonly StaffApplicationSummary[]): string {
  const lines = [CSV_COLUMNS.map(([header]) => csvCell(header)).join(",")];
  for (const row of rows) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(row))).join(","));
  // A byte-order mark so spreadsheet programs read the file as UTF-8.
  return `﻿${lines.join("\r\n")}\r\n`;
}
