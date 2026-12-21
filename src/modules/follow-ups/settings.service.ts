import "server-only";

import type { FollowUpKind, Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";

import { type Calendar, type CalendarSettings, DEFAULT_CALENDAR, type Holiday } from "./calendar";
import { CONFIGURABLE_KINDS, KIND, type Policy } from "./kinds";

/**
 * Follow-up settings: timings per kind (for all services, or one service) and the business
 * calendar. Read once per engine run; changed by admins with `followups.settings`, audited.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;
type Context = { meta?: RequestMeta; requestId?: string };

export const CALENDAR_ID = "default";

export type FollowUpSettings = {
  calendar: Calendar;
  policy(kind: FollowUpKind, serviceId: string | null): Policy;
  /** False when the kind is off for every service, so nothing needs looking for. */
  enabledAnywhere(kind: FollowUpKind): boolean;
};

const policyKey = (kind: string, serviceId: string | null) => `${kind}|${serviceId ?? ""}`;
const toDate = (date: Date) => date.toISOString().slice(0, 10);

export async function loadCalendar(db: Client = getDb()): Promise<Calendar> {
  const [row, holidays] = await Promise.all([
    db.businessCalendar.findUnique({ where: { id: CALENDAR_ID } }),
    db.businessHoliday.findMany({ select: { date: true, name: true, recurring: true }, orderBy: { date: "asc" } }),
  ]);
  const settings: CalendarSettings = row
    ? { workDays: row.workDays, openMinute: row.openMinute, closeMinute: row.closeMinute, quietStartMinute: row.quietStartMinute, quietEndMinute: row.quietEndMinute }
    : DEFAULT_CALENDAR;
  return { settings, holidays: holidays.map((h) => ({ date: toDate(h.date), name: h.name, recurring: h.recurring })) };
}

/** Everything the engine needs, read once. A service's own policy wins over the all-services one, which wins over the default. */
export async function loadFollowUpSettings(db: Client = getDb()): Promise<FollowUpSettings> {
  const [calendar, rows] = await Promise.all([loadCalendar(db), db.slaPolicy.findMany()]);
  const stored = new Map(rows.map((r) => [policyKey(r.kind, r.serviceId), r]));
  return {
    calendar,
    policy(kind, serviceId) {
      const row = (serviceId ? stored.get(policyKey(kind, serviceId)) : undefined) ?? stored.get(policyKey(kind, null));
      if (!row || kind === "MANUAL") return KIND[kind].defaults;
      return {
        enabled: row.enabled,
        firstAfterMinutes: row.firstAfterMinutes,
        repeatAfterMinutes: row.repeatAfterMinutes,
        maxReminders: row.maxReminders,
        escalateAfterMinutes: row.escalateAfterMinutes,
      };
    },
    enabledAnywhere(kind) {
      const general = stored.get(policyKey(kind, null));
      const base = kind === "MANUAL" || !general ? KIND[kind].defaults.enabled : general.enabled;
      return base || rows.some((r) => r.kind === kind && r.serviceId !== null && r.enabled);
    },
  };
}

export type PolicyView = Policy & { kind: FollowUpKind; source: "default" | "all_services" | "service"; changedAt: Date | null; changedBy: string | null };

/** The policies as they apply to one service (or to all), with where each value comes from. */
export async function listPolicies(serviceId: string | null): Promise<PolicyView[]> {
  const rows = await getDb().slaPolicy.findMany({
    where: { OR: [{ serviceId: null }, ...(serviceId ? [{ serviceId }] : [])] },
    include: { updatedBy: { select: { fullName: true } } },
  });
  return CONFIGURABLE_KINDS.map((kind) => {
    const own = serviceId ? rows.find((r) => r.kind === kind && r.serviceId === serviceId) : undefined;
    const general = rows.find((r) => r.kind === kind && r.serviceId === null);
    const row = own ?? general;
    const values: Policy = row
      ? { enabled: row.enabled, firstAfterMinutes: row.firstAfterMinutes, repeatAfterMinutes: row.repeatAfterMinutes, maxReminders: row.maxReminders, escalateAfterMinutes: row.escalateAfterMinutes }
      : KIND[kind].defaults;
    return {
      kind,
      ...values,
      source: own ? "service" : general ? "all_services" : "default",
      changedAt: row?.updatedAt ?? null,
      changedBy: row?.updatedBy?.fullName ?? null,
    };
  });
}

export type PolicyChange = { kind: FollowUpKind; reset?: boolean } & Partial<Policy>;

/**
 * Saves timings for all services (serviceId null) or one service. `reset` removes the
 * stored row, so the kind goes back to the all-services value or the default. Audited.
 */
