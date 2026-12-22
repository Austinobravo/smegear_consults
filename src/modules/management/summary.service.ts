import "server-only";

import type { Prisma, SummaryFrequency } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { LAGOS_OFFSET_MINUTES } from "@/modules/follow-ups/calendar";
import { enqueueEmails, scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { queueTemplateMessage } from "@/modules/whatsapp/outbox.service";

import { DELIVERY_FAILURE_THRESHOLD } from "./alert-types";
import { raiseAlertSafely } from "./alerts.service";

/**
 * Daily and weekly summaries for management, and the once-a-day check on failing deliveries.
 * Run from the outbox cron: each summary goes once per period (the period's key is stored on
 * the recipient before anything is queued, and the deliveries have unique keys).
 */

const OPEN: Prisma.RegistrationApplicationWhereInput = { deletedAt: null, status: { in: ["SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED", "APPROVED"] } };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The Lagos calendar date of a moment, as YYYY-MM-DD, and its weekday (1 Monday … 7 Sunday). */
function lagosDay(at: Date): { date: string; weekday: number; midnight: Date } {
  const local = new Date(at.getTime() + LAGOS_OFFSET_MINUTES * 60_000);
  const date = local.toISOString().slice(0, 10);
  const weekday = ((local.getUTCDay() + 6) % 7) + 1;
  const midnight = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - LAGOS_OFFSET_MINUTES * 60_000);
  return { date, weekday, midnight };
}

/** The period a summary covers and when it is due, or null for no summary. */
export function summaryPeriod(frequency: SummaryFrequency, hour: number, now: Date): { key: string; dueAt: Date; from: Date; label: string } | null {
  if (frequency === "NONE") return null;
  const today = lagosDay(now);
  if (frequency === "DAILY") {
    const dueAt = new Date(today.midnight.getTime() + hour * HOUR);
    const label = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" }).format(new Date(dueAt.getTime() - DAY));
    return { key: today.date, dueAt, from: new Date(dueAt.getTime() - DAY), label };
  }
  const monday = new Date(today.midnight.getTime() - (today.weekday - 1) * DAY);
  const dueAt = new Date(monday.getTime() + hour * HOUR);
  const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Lagos" });
  return { key: `week-of-${lagosDay(monday).date}`, dueAt, from: new Date(dueAt.getTime() - 7 * DAY), label: `the week to ${fmt.format(new Date(dueAt.getTime() - DAY))}` };
}

export type SummaryCounts = {
  newApplications: number;
  completedApplications: number;
  overdueApplications: number;
  awaitingCustomers: number;
  awaitingStaff: number;
  awaitingAuthorities: number;
  unreadMessages: number;
  unassignedApplications: number;
  openEscalations: number;
};

export const SUMMARY_LABELS: Record<keyof SummaryCounts, string> = {
  newApplications: "New applications",
  completedApplications: "Completed",
  overdueApplications: "Overdue",
  awaitingCustomers: "Waiting on applicants",
  awaitingStaff: "Waiting on our team",
  awaitingAuthorities: "Waiting on agencies",
  unreadMessages: "Unanswered messages",
  unassignedApplications: "Unassigned",
  openEscalations: "Open escalations",
};

/** New and completed in the window; everything else as it stands now. */
export async function summaryCounts(from: Date, to: Date): Promise<SummaryCounts> {
  const db = getDb();
  const [newApplications, completed, overdue, byWaiting, unreadMessages, unassignedApplications, openEscalations] = await Promise.all([
    db.registrationApplication.count({ where: { deletedAt: null, submittedAt: { gte: from, lt: to } } }),
    db.registrationStatusHistory.findMany({ where: { toStatus: "COMPLETED", createdAt: { gte: from, lt: to } }, select: { applicationId: true }, distinct: ["applicationId"] }),
    db.followUpTask.findMany({ where: { status: "OVERDUE", application: OPEN }, select: { applicationId: true }, distinct: ["applicationId"] }),
    db.registrationApplication.groupBy({ by: ["waitingOn"], where: OPEN, _count: true }),
    db.conversation.count({ where: { status: "OPEN", awaiting: "STAFF", application: OPEN } }),
    db.registrationApplication.count({ where: { ...OPEN, assignedAdminId: null } }),
    db.escalation.count({ where: { resolvedAt: null, acknowledgedAt: null } }),
  ]);
  const waiting = (party: string) => byWaiting.find((g) => g.waitingOn === party)?._count ?? 0;
  return {
    newApplications,
    completedApplications: completed.length,
    overdueApplications: overdue.length,
    awaitingCustomers: waiting("CUSTOMER"),
    awaitingStaff: waiting("STAFF"),
    awaitingAuthorities: waiting("AUTHORITY"),
    unreadMessages,
    unassignedApplications,
    openEscalations,
  };
}

