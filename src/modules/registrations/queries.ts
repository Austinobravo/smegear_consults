import "server-only";

import type { ApplicationStatus, Prisma, WaitingOn } from "@/generated/prisma/client";
import { pageArgs, pageMeta, parseSort } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";

import { ownedApplications, type RegistrationActor } from "./actor";
import {
  detailSelect,
  documentSelect,
  historySelect,
  staffSummarySelect,
  summarySelect,
  toDetail,
  toDocument,
  toHistory,
  toStaffSummary,
  toSummary,
} from "./dto";

/** Whose applications a query may see: an owner's own, or (staff) everyone's. */
export type ApplicationScope = { kind: "owner"; actor: RegistrationActor } | { kind: "staff" };

function scopeWhere(scope: ApplicationScope): Prisma.RegistrationApplicationWhereInput {
  return scope.kind === "owner" ? { deletedAt: null, ...ownedApplications(scope.actor) } : { deletedAt: null };
}

export const SORT_FIELDS = ["createdAt", "updatedAt", "submittedAt", "reference"] as const;

export type ListFilters = {
  page: number;
  pageSize: number;
  sort: string;
  status?: ApplicationStatus[];
  service?: string;
  q?: string;
  createdFrom?: Date;
  createdTo?: Date;
  /** Staff only: who started the application, and which API partner. */
  channel?: "customer" | "partner" | "staff";
  partner?: string;
  /** Staff only: a staff id, or null for the unassigned queue (resolve "me" first with assigneeFilter). */
  assignedAdminId?: string | null;
  waitingOn?: WaitingOn;
};

/** Mirrors the `channel` of a staff summary: staff-created wins, then partner, else customer. */
function channelWhere(channel: NonNullable<ListFilters["channel"]>): Prisma.RegistrationApplicationWhereInput {
  switch (channel) {
    case "staff":
      return { createdByAdminId: { not: null } };
    case "partner":
      return { createdByAdminId: null, apiClientId: { not: null } };
    case "customer":
      return { createdByAdminId: null, apiClientId: null };
  }
}

function listWhere(scope: ApplicationScope, filters: Omit<ListFilters, "page" | "pageSize" | "sort">): Prisma.RegistrationApplicationWhereInput {
  const q = filters.q?.trim();
  return {
    ...scopeWhere(scope),
    ...(filters.status?.length ? { status: { in: filters.status } } : {}),
    ...(filters.service ? { service: { slug: filters.service } } : {}),
    ...(filters.createdFrom || filters.createdTo
      ? { createdAt: { ...(filters.createdFrom ? { gte: filters.createdFrom } : {}), ...(filters.createdTo ? { lt: filters.createdTo } : {}) } }
      : {}),
    ...(q ? { OR: searchConditions(scope, q) } : {}),
    ...(scope.kind === "staff" && filters.channel ? channelWhere(filters.channel) : {}),
    ...(scope.kind === "staff" && filters.partner ? { apiClientId: filters.partner } : {}),
    ...(scope.kind === "staff" && filters.assignedAdminId !== undefined ? { assignedAdminId: filters.assignedAdminId } : {}),
    ...(scope.kind === "staff" && filters.waitingOn ? { waitingOn: filters.waitingOn } : {}),
  };
}

/**
 * Owners search their identifiers only. Staff also search the applicant's name
 * and email and the business or trademark name. Never identity numbers.
 */
function searchConditions(scope: ApplicationScope, q: string): Prisma.RegistrationApplicationWhereInput[] {
  const contains = { contains: q, mode: "insensitive" as const };
  const identifiers = [{ reference: contains }, { externalReference: contains }];
  if (scope.kind === "owner") return identifiers;
  return [
    ...identifiers,
    { applicant: { OR: [{ fullName: contains }, { email: contains }] } },
    { guestApplicant: { OR: [{ fullName: contains }, { email: contains }] } },
    { businessDetail: { OR: [{ organizationName: contains }, { trademarkName: contains }] } },
  ];
}

const orderFor = (sort: string) => {
  const { field, direction } = parseSort(sort);
  // Prisma accepts a nulls position only on optional columns.
  return [field === "submittedAt" ? { submittedAt: { sort: direction, nulls: "last" as const } } : { [field]: direction }, { id: direction }];
};

export async function listApplications(scope: ApplicationScope, filters: ListFilters) {
  const where = listWhere(scope, filters);
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.registrationApplication.findMany({
      where,
      select: summarySelect,
      orderBy: orderFor(filters.sort),
      ...pageArgs(filters.page, filters.pageSize),
    }),
    db.registrationApplication.count({ where }),
  ]);
  return { items: rows.map(toSummary), meta: pageMeta(filters.page, filters.pageSize, total) };
}

