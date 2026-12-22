import "server-only";

import { randomUUID } from "node:crypto";

import type { EmailStatus, Prisma } from "@/generated/prisma/client";
import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { classifyMailError, sendMail } from "@/lib/mailer";
import { recordAudit } from "@/modules/audit/audit.service";

import { checkPayload, InvalidPayloadError, renderTemplate, type TemplateName, type TemplatePayload } from "./templates";
import { log } from "@/lib/log";

/**
 * The email outbox. Notifications are written in the same transaction as the
 * change they describe, so a rolled-back change never emails anyone and a
 * committed one always will. A worker delivers them afterwards: right after the
 * request (see `scheduleOutboxDelivery`) and from the scheduled job, which also
 * retries failures with backoff. Delivery is at least once: a worker that dies
 * after the SMTP server accepted a message may cause one repeat.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

/** Minutes to wait after the 1st, 2nd, … failed attempt. */
export const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 240, 720] as const;
/** Attempts before an email is given up on (marked DEAD for staff to see). */
export const MAX_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1;
/** A claim older than this belongs to a worker that stopped; the row is retried. */
export const STALE_CLAIM_MINUTES = 10;
/** Sent emails are deleted after this many days, failed ones after RETAIN_DEAD_DAYS. */
export const RETAIN_SENT_DAYS = 30;
export const RETAIN_DEAD_DAYS = 90;

export type OutboxEmail<T extends TemplateName> = { template: T; to: string; payload: TemplatePayload<T>; dedupeKey: string };

/**
 * Queues emails inside the caller's transaction. A repeated dedupe key is
 * skipped silently (ON CONFLICT DO NOTHING), which does not abort the
 * surrounding transaction the way a unique violation would.
 */
export async function enqueueEmails(db: Client, emails: OutboxEmail<TemplateName>[]): Promise<void> {
  if (emails.length === 0) return;
  await db.emailOutbox.createMany({
    data: emails.map((email) => ({
      template: email.template,
      toEmail: email.to.trim().toLowerCase(),
      payload: checkPayload(email.template, email.payload) as Prisma.InputJsonValue,
      dedupeKey: email.dedupeKey,
    })),
    skipDuplicates: true,
  });
}

export type ProcessSummary = { claimed: number; sent: number; retrying: number; dead: number };

/**
 * Delivers due emails. Each row is claimed with a conditional update, so any
 * number of workers can run at once without sending the same row twice.
 */
export async function processOutbox({ limit = 25, now = new Date(), deadline }: { limit?: number; now?: Date; deadline?: number } = {}): Promise<ProcessSummary> {
  const db = getDb();
  const workerId = randomUUID();
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MINUTES * 60_000);
  const candidates = await db.emailOutbox.findMany({
    where: {
      OR: [
        { status: { in: ["PENDING", "FAILED"] }, nextAttemptAt: { lte: now } },
        { status: "SENDING", lockedAt: { lt: staleBefore } },
      ],
    },
    select: { id: true, status: true, attempts: true },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
  });

  const summary: ProcessSummary = { claimed: 0, sent: 0, retrying: 0, dead: 0 };
  const base = getEnv().APP_BASE_URL.replace(/\/$/, "");

  for (const candidate of candidates) {
    // Out of time: the rest wait for the next run.
    if (deadline !== undefined && Date.now() > deadline) break;
    const { count } = await db.emailOutbox.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: "SENDING", lockedAt: now, lockedBy: workerId, attempts: { increment: 1 } },
    });
    if (count === 0) continue; // Another worker took it.
    summary.claimed++;
    const attempt = candidate.attempts + 1;
    const mine = { id: candidate.id, lockedBy: workerId };
    // A stale claim means a worker died sending it. Past the limit it stops here, so one email
    // that kills its worker cannot hold the front of the queue for ever.
    if (candidate.status === "SENDING" && attempt > MAX_ATTEMPTS) {
      await db.emailOutbox.updateMany({ where: mine, data: { status: "DEAD", lastError: "INTERRUPTED", lockedAt: null, lockedBy: null } });
      log.warn("outbox.attempt_failed", { outboxId: candidate.id, attempt, code: "INTERRUPTED", gaveUp: true, retryInMinutes: null });
      summary.dead++;
      continue;
    }

    const row = await db.emailOutbox.findUnique({ where: { id: candidate.id }, select: { template: true, toEmail: true, payload: true } });
    if (!row) continue;
    let rendered;
    try {
      rendered = renderTemplate(row.template, row.payload, { base });
    } catch (error) {
      const invalid = error instanceof InvalidPayloadError;
      await db.emailOutbox.updateMany({ where: mine, data: { status: "DEAD", lastError: invalid ? "INVALID_PAYLOAD" : "RENDER_FAILED", lockedAt: null, lockedBy: null } });
      log.warn("outbox.invalid_payload", { outboxId: candidate.id, template: row.template, errorClass: invalid ? "InvalidPayloadError" : ((error as Error)?.name ?? "Error") });
      summary.dead++;
      continue;
    }

    try {
      const { messageId } = await sendMail({ to: row.toEmail, ...rendered });
      await db.emailOutbox.updateMany({
        where: mine,
        data: { status: "SENT", sentAt: new Date(), messageId: messageId?.slice(0, 255) ?? null, lastError: null, lockedAt: null, lockedBy: null },
      });
      log.info("outbox.sent", { outboxId: candidate.id, template: row.template, attempt });
      summary.sent++;
    } catch (error) {
      const failure = classifyMailError(error);
      const giveUp = failure.permanent || attempt >= MAX_ATTEMPTS;
      const delay = RETRY_BACKOFF_MINUTES[Math.min(attempt - 1, RETRY_BACKOFF_MINUTES.length - 1)]!;
      await db.emailOutbox.updateMany({
        where: mine,
        data: {
          status: giveUp ? "DEAD" : "FAILED",
          lastError: failure.code,
          nextAttemptAt: new Date(now.getTime() + delay * 60_000),
          lockedAt: null,
          lockedBy: null,
        },
      });
      log.warn("outbox.attempt_failed", { outboxId: candidate.id, template: row.template, attempt, code: failure.code, gaveUp: giveUp, retryInMinutes: giveUp ? null : delay });
      if (giveUp) summary.dead++;
      else summary.retrying++;
    }
  }
  return summary;
}

