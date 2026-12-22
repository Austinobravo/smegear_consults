import "server-only";

import { randomUUID } from "node:crypto";

import type { ActorType, ApplicationStatus, Prisma, WaitingOn } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";
import { recordAudit } from "@/modules/audit/audit.service";

/**
 * The domain event outbox. A business change and the event describing it are written in
 * one transaction, so a rolled-back change publishes nothing and a committed one is never
 * lost, whatever happens to email or WhatsApp afterwards. A worker then hands each event
 * to its handlers (src/modules/events/handlers.ts), which decide who hears about it.
 * Handlers must be idempotent: delivery is at least once.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

export type AssignmentReason = "assigned" | "reassigned" | "unassigned" | "staff_deactivated" | "access_removed";
export type SubmissionChannel = "customer" | "partner" | "staff";

/** Every event type and its payload. Payloads hold ids, statuses and labels only, never personal data. */
export type EventPayloads = {
  "application.submitted": { reference: string; channel: SubmissionChannel };
  "application.resubmitted": { reference: string; channel: SubmissionChannel };
  "application.status_changed": { reference: string; from: ApplicationStatus; to: ApplicationStatus };
  "application.assigned": { reference: string; adminId: string | null; previousAdminId: string | null; reason: AssignmentReason };
  /** Ids only: the text stays encrypted in the conversation. */
  "conversation.message_created": { reference: string; messageId: string; author: "CUSTOMER" | "STAFF"; internal: boolean };
  /** Staff marked it as filed with an agency (name and expected date are not personal data), or back from one. */
  "application.waiting_changed": { reference: string; waitingOn: WaitingOn; authority: string | null; expectedAt: string | null; changed: boolean };
};
export type EventType = keyof EventPayloads;

export type EventActor = { type: ActorType; id: string | null };

export type PublishInput<T extends EventType> = {
  type: T;
  /** Unique per business occurrence (e.g. `history:<status history id>`). A repeat is ignored. */
  key: string;
  applicationId?: string | null;
  actor: EventActor;
  payload: EventPayloads[T];
  correlationId?: string | null;
};

/**
 * Records an event inside the caller's transaction. A repeated key is skipped
 * (ON CONFLICT DO NOTHING), which does not abort the surrounding transaction.
 */
export async function publishEvent<T extends EventType>(db: Client, input: PublishInput<T>): Promise<void> {
  await db.domainEvent.createMany({
    data: [
      {
        type: input.type,
        eventKey: input.key,
        applicationId: input.applicationId ?? null,
        actorType: input.actor.type,
        actorId: input.actor.id,
        payload: input.payload as Prisma.InputJsonValue,
        correlationId: input.correlationId?.slice(0, 100) ?? null,
      },
    ],
    skipDuplicates: true,
  });
}

/** What a handler receives: the stored event, typed by its `type`. */
export type StoredEvent<T extends EventType = EventType> = {
  id: string;
  type: T;
  applicationId: string | null;
  actorType: ActorType;
  actorId: string | null;
  payload: EventPayloads[T];
  correlationId: string | null;
  createdAt: Date;
};

export type EventHandler<T extends EventType> = (event: StoredEvent<T>) => Promise<void>;
export type HandlerRegistry = { [T in EventType]?: readonly EventHandler<T>[] };

/** Minutes to wait after the 1st, 2nd, … failed attempt. */
export const EVENT_RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 240] as const;
export const EVENT_MAX_ATTEMPTS = EVENT_RETRY_BACKOFF_MINUTES.length + 1;
/** A claim older than this belongs to a worker that stopped; the event is retried. */
export const EVENT_STALE_CLAIM_MINUTES = 10;
/** Processed events are deleted after this many days, abandoned ones after EVENT_RETAIN_DEAD_DAYS. */
export const EVENT_RETAIN_DONE_DAYS = 30;
export const EVENT_RETAIN_DEAD_DAYS = 90;

export type EventSummary = { claimed: number; done: number; retrying: number; dead: number };

/**
 * Runs due events through their handlers. Each event is claimed with a conditional
 * update, so several workers can run at once without handling the same event twice
 * concurrently. An event without handlers is simply marked done.
 */
