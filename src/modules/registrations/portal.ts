import "server-only";

import { getDb } from "@/lib/db/client";
import type { ApplicationStatus } from "@/registration-engine/status";

import { ownedApplications, type RegistrationActor } from "./actor";
import { summarySelect, toSummary } from "./dto";

/**
 * Read models for the customer portal (server components). Everything is
 * scoped to the signed-in customer; staff screens use the admin services.
 */

const IN_PROGRESS: readonly ApplicationStatus[] = ["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED", "APPROVED"];
const DONE: readonly ApplicationStatus[] = ["COMPLETED", "REJECTED", "CANCELLED"];

export async function customerDashboard(userId: string) {
  const db = getDb();
  const actor: RegistrationActor = { type: "USER", id: userId };
  const [rows, notifications, unread] = await Promise.all([
    db.registrationApplication.findMany({
      where: { deletedAt: null, ...ownedApplications(actor) },
      select: { ...summarySelect, draftSavedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 100,
    }),
    db.notification.findMany({
      where: { userId },
      select: { id: true, applicationId: true, type: true, title: true, body: true, readAt: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 8,
    }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  const applications = rows.map((row) => ({ ...toSummary(row), draftSavedAt: row.draftSavedAt?.toISOString() ?? null }));
  return {
    applications,
    counts: {
      actionRequired: applications.filter((a) => a.status === "ACTION_REQUIRED").length,
      drafts: applications.filter((a) => a.status === "DRAFT").length,
      inProgress: applications.filter((a) => IN_PROGRESS.includes(a.status)).length,
      done: applications.filter((a) => DONE.includes(a.status)).length,
    },
    notifications,
    unread,
  };
}

export type DashboardApplication = Awaited<ReturnType<typeof customerDashboard>>["applications"][number];

/** Opening an application counts as reading its notices. */
export async function markApplicationNoticesRead(userId: string, applicationId: string): Promise<void> {
  await getDb().notification.updateMany({ where: { userId, applicationId, readAt: null }, data: { readAt: new Date() } });
}

/** The customer's open draft for a service, if any, so starting again resumes it. */
export async function openDraftFor(userId: string, serviceSlug: string) {
  return getDb().registrationApplication.findFirst({
    where: { applicantUserId: userId, createdByAdminId: null, deletedAt: null, status: "DRAFT", service: { slug: serviceSlug } },
    select: { id: true, reference: true, draftSavedAt: true },
    orderBy: { updatedAt: "desc" },
  });
}

export type FileInfo = { filename: string; bytes: number; mime: string };

/**
 * Names and sizes of files the customer uploaded, for showing the files already
 * chosen in a form. Only the customer's own, live uploads are returned.
 */
export async function ownFileInfo(userId: string, ids: readonly string[]): Promise<Record<string, FileInfo>> {
  if (ids.length === 0) return {};
  const rows = await getDb().upload.findMany({
    where: {
      id: { in: [...ids] },
      status: { in: ["STAGED", "ATTACHED"] },
      // Their own files, and files staff attached to an application made for them.
      OR: [{ ownerUserId: userId }, { document: { application: { applicantUserId: userId, deletedAt: null } } }],
    },
    select: { id: true, originalFilename: true, bytes: true, detectedMime: true },
  });
  return Object.fromEntries(rows.map((row) => [row.id, { filename: row.originalFilename, bytes: row.bytes, mime: row.detectedMime }]));
}

export async function emailVerified(userId: string): Promise<boolean> {
  const user = await getDb().user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  return Boolean(user?.emailVerifiedAt);
}
