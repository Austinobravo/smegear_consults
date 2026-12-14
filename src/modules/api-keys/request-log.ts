import "server-only";

import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";

/**
 * A record of every API-key request, so staff can see what a partner is doing
 * and why calls fail. Only the method, the path, the outcome and the request id
 * are kept: never bodies, headers or query strings, which can carry personal data.
 */

export type ApiRequestRecord = {
  apiClientId: string;
  apiKeyId: string | null;
  method: string;
  path: string;
  status: number;
  errorCode: string | null;
  /** Paths of the fields that failed validation, e.g. `applicant.email`. Never their values. */
  errorFields?: readonly string[];
  requestId: string;
  durationMs: number;
};

/** At most 20 distinct field paths, each kept short. */
export function loggableFields(paths: readonly unknown[] | undefined): string[] {
  const clean = (paths ?? []).filter((p): p is string => typeof p === "string" && p.length > 0).map((p) => p.slice(0, 120));
  return [...new Set(clean)].slice(0, 20);
}

/** Paths are stored without the query string and cut to a sane length. */
export function loggablePath(url: string): string {
  return new URL(url).pathname.slice(0, 300);
}

/** Records one request. Never throws: a logging problem must not fail the partner's call. */
export async function recordApiRequest(record: ApiRequestRecord): Promise<void> {
  try {
    await getDb().apiRequestLog.create({
      data: {
        ...record,
        errorFields: loggableFields(record.errorFields),
        method: record.method.slice(0, 10),
        durationMs: Math.max(0, Math.round(record.durationMs)),
      },
    });
  } catch (error) {
    log.warn("api.request_log_failed", { requestId: record.requestId, errorClass: error instanceof Error ? error.name : typeof error });
  }
}

export type RequestLogFilters = { page: number; pageSize: number; outcome?: "errors" | "success" };

/** A partner's requests, newest first. */
export async function listRequestLogs(apiClientId: string, filters: RequestLogFilters) {
  const where = {
    apiClientId,
    ...(filters.outcome === "errors" ? { status: { gte: 400 } } : filters.outcome === "success" ? { status: { lt: 400 } } : {}),
  };
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.apiRequestLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        method: true,
        path: true,
        status: true,
        errorCode: true,
        errorFields: true,
        requestId: true,
        durationMs: true,
        createdAt: true,
        apiKey: { select: { name: true, prefix: true } },
      },
      ...pageArgs(filters.page, filters.pageSize),
    }),
    db.apiRequestLog.count({ where }),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      method: row.method,
      path: row.path,
      status: row.status,
      errorCode: row.errorCode,
      errorFields: row.errorFields,
      requestId: row.requestId,
      durationMs: row.durationMs,
      createdAt: row.createdAt.toISOString(),
      keyName: row.apiKey?.name ?? null,
    })),
    meta: pageMeta(filters.page, filters.pageSize, total),
  };
}

/** Totals for the last `days` days: requests, failures, and the commonest error codes. */
export async function requestSummary(apiClientId: string, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const where = { apiClientId, createdAt: { gte: since } };
  const db = getDb();
  const [total, failed, codes] = await Promise.all([
    db.apiRequestLog.count({ where }),
    db.apiRequestLog.count({ where: { ...where, status: { gte: 400 } } }),
    db.apiRequestLog.groupBy({
      by: ["errorCode"],
      where: { ...where, errorCode: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { errorCode: "desc" } },
      take: 5,
    }),
  ]);
  return {
    days,
    total,
    failed,
    topErrors: codes.map((c) => ({ code: c.errorCode as string, count: c._count._all })),
  };
}
