import "server-only";

import { createHash } from "node:crypto";

import { Prisma, type IdempotencyScope } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { failure, success } from "@/lib/http/responses";

import { ApiError } from "./errors";
import type { ApiActor } from "./route";

/** How long a completed response is replayed for the same key. */
export const IDEMPOTENCY_TTL_HOURS = 24;

const KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,255}$/;

export type StoredResult = { status: number; message: string; data: unknown };

function scopeOf(actor: ApiActor): { scopeType: IdempotencyScope; scopeId: string } {
  switch (actor.kind) {
    case "customer":
      return { scopeType: "USER", scopeId: actor.userId };
    case "apiClient":
      return { scopeType: "API_CLIENT", scopeId: actor.clientId };
    case "admin":
      return { scopeType: "ADMIN", scopeId: actor.adminId };
  }
}

/** Canonical JSON (sorted keys), so the same body always hashes the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** The `Idempotency-Key` header, validated; null when absent and not required. */
export function idempotencyKey(request: Request, { required }: { required: boolean }): string | null {
  const key = request.headers.get("idempotency-key");
  if (key === null) {
    if (required) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Send an Idempotency-Key header with this request.");
    return null;
  }
  if (!KEY_PATTERN.test(key)) {
    throw new ApiError(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 8 to 255 letters, digits, - _ : or .");
  }
  return key;
}

/**
 * Runs `operation` at most once per actor and key. A retry with the same key
 * and body replays the first result (header `Idempotent-Replayed: true`); the
 * same key with a different body, or while the first request is still running,
 * is a 409. Server errors are not stored, so they can be retried.
 */
export async function withIdempotency(
  requestId: string,
  actor: ApiActor,
  key: string | null,
  body: unknown,
  operation: () => Promise<StoredResult & { applicationId?: string }>,
): Promise<Response> {
  if (!key) {
    const result = await operation();
    return success(requestId, result.data, { status: result.status, message: result.message });
  }

  const db = getDb();
  const scope = scopeOf(actor);
  const requestHash = createHash("sha256").update(canonical(body)).digest("hex");
  const where = { scopeType_scopeId_key: { ...scope, key } };
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_HOURS * 3_600_000);

  // An expired record is as good as none.
  await db.idempotencyRecord.deleteMany({ where: { ...scope, key, expiresAt: { lte: new Date() } } });
  try {
    await db.idempotencyRecord.create({ data: { ...scope, key, requestHash, expiresAt } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const existing = await db.idempotencyRecord.findUnique({ where });
    if (!existing) throw new ApiError(409, "IDEMPOTENCY_IN_PROGRESS", "A request with this Idempotency-Key is in progress.");
    if (existing.requestHash !== requestHash) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used with a different request body.");
    }
    if (existing.state === "IN_PROGRESS") {
      throw new ApiError(409, "IDEMPOTENCY_IN_PROGRESS", "A request with this Idempotency-Key is in progress.");
    }
    const stored = existing.responseBody as {
      message: string;
      data?: unknown;
      error?: { code: string; errors: { path: string; message: string }[] | null };
    };
    if (stored.error) {
      return failure(requestId, existing.responseStatus ?? 400, stored.error.code, stored.message, {
        errors: stored.error.errors ?? undefined,
        headers: { "Idempotent-Replayed": "true" },
      });
    }
    return success(requestId, stored.data, {
      status: existing.responseStatus ?? 200,
      message: stored.message,
      headers: { "Idempotent-Replayed": "true" },
    });
  }

  let result: StoredResult & { applicationId?: string };
  try {
    result = await operation();
  } catch (error) {
    // Client errors are final answers and are stored; anything else frees the key for a retry.
    if (error instanceof ApiError && error.status < 500) {
      await db.idempotencyRecord.update({
        where,
        data: {
          state: "COMPLETED",
          responseStatus: error.status,
          responseBody: { message: error.message, error: { code: error.code, errors: error.options.errors ?? null } },
        },
      });
    } else {
      await db.idempotencyRecord.delete({ where }).catch(() => {});
    }
    throw error;
  }
  await db.idempotencyRecord.update({
    where,
    data: {
      state: "COMPLETED",
      responseStatus: result.status,
      responseBody: { message: result.message, data: result.data } as Prisma.InputJsonValue,
      applicationId: result.applicationId ?? null,
    },
  });
  return success(requestId, result.data, { status: result.status, message: result.message });
}
