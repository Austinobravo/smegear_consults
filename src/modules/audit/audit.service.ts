import "server-only";

import type { ActorType, Prisma } from "@/generated/prisma/client";
import { keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";

import { redact } from "./redact";

export type AuditEvent = {
  actorType: ActorType;
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  meta?: RequestMeta;
  requestId?: string;
  metadata?: Record<string, unknown>;
};

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

/**
 * Appends to the audit log. Pass a transaction client to record the event
 * atomically with the change it describes. IPs are stored only as keyed hashes.
 */
export async function recordAudit(event: AuditEvent, client: Client = getDb()): Promise<void> {
  await client.auditLog.create({
    data: {
      actorType: event.actorType,
      actorId: event.actorId ?? null,
      action: event.action,
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      ipHash: event.meta?.ip ? keyed.hashIp(event.meta.ip) : null,
      userAgent: event.meta?.userAgent ?? null,
      requestId: event.requestId ?? null,
      metadata: event.metadata ? (redact(event.metadata) as Prisma.InputJsonValue) : undefined,
    },
  });
}
