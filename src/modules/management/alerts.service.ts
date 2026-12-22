import "server-only";

import { randomUUID } from "node:crypto";

import type { ManagementAlertStatus, ManagementAlertType, Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { effectivePermissions, type Permission } from "@/lib/rbac/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { recordAudit } from "@/modules/audit/audit.service";
import { enqueueEmails, scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { notifyStaff } from "@/modules/notifications/staff-notify";
import { redactSensitive } from "@/modules/notifications/templates";
import { queueTemplateMessage } from "@/modules/whatsapp/outbox.service";
import { STATUS_META } from "@/registration-engine/status";

import { ALERT_LABELS, looksSensitive, REASON_MAX } from "./alert-types";

/**
 * Alerts to management. Automatic ones (overdue work, the unassigned queue, failing
 * deliveries, and optionally every new or completed application) go out at once to the
 * recipients who chose them. One a staff member writes is held until someone with
 * `management.approve` (not its author) approves it; a rejected one is never sent. Each alert
 * has a unique key, so the same situation alerts once; each delivery has its own key too.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

/** "3 hours", "2 days": how long something has been overdue. */
export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(minutes / 1440);
  return `${days} days`;
}

export type RaiseInput = {
  type: ManagementAlertType;
  applicationId?: string | null;
  reason: string;
  level?: number | null;
  dedupeKey: string;
  overdueSince?: Date | null;
  /** Routine events (new, completed): recorded only when someone receives them at once. */
  onlyIfWanted?: boolean;
};

/**
 * Records an automatic alert and sends it. Nothing happens twice for the same key. Never
 * throws for delivery: management alerts must not break the work that raised them.
 */
export async function raiseAlert(input: RaiseInput, now = new Date()): Promise<{ id: string; created: boolean } | null> {
  const db = getDb();
  if (input.onlyIfWanted && (await db.managementRecipient.count({ where: { active: true, immediate: true, alerts: { has: input.type } } })) === 0) return null;
  // The alert and its deliveries are written together: a failure leaves neither, so a retry
  // (the event's, or the next run's) raises it again rather than finding it "sent" to nobody.
  const created = await db.$transaction(async (tx) => {
    const rows = await tx.managementAlert.createManyAndReturn({
      data: [
        {
          type: input.type,
          status: "SENT",
          applicationId: input.applicationId ?? null,
          // Automatic reasons can carry text staff typed: long numbers never reach management.
          reason: redactSensitive(input.reason).slice(0, REASON_MAX),
          level: input.level ?? null,
          dedupeKey: input.dedupeKey,
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (rows.length === 0) return null;
    return { id: rows[0]!.id, reached: await dispatch(tx, rows[0]!.id, now, input.overdueSince ?? null) };
  });
  if (!created) {
    const existing = await db.managementAlert.findUniqueOrThrow({ where: { dedupeKey: input.dedupeKey }, select: { id: true } });
    return { id: existing.id, created: false };
  }
  if (created.reached > 0) await scheduleOutboxDelivery();
  return { id: created.id, created: true };
}

/** Sends an alert to everyone who wants its type now, and records how many it went to. */
async function dispatch(db: Prisma.TransactionClient, alertId: string, now: Date, overdueSince: Date | null): Promise<number> {
  const alert = await db.managementAlert.findUniqueOrThrow({
    where: { id: alertId },
    select: {
      id: true,
      type: true,
      reason: true,
      applicationId: true,
      application: { select: { reference: true, status: true, service: { select: { name: true } }, assignedAdmin: { select: { fullName: true } } } },
    },
  });
  const recipients = await db.managementRecipient.findMany({
    where: { active: true, immediate: true, alerts: { has: alert.type } },
    select: { id: true, email: true, contactId: true, phoneVerifiedAt: true },
  });
  const whatsappReady = checkWhatsAppConfig(getEnv()).ready;
  const app = alert.application;
  const status = app ? STATUS_META[app.status].label : undefined;
  const staffName = app ? (app.assignedAdmin?.fullName ?? "Nobody yet") : undefined;
  const overdue = overdueSince && overdueSince < now ? durationLabel((now.getTime() - overdueSince.getTime()) / 60_000) : undefined;
  const title = ALERT_LABELS[alert.type];
  const path = alert.applicationId ? `/admin/applications/${alert.applicationId}` : "/admin/operations";

  let reached = 0;
  for (const r of recipients) {
    let any = false;
    if (r.email) {
      await enqueueEmails(db, [
        {
          template: "management.alert",
          to: r.email,
          dedupeKey: `mgmt:${alert.id}:${r.id}:email`,
          payload: { title, reference: app?.reference, serviceName: app?.service.name, status, staffName, overdue, reason: alert.reason, path },
        },
      ]);
      any = true;
    }
    if (whatsappReady && r.contactId && r.phoneVerifiedAt) {
      await queueTemplateMessage(db, {
        contactId: r.contactId,
        applicationId: alert.applicationId,
        purpose: "management.alert",
        values: {
          applicationReference: app?.reference ?? "-",
          serviceName: app?.service.name ?? "-",
          applicationStatus: status ?? "-",
          staffName: staffName ?? "-",
          overdueDuration: overdue ?? "-",
          escalationReason: `${title}: ${redactSensitive(alert.reason)}`,
        },
        dedupeKey: `mgmt:${alert.id}:${r.id}:whatsapp`,
      });
      any = true;
    }
    if (any) reached++;
  }
  const outcome: ManagementAlertStatus = reached > 0 ? "SENT" : "NO_RECIPIENTS";
  await db.managementAlert.update({ where: { id: alert.id }, data: { status: outcome, recipients: reached, sentAt: reached > 0 ? now : null } });
  return reached;
}

// ─── Staff escalations, with approval ────────────────────────────────────────

type Staff = { adminId: string; permissions: ReadonlySet<Permission>; meta?: RequestMeta; requestId?: string };
export type EscalationFailure = { ok: false; reason: "not_found" | "sensitive" | "forbidden" | "decided" | "own" };

/** Staff with a permission, active, except some. */
async function staffWith(permission: Permission, except: string[] = []): Promise<string[]> {
  const rows = await getDb().adminUser.findMany({
    where: { isActive: true, deletedAt: null, id: { notIn: except } },
    select: {
      id: true,
      role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
      permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
    },
  });
  return rows
    .filter((row) =>
      effectivePermissions(
        row.role.permissions.map((p) => p.permission.key),
        row.permissionOverrides.map((o) => ({ permission: o.permission.key, effect: o.effect })),
      ).has(permission),
    )
    .map((row) => row.id);
}

/**
 * A staff member asks management to look at an application. It waits for approval: nothing
 * reaches management's WhatsApp or email until an approver agrees.
 */
export async function requestEscalation(actor: Staff, applicationId: string, reason: string): Promise<{ ok: true; id: string } | EscalationFailure> {
  const db = getDb();
  const app = await db.registrationApplication.findFirst({ where: { id: applicationId, deletedAt: null }, select: { id: true, reference: true, service: { select: { name: true } } } });
  if (!app) return { ok: false, reason: "not_found" };
  const text = reason.trim();
  if (looksSensitive(text)) return { ok: false, reason: "sensitive" };
  const alert = await db.$transaction(async (tx) => {
    const created = await tx.managementAlert.create({
      data: { type: "STAFF_ESCALATION", status: "PENDING_APPROVAL", applicationId: app.id, reason: text.slice(0, REASON_MAX), createdById: actor.adminId, dedupeKey: `staff:${randomUUID()}` },
      select: { id: true },
    });
    await recordAudit(
      { actorType: "ADMIN", actorId: actor.adminId, action: "management_alert.requested", entityType: "ManagementAlert", entityId: created.id, meta: actor.meta, requestId: actor.requestId, metadata: { applicationId: app.id } },
      tx,
    );
    return created;
  });
  const approvers = await staffWith("management.approve", [actor.adminId]);
  await notifyStaff(
    approvers.map((adminId) => ({
      adminId,
      applicationId: app.id,
      type: "staff.approval_needed",
      title: "Escalation to management needs approval",
      body: `${app.service.name}, ${app.reference}`,
      dedupeKey: `mgmt:${alert.id}:approve:${adminId}`,
    })),
  );
  return { ok: true, id: alert.id };
}

/** Approve (sends it) or reject (never sent). The author cannot decide their own. */
export async function decideEscalation(
  actor: Staff,
  id: string,
  decision: "approve" | "reject",
  note: string | undefined,
  now = new Date(),
): Promise<{ ok: true; status: ManagementAlertStatus } | EscalationFailure> {
  if (!actor.permissions.has("management.approve")) return { ok: false, reason: "forbidden" };
  const db = getDb();
  const alert = await db.managementAlert.findUnique({ where: { id }, select: { id: true, status: true, createdById: true, applicationId: true, type: true } });
  if (!alert || alert.type !== "STAFF_ESCALATION") return { ok: false, reason: "not_found" };
  if (alert.createdById === actor.adminId) return { ok: false, reason: "own" };
  const cleanNote = note?.trim() || null;
  if (cleanNote && looksSensitive(cleanNote)) return { ok: false, reason: "sensitive" };
  const decided = await db.$transaction(async (tx) => {
    const { count } = await tx.managementAlert.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data: { status: decision === "approve" ? "SENT" : "REJECTED", decidedById: actor.adminId, decidedAt: now, decisionNote: cleanNote?.slice(0, REASON_MAX) ?? null },
    });
    if (count === 0) return null;
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: actor.adminId,
        action: decision === "approve" ? "management_alert.approved" : "management_alert.rejected",
        entityType: "ManagementAlert",
        entityId: id,
        meta: actor.meta,
        requestId: actor.requestId,
      },
      tx,
    );
    // Approved: queued in the same transaction, so an approval is never recorded without its sending.
    return decision === "approve" ? await dispatch(tx, id, now, null) : 0;
  });
  if (decided === null) return { ok: false, reason: "decided" };
  if (decided > 0) await scheduleOutboxDelivery();
  if (alert.createdById && alert.applicationId) {
    await notifyStaff([
      {
        adminId: alert.createdById,
        applicationId: alert.applicationId,
        type: "staff.approval_decided",
        title: decision === "approve" ? "Your escalation was sent to management" : "Your escalation was not sent",
        body: cleanNote ?? (decision === "approve" ? "Approved." : "Rejected."),
        dedupeKey: `mgmt:${id}:decided`,
      },
    ]);
  }
  const final = await db.managementAlert.findUniqueOrThrow({ where: { id }, select: { status: true } });
  return { ok: true, status: final.status };
}

// ─── Lists ───────────────────────────────────────────────────────────────────

export const ALERT_VIEWS = ["pending", "sent", "all"] as const;
export type AlertView = (typeof ALERT_VIEWS)[number];

export type AlertItem = {
  id: string;
  type: ManagementAlertType;
  typeLabel: string;
  status: ManagementAlertStatus;
  applicationId: string | null;
  reference: string | null;
  serviceName: string | null;
  reason: string;
  level: number | null;
  createdBy: string | null;
  createdByMe: boolean;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  recipients: number;
  deliveries: { whatsapp: Record<string, number>; email: Record<string, number> };
  createdAt: Date;
};

export async function listAlerts(actor: { adminId: string }, query: { view?: AlertView; page: number; pageSize: number }) {
  const db = getDb();
  const where: Prisma.ManagementAlertWhereInput =
    query.view === "pending" ? { status: "PENDING_APPROVAL" } : query.view === "sent" ? { status: { in: ["SENT", "NO_RECIPIENTS"] } } : {};
  const [rows, total] = await Promise.all([
    db.managementAlert.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        type: true,
        status: true,
        applicationId: true,
        reason: true,
        level: true,
        createdById: true,
        decidedAt: true,
        decisionNote: true,
        recipients: true,
        createdAt: true,
        application: { select: { reference: true, service: { select: { name: true } } } },
        createdBy: { select: { fullName: true } },
        decidedBy: { select: { fullName: true } },
      },
    }),
    db.managementAlert.count({ where }),
  ]);
  const items: AlertItem[] = [];
  for (const row of rows) items.push({
    id: row.id,
    type: row.type,
    typeLabel: ALERT_LABELS[row.type],
    status: row.status,
    applicationId: row.applicationId,
    reference: row.application?.reference ?? null,
    serviceName: row.application?.service.name ?? null,
    reason: row.reason,
    level: row.level,
    createdBy: row.createdBy?.fullName ?? null,
    createdByMe: row.createdById === actor.adminId,
    decidedBy: row.decidedBy?.fullName ?? null,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    recipients: row.recipients,
    deliveries: await deliveries(db, row.id),
    createdAt: row.createdAt,
  });
  return { items, total };
}

/** For hooks: raises an alert, logging instead of failing the work that raised it. */
export async function raiseAlertSafely(input: RaiseInput, now = new Date()): Promise<void> {
  try {
    await raiseAlert(input, now);
  } catch (error) {
    log.warn("management.alert_failed", { type: input.type, errorClass: error instanceof Error ? error.name : "unknown" });
  }
}

/** Delivery states of an alert's messages, by channel, e.g. { DELIVERED: 2, FAILED: 1 }. */
async function deliveries(db: Client, alertId: string) {
  const [wa, email] = await Promise.all([
    db.whatsAppMessage.groupBy({ by: ["status"], where: { dedupeKey: { startsWith: `mgmt:${alertId}:` } }, _count: true }),
    db.emailOutbox.groupBy({ by: ["status"], where: { dedupeKey: { startsWith: `mgmt:${alertId}:` } }, _count: true }),
  ]);
  return {
    whatsapp: Object.fromEntries(wa.filter((g) => g.status).map((g) => [g.status!, g._count])),
    email: Object.fromEntries(email.map((g) => [g.status, g._count])),
  };
}

export const countPendingApprovals = () => getDb().managementAlert.count({ where: { status: "PENDING_APPROVAL" } });