/** Deletes old delivered and abandoned emails, so recipients' details are not kept longer than needed. */
export async function purgeOutbox(now = new Date()): Promise<number> {
  const day = 86_400_000;
  const { count } = await getDb().emailOutbox.deleteMany({
    where: {
      OR: [
        { status: "SENT", sentAt: { lt: new Date(now.getTime() - RETAIN_SENT_DAYS * day) } },
        { status: "DEAD", updatedAt: { lt: new Date(now.getTime() - RETAIN_DEAD_DAYS * day) } },
      ],
    },
  });
  return count;
}

/**
 * Starts background work as soon as the current request has been answered: due
 * domain events first (they may queue emails), then email delivery, so nothing
 * waits for the next scheduled run. Outside a request (scripts, tests) it does
 * nothing; the scheduled job does the same work instead.
 */
export async function scheduleOutboxDelivery(): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(async () => {
      try {
        const { processDueEvents } = await import("@/modules/events/handlers");
        await processDueEvents({ limit: 10 });
      } catch (error) {
        log.warn("events.immediate_processing_failed", { errorClass: (error as Error)?.name ?? "Error" });
      }
      try {
        await processOutbox({ limit: 10 });
      } catch (error) {
        log.warn("outbox.immediate_delivery_failed", { errorClass: (error as Error)?.name ?? "Error" });
      }
      try {
        const { processWhatsAppOutbox } = await import("@/modules/whatsapp/outbox.service");
        await processWhatsAppOutbox({ limit: 10 });
      } catch (error) {
        log.warn("whatsapp.immediate_delivery_failed", { errorClass: (error as Error)?.name ?? "Error" });
      }
    });
  } catch {
    // Not inside a request.
  }
}

// ─── Staff view ──────────────────────────────────────────────────────────────

/** `amina.bello@example.com` → `a••••••••••@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}${"•".repeat(Math.min(at - 1, 10))}${email.slice(at)}`;
}

export type OutboxEntry = {
  id: string;
  template: string;
  to: string;
  status: EmailStatus;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  sentAt: string | null;
  createdAt: string;
};

export async function listOutbox({ page, pageSize, status }: { page: number; pageSize: number; status?: EmailStatus }) {
  const db = getDb();
  const where: Prisma.EmailOutboxWhereInput = status ? { status } : {};
  const [rows, total, grouped] = await Promise.all([
    db.emailOutbox.findMany({
      where,
      select: { id: true, template: true, toEmail: true, status: true, attempts: true, lastError: true, nextAttemptAt: true, sentAt: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
    }),
    db.emailOutbox.count({ where }),
    db.emailOutbox.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries((["PENDING", "SENDING", "SENT", "FAILED", "DEAD"] as const).map((s) => [s, 0])) as Record<EmailStatus, number>;
  for (const group of grouped) counts[group.status] = group._count._all;
  const items: OutboxEntry[] = rows.map((row) => ({
    id: row.id,
    template: row.template,
    to: maskEmail(row.toEmail),
    status: row.status,
    attempts: row.attempts,
    lastError: row.lastError,
    nextAttemptAt: row.status === "PENDING" || row.status === "FAILED" ? row.nextAttemptAt.toISOString() : null,
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
  return { items, counts, meta: pageMeta(page, pageSize, total) };
}

/** Puts a failed or abandoned email back in the queue with a fresh set of attempts. */
export async function retryEmail(id: string, adminId: string): Promise<"queued" | "not_found" | "not_retryable"> {
  const db = getDb();
  const row = await db.emailOutbox.findUnique({ where: { id }, select: { status: true, template: true } });
  if (!row) return "not_found";
  const { count } = await db.emailOutbox.updateMany({
    where: { id, status: { in: ["FAILED", "DEAD"] } },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null },
  });
  if (count === 0) return "not_retryable";
  await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "email.retried", entityType: "EmailOutbox", entityId: id, metadata: { template: row.template } });
  return "queued";
}