export type ManagementRun = { summaries: number; deliveryAlert: boolean };

/** Sends due summaries and checks today's failed deliveries. */
export async function runManagement({ now = new Date() }: { now?: Date } = {}): Promise<ManagementRun> {
  const db = getDb();
  const recipients = await db.managementRecipient.findMany({
    where: { active: true, summary: { not: "NONE" } },
    select: { id: true, email: true, contactId: true, phoneVerifiedAt: true, summary: true, summaryHour: true, lastSummaryKey: true, createdAt: true },
  });
  const whatsappReady = checkWhatsAppConfig(getEnv()).ready;
  const counted = new Map<string, Promise<SummaryCounts>>();
  let summaries = 0;
  for (const r of recipients) {
    const period = summaryPeriod(r.summary, r.summaryHour, now);
    // Not yet due, already sent, or the recipient was added after it was due (starts next time).
    if (!period || now < period.dueAt || r.lastSummaryKey === period.key || r.createdAt > period.dueAt) continue;
    const cacheKey = `${period.from.toISOString()}|${period.dueAt.toISOString()}`;
    if (!counted.has(cacheKey)) counted.set(cacheKey, summaryCounts(period.from, period.dueAt));
    const counts = await counted.get(cacheKey)!;
    const key = `mgmt-summary:${r.id}:${period.key}`;
    // The period is claimed and its deliveries queued together: a failure leaves the period
    // unclaimed for the next run, never claimed with nothing sent.
    let claimed: boolean;
    try {
      claimed = await db.$transaction(async (tx) => {
        const { count } = await tx.managementRecipient.updateMany({ where: { id: r.id, OR: [{ lastSummaryKey: null }, { lastSummaryKey: { not: period.key } }] }, data: { lastSummaryKey: period.key } });
        if (count === 0) return false;
        if (r.email) {
          await enqueueEmails(tx, [
            {
              template: "management.summary",
              to: r.email,
              dedupeKey: `${key}:email`,
              payload: { period: period.label, counts: (Object.keys(SUMMARY_LABELS) as (keyof SummaryCounts)[]).map((k) => ({ label: SUMMARY_LABELS[k], value: counts[k] })) },
            },
          ]);
        }
        if (whatsappReady && r.contactId && r.phoneVerifiedAt) {
          await queueTemplateMessage(tx, {
            contactId: r.contactId,
            applicationId: null,
            purpose: "management.summary",
            values: { summaryPeriod: period.label, ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, String(v)])) },
            dedupeKey: `${key}:whatsapp`,
          });
        }
        return true;
      });
    } catch (error) {
      // One recipient never stops the others: the period stays unclaimed for the next run.
      log.warn("management.summary_failed", { recipientId: r.id, errorClass: error instanceof Error ? error.name : "unknown" });
      continue;
    }
    if (!claimed) continue;
    summaries++;
  }

  // Failing deliveries to applicants: one alert a day, once enough have failed.
  const since = new Date(now.getTime() - DAY);
  const [emails, whatsapp] = await Promise.all([
    db.emailOutbox.count({ where: { status: "DEAD", updatedAt: { gte: since }, NOT: { dedupeKey: { startsWith: "mgmt" } } } }),
    db.whatsAppMessage.count({ where: { direction: "OUTBOUND", status: "FAILED", updatedAt: { gte: since }, NOT: { purpose: { startsWith: "management." } } } }),
  ]);
  let deliveryAlert = false;
  if (emails + whatsapp >= DELIVERY_FAILURE_THRESHOLD) {
    const parts = [emails ? `${emails} email${emails === 1 ? "" : "s"}` : "", whatsapp ? `${whatsapp} WhatsApp message${whatsapp === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    await raiseAlertSafely({ type: "DELIVERY_FAILURES", reason: `${parts} to applicants failed in the last 24 hours. Check Deliveries.`, dedupeKey: `delivery:${lagosDay(now).date}` }, now);
    deliveryAlert = true;
  }
  if (summaries > 0) await scheduleOutboxDelivery();
  return { summaries, deliveryAlert };
}
