import "server-only";

import type { ActorType, Prisma } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { maskApiKey } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { APPLICATION_STATUSES } from "@/registration-engine/status";

/** Read models behind the staff API (customers, API clients, analytics, audit log). */

export async function listCustomers({ page, pageSize, q }: { page: number; pageSize: number; q?: string }) {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(q
      ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { fullName: { contains: q, mode: "insensitive" } }] }
      : {}),
  };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.user.findMany({
      where,
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        createdAt: true,
        _count: { select: { applications: { where: { deletedAt: null } } } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
    }),
    db.user.count({ where }),
  ]);
  return {
    items: rows.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      emailVerified: u.emailVerifiedAt !== null,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      applications: u._count.applications,
    })),
    meta: pageMeta(page, pageSize, total),
  };
}

/** API clients and their keys. Secrets are never stored, so only the masked prefix can be shown. */
export async function listApiClients({ page, pageSize }: { page: number; pageSize: number }) {
  const where: Prisma.ApiClientWhereInput = { deletedAt: null };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.apiClient.findMany({
      where,
      include: { keys: { orderBy: { createdAt: "desc" } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
    }),
    db.apiClient.count({ where }),
  ]);
  return {
    items: rows.map((c) => ({
      id: c.id,
      name: c.name,
      contactEmail: c.contactEmail,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      keys: c.keys.map((k) => ({
        id: k.id,
        name: k.name,
        display: maskApiKey(k.prefix),
        scopes: k.scopes,
        ipAllowlist: k.ipAllowlist,
        rateLimitPerMinute: k.rateLimitPerMinute,
        expiresAt: k.expiresAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        usageCount: Number(k.usageCount),
        createdAt: k.createdAt.toISOString(),
      })),
    })),
    meta: pageMeta(page, pageSize, total),
  };
}

/** Counts for the dashboard: by status, by service, and submissions per day over the last 30 days. */
export async function analyticsSummary(now = new Date()) {
  const db = getDb();
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [byStatus, byService, services, recent] = await Promise.all([
    db.registrationApplication.groupBy({ by: ["status"], where: { deletedAt: null }, _count: { _all: true } }),
    db.registrationApplication.groupBy({ by: ["serviceId"], where: { deletedAt: null }, _count: { _all: true } }),
    db.registrationService.findMany({ select: { id: true, slug: true, name: true }, orderBy: { displayOrder: "asc" } }),
    db.registrationApplication.findMany({
      where: { deletedAt: null, submittedAt: { gte: since } },
      select: { submittedAt: true },
    }),
  ]);
  const statusCounts = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<(typeof APPLICATION_STATUSES)[number], number>;
  for (const row of byStatus) statusCounts[row.status] = row._count._all;
  const serviceCounts = new Map(byService.map((row) => [row.serviceId, row._count._all]));

  const perDay = new Map<string, number>();
  for (let i = 29; i >= 0; i--) perDay.set(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10), 0);
  for (const row of recent) {
    const day = row.submittedAt!.toISOString().slice(0, 10);
    if (perDay.has(day)) perDay.set(day, perDay.get(day)! + 1);
  }

  const total = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
  return {
    total,
    byStatus: statusCounts,
    pending: statusCounts.SUBMITTED + statusCounts.RESUBMITTED,
    byService: services.map((s) => ({ slug: s.slug, name: s.name, count: serviceCounts.get(s.id) ?? 0 })),
    submissionsLast30Days: [...perDay].map(([date, count]) => ({ date, count })),
  };
}

export type AuditFilters = {
  page: number;
  pageSize: number;
  actorType?: ActorType;
  actorId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  from?: Date;
  to?: Date;
};

/** The audit log, newest first. IP hashes are not exposed; metadata was redacted when written. */
export async function listAuditLogs(filters: AuditFilters) {
  const where: Prisma.AuditLogWhereInput = {
    ...(filters.actorType ? { actorType: filters.actorType } : {}),
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.action ? { action: { startsWith: filters.action } } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
    ...(filters.from || filters.to
      ? { createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lt: filters.to } : {}) } }
      : {}),
  };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...pageArgs(filters.page, filters.pageSize) }),
    db.auditLog.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      actorType: r.actorType,
      actorId: r.actorId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      requestId: r.requestId,
      metadata: (r.metadata ?? null) as Record<string, unknown> | null,
      createdAt: r.createdAt.toISOString(),
    })),
    meta: pageMeta(filters.page, filters.pageSize, total),
  };
}