export async function processEvents(
  handlers: HandlerRegistry,
  { limit = 25, now = new Date(), deadline }: { limit?: number; now?: Date; deadline?: number } = {},
): Promise<EventSummary> {
  const db = getDb();
  const workerId = randomUUID();
  const staleBefore = new Date(now.getTime() - EVENT_STALE_CLAIM_MINUTES * 60_000);
  const candidates = await db.domainEvent.findMany({
    where: {
      OR: [
        { status: { in: ["PENDING", "FAILED"] }, nextAttemptAt: { lte: now } },
        { status: "PROCESSING", lockedAt: { lt: staleBefore } },
      ],
    },
    select: { id: true, status: true, attempts: true },
    // Oldest first, so the events of one application are handled in the order they happened.
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  });

  const summary: EventSummary = { claimed: 0, done: 0, retrying: 0, dead: 0 };
  for (const candidate of candidates) {
    if (deadline !== undefined && Date.now() > deadline) break;
    const { count } = await db.domainEvent.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: "PROCESSING", lockedAt: now, lockedBy: workerId, attempts: { increment: 1 } },
    });
    if (count === 0) continue; // Another worker took it.
    summary.claimed++;
    const attempt = candidate.attempts + 1;
    const mine = { id: candidate.id, lockedBy: workerId };
    // A stale claim means a worker died handling it. Past the limit it stops here, so one event
    // that kills its worker cannot hold the front of the queue for ever.
    if (candidate.status === "PROCESSING" && attempt > EVENT_MAX_ATTEMPTS) {
      await db.domainEvent.updateMany({ where: mine, data: { status: "DEAD", lastError: "INTERRUPTED", lockedAt: null, lockedBy: null } });
      log.warn("events.handler_failed", { eventId: candidate.id, attempt, errorClass: "INTERRUPTED", gaveUp: true });
      summary.dead++;
      continue;
    }
    const event = (await db.domainEvent.findUnique({
      where: { id: candidate.id },
      select: { id: true, type: true, applicationId: true, actorType: true, actorId: true, payload: true, correlationId: true, createdAt: true },
    })) as unknown as StoredEvent | null;
    if (!event) continue;

    try {
      const list = (handlers[event.type] ?? []) as readonly EventHandler<EventType>[];
      for (const handle of list) await handle(event);
      await db.domainEvent.updateMany({ where: mine, data: { status: "DONE", processedAt: new Date(), lastError: null, lockedAt: null, lockedBy: null } });
      summary.done++;
    } catch (error) {
      const giveUp = attempt >= EVENT_MAX_ATTEMPTS;
      const delay = EVENT_RETRY_BACKOFF_MINUTES[Math.min(attempt - 1, EVENT_RETRY_BACKOFF_MINUTES.length - 1)]!;
      // Only the error class is stored: messages can quote data.
      const errorClass = (error as Error)?.name ?? "Error";
      await db.domainEvent.updateMany({
        where: mine,
        data: {
          status: giveUp ? "DEAD" : "FAILED",
          lastError: errorClass.slice(0, 100),
          nextAttemptAt: new Date(now.getTime() + delay * 60_000),
          lockedAt: null,
          lockedBy: null,
        },
      });
      log.warn("events.handler_failed", { eventId: event.id, type: event.type, attempt, errorClass, gaveUp: giveUp, correlationId: event.correlationId });
      if (giveUp) summary.dead++;
      else summary.retrying++;
    }
  }
  return summary;
}

/** Deletes handled and abandoned events once they are no longer useful for tracing. */
export async function purgeEvents(now = new Date()): Promise<number> {
  const day = 86_400_000;
  const { count } = await getDb().domainEvent.deleteMany({
    where: {
      OR: [
        { status: "DONE", processedAt: { lt: new Date(now.getTime() - EVENT_RETAIN_DONE_DAYS * day) } },
        { status: "DEAD", updatedAt: { lt: new Date(now.getTime() - EVENT_RETAIN_DEAD_DAYS * day) } },
      ],
    },
  });
  return count;
}

// ─── Staff view of failed events ─────────────────────────────────────────────

/** Events that failed (still retrying) or were abandoned, newest first: what may not have been notified. */
export async function listFailedEvents({ page, pageSize }: { page: number; pageSize: number }) {
  const db = getDb();
  const where: Prisma.DomainEventWhereInput = { status: { in: ["FAILED", "DEAD"] } };
  const [rows, total] = await Promise.all([
    db.domainEvent.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        type: true,
        status: true,
        attempts: true,
        lastError: true,
        nextAttemptAt: true,
        createdAt: true,
        application: { select: { id: true, reference: true } },
      },
    }),
    db.domainEvent.count({ where }),
  ]);
  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      type: r.type,
      status: r.status as "FAILED" | "DEAD",
      attempts: r.attempts,
      lastError: r.lastError,
      nextAttemptAt: r.status === "FAILED" ? r.nextAttemptAt : null,
      createdAt: r.createdAt,
      application: r.application,
    })),
  };
}

/** Runs a failed or abandoned event again, with a fresh set of attempts. Handlers are idempotent. */
export async function retryEvent(id: string, adminId: string) {
  const db = getDb();
  const row = await db.domainEvent.findUnique({ where: { id }, select: { type: true } });
  if (!row) return "not_found" as const;
  const { count } = await db.domainEvent.updateMany({
    where: { id, status: { in: ["FAILED", "DEAD"] } },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null, lockedAt: null, lockedBy: null },
  });
  if (count === 0) return "not_retryable" as const;
  await recordAudit({ actorType: "ADMIN", actorId: adminId, action: "event.retried", entityType: "DomainEvent", entityId: id, metadata: { type: row.type } });
  return "queued" as const;
}