export async function updatePolicies(
  admin: { adminId: string },
  input: { serviceId: string | null; changes: readonly (PolicyChange & Policy)[] | readonly PolicyChange[] },
  context: Context = {},
): Promise<{ ok: true; changed: number } | { ok: false; reason: "unknown_service" }> {
  const db = getDb();
  if (input.serviceId && !(await db.registrationService.findUnique({ where: { id: input.serviceId }, select: { id: true } }))) {
    return { ok: false, reason: "unknown_service" };
  }
  const changes = input.changes.filter((c) => c.kind !== "MANUAL");
  if (changes.length === 0) return { ok: true, changed: 0 };
  await db.$transaction(async (tx) => {
    for (const change of changes) {
      const where = { kind: change.kind, serviceId: input.serviceId };
      const existing = await tx.slaPolicy.findFirst({ where, select: { id: true } });
      if (change.reset) {
        if (existing) await tx.slaPolicy.delete({ where: { id: existing.id } });
        continue;
      }
      const values = {
        enabled: change.enabled ?? KIND[change.kind].defaults.enabled,
        firstAfterMinutes: change.firstAfterMinutes ?? KIND[change.kind].defaults.firstAfterMinutes,
        repeatAfterMinutes: change.repeatAfterMinutes === undefined ? KIND[change.kind].defaults.repeatAfterMinutes : change.repeatAfterMinutes,
        maxReminders: change.maxReminders ?? KIND[change.kind].defaults.maxReminders,
        escalateAfterMinutes: change.escalateAfterMinutes === undefined ? KIND[change.kind].defaults.escalateAfterMinutes : change.escalateAfterMinutes,
        updatedById: admin.adminId,
      };
      if (existing) await tx.slaPolicy.update({ where: { id: existing.id }, data: values });
      else await tx.slaPolicy.create({ data: { ...where, ...values } });
    }
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: admin.adminId,
        action: "follow_up_policies.updated",
        entityType: "SlaPolicy",
        entityId: input.serviceId ?? undefined,
        meta: context.meta,
        requestId: context.requestId,
        metadata: { serviceId: input.serviceId, changes: changes.map((c) => ({ ...c })) },
      },
      tx,
    );
  });
  return { ok: true, changed: changes.length };
}

export async function updateCalendar(admin: { adminId: string }, settings: CalendarSettings, context: Context = {}): Promise<void> {
  const db = getDb();
  const data = { ...settings, workDays: [...new Set(settings.workDays)].sort(), updatedById: admin.adminId };
  await db.$transaction(async (tx) => {
    await tx.businessCalendar.upsert({ where: { id: CALENDAR_ID }, create: { id: CALENDAR_ID, ...data }, update: data });
    await recordAudit(
      { actorType: "ADMIN", actorId: admin.adminId, action: "business_calendar.updated", entityType: "BusinessCalendar", entityId: CALENDAR_ID, meta: context.meta, requestId: context.requestId, metadata: { ...settings } },
      tx,
    );
  });
}

export type HolidayView = Holiday & { id: string };

export async function listHolidays(): Promise<HolidayView[]> {
  const rows = await getDb().businessHoliday.findMany({ orderBy: [{ recurring: "desc" }, { date: "asc" }], select: { id: true, date: true, name: true, recurring: true } });
  return rows.map((h) => ({ id: h.id, date: toDate(h.date), name: h.name, recurring: h.recurring }));
}

export async function addHoliday(
  admin: { adminId: string },
  input: { date: string; name: string; recurring: boolean },
  context: Context = {},
): Promise<{ ok: true; holiday: HolidayView } | { ok: false; reason: "duplicate" }> {
  const db = getDb();
  const date = new Date(`${input.recurring ? `2000${input.date.slice(4)}` : input.date}T00:00:00Z`);
  const created = await db.$transaction(async (tx) => {
    const rows = await tx.businessHoliday.createManyAndReturn({ data: [{ date, name: input.name, recurring: input.recurring, addedById: admin.adminId }], skipDuplicates: true });
    const row = rows[0];
    if (!row) return null;
    await recordAudit(
      { actorType: "ADMIN", actorId: admin.adminId, action: "business_holiday.added", entityType: "BusinessHoliday", entityId: row.id, meta: context.meta, requestId: context.requestId, metadata: { date: toDate(date), name: input.name, recurring: input.recurring } },
      tx,
    );
    return row;
  });
  if (!created) return { ok: false, reason: "duplicate" };
  return { ok: true, holiday: { id: created.id, date: toDate(created.date), name: created.name, recurring: created.recurring } };
}

export async function removeHoliday(admin: { adminId: string }, id: string, context: Context = {}): Promise<boolean> {
  return getDb().$transaction(async (tx) => {
    const row = await tx.businessHoliday.findUnique({ where: { id } });
    if (!row) return false;
    await tx.businessHoliday.delete({ where: { id } });
    await recordAudit(
      { actorType: "ADMIN", actorId: admin.adminId, action: "business_holiday.removed", entityType: "BusinessHoliday", entityId: id, meta: context.meta, requestId: context.requestId, metadata: { date: toDate(row.date), name: row.name } },
      tx,
    );
    return true;
  });
}