/** Every application, for staff: with who applied and through which channel. */
export async function listStaffApplications(filters: ListFilters) {
  const where = listWhere({ kind: "staff" }, filters);
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.registrationApplication.findMany({
      where,
      select: staffSummarySelect,
      orderBy: orderFor(filters.sort),
      ...pageArgs(filters.page, filters.pageSize),
    }),
    db.registrationApplication.count({ where }),
  ]);
  return { items: rows.map(toStaffSummary), meta: pageMeta(filters.page, filters.pageSize, total) };
}

/** The most rows one export may hold; narrow the filters for more. */
export const EXPORT_LIMIT = 5000;

/** Applications matching the filters, for a CSV export (no identity, tax or bank numbers). */
export async function exportApplications(filters: Omit<ListFilters, "page" | "pageSize">) {
  const rows = await getDb().registrationApplication.findMany({
    where: listWhere({ kind: "staff" }, filters),
    select: staffSummarySelect,
    orderBy: orderFor(filters.sort),
    take: EXPORT_LIMIT + 1,
  });
  return { rows: rows.slice(0, EXPORT_LIMIT).map(toStaffSummary), truncated: rows.length > EXPORT_LIMIT };
}

export async function getApplication(scope: ApplicationScope, applicationId: string) {
  const row = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, ...scopeWhere(scope) },
    select: detailSelect,
  });
  return row ? toDetail(row) : null;
}

async function exists(scope: ApplicationScope, applicationId: string) {
  const row = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, ...scopeWhere(scope) },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Current documents: superseded ones are history and withdrawn issued ones are
 * gone, so neither is shown. `source` narrows to the applicant's or the issued ones.
 */
export async function listDocuments(scope: ApplicationScope, applicationId: string, { source }: { source?: "applicant" | "issued" } = {}) {
  if (!(await exists(scope, applicationId))) return null;
  const rows = await getDb().registrationDocument.findMany({
    where: {
      applicationId,
      supersededById: null,
      upload: { status: "ATTACHED" },
      ...(source ? { source: source === "issued" ? "ISSUED" : "APPLICANT" } : {}),
    },
    select: documentSelect,
    orderBy: [{ source: "asc" }, { documentType: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDocument);
}

export async function listHistory(scope: ApplicationScope, applicationId: string) {
  if (!(await exists(scope, applicationId))) return null;
  const rows = await getDb().registrationStatusHistory.findMany({
    where: { applicationId },
    select: historySelect,
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => toHistory(row, { staff: scope.kind === "staff" }));
}

/** Names and sizes of files, for staff screens (any owner). */
export async function fileInfoFor(ids: readonly string[]): Promise<Record<string, { filename: string; bytes: number; mime: string }>> {
  if (ids.length === 0) return {};
  const rows = await getDb().upload.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, originalFilename: true, bytes: true, detectedMime: true },
  });
  return Object.fromEntries(rows.map((row) => [row.id, { filename: row.originalFilename, bytes: row.bytes, mime: row.detectedMime }]));
}

/** Every upload id in a set of answers, wherever it sits. */
export function uploadIdsInAnswers(values: unknown, out: string[] = []): string[] {
  if (Array.isArray(values)) {
    for (const v of values) {
      if (typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) out.push(v);
      else uploadIdsInAnswers(v, out);
    }
  } else if (values && typeof values === "object") {
    for (const v of Object.values(values)) uploadIdsInAnswers(v, out);
  }
  return out;
}

/** Staff-only facts about an application: who started it and through which channel. */
export async function staffContext(applicationId: string) {
  const row = await getDb().registrationApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    select: {
      createdByAdminId: true,
      createdByAdmin: { select: { fullName: true } },
      apiClient: { select: { name: true } },
      applicantUserId: true,
      assignedAdmin: { select: { id: true, fullName: true } },
      assignedAt: true,
      waitingOn: true,
      waitingOnSince: true,
      authorityName: true,
      authorityExpectedAt: true,
    },
  });
  if (!row) return null;
  return {
    channel: row.createdByAdminId ? ("staff" as const) : row.apiClient ? ("partner" as const) : ("customer" as const),
    createdByAdminId: row.createdByAdminId,
    createdBy: row.createdByAdmin?.fullName ?? null,
    partner: row.apiClient?.name ?? null,
    customerId: row.applicantUserId,
    assignee: row.assignedAdmin,
    assignedAt: row.assignedAt,
    waitingOn: row.waitingOn,
    waitingOnSince: row.waitingOnSince,
    authorityName: row.authorityName,
    authorityExpectedAt: row.authorityExpectedAt,
  };
}
