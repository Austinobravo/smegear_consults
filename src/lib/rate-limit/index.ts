import "server-only";

import { getDb } from "@/lib/db/client";

/**
 * Fixed-window rate limiting stored in Postgres (`rate_limit_buckets`), so
 * limits hold across server instances without extra infrastructure.
 * One atomic upsert per check: concurrent requests cannot both slip under the limit.
 */

export type RateLimitRule = { limit: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number };

export async function consumeRateLimit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  const rows = await getDb().$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO rate_limit_buckets (key, "windowStart", count, "updatedAt")
    VALUES (${key}, now(), 1, now())
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN rate_limit_buckets."windowStart" <= now() - make_interval(secs => ${rule.windowSeconds})
        THEN 1 ELSE rate_limit_buckets.count + 1 END,
      "windowStart" = CASE
        WHEN rate_limit_buckets."windowStart" <= now() - make_interval(secs => ${rule.windowSeconds})
        THEN now() ELSE rate_limit_buckets."windowStart" END,
      "updatedAt" = now()
    RETURNING count, "windowStart"`;

  const { count, windowStart } = rows[0]!;
  const resetAt = windowStart.getTime() + rule.windowSeconds * 1000;
  return {
    allowed: count <= rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
  };
}

/** Clears a key, for example after a successful login. */
export async function resetRateLimit(key: string): Promise<void> {
  await getDb().rateLimitBucket.deleteMany({ where: { key } });
}

/** Limits used by the authentication flows and public forms. Keys are built from hashes, never raw emails or IPs. */
export const RATE_LIMITS = {
  customerLoginIp: { limit: 20, windowSeconds: 15 * 60 },
  customerLoginAccount: { limit: 10, windowSeconds: 15 * 60 },
  registerIp: { limit: 10, windowSeconds: 60 * 60 },
  emailSendAccount: { limit: 5, windowSeconds: 60 * 60 },
  passwordResetIp: { limit: 10, windowSeconds: 60 * 60 },
  adminLoginIp: { limit: 10, windowSeconds: 15 * 60 },
  adminLoginAccount: { limit: 5, windowSeconds: 15 * 60 },
  adminOtpIp: { limit: 20, windowSeconds: 15 * 60 },
  contactIp: { limit: 5, windowSeconds: 60 * 60 },
  uploadActor: { limit: 60, windowSeconds: 60 * 60 },
  documentLinkActor: { limit: 300, windowSeconds: 60 * 60 },
  /** Any create/update/delete through the REST API by a signed-in customer or staff member. API keys have their own per-key limit. */
  sessionWriteActor: { limit: 120, windowSeconds: 60 },
  dataExportUser: { limit: 5, windowSeconds: 60 * 60 },
  /** Staff revealing full identity and bank numbers. */
  revealSensitiveActor: { limit: 60, windowSeconds: 60 * 60 },
  /** Customers asking for a code to connect their WhatsApp number. */
  whatsappLinkUser: { limit: 10, windowSeconds: 60 * 60 },
  /** Customers writing to our team from the portal. */
  customerMessageUser: { limit: 30, windowSeconds: 10 * 60 },
  /** Messages kept from one WhatsApp number (unknown numbers land in a queue staff read; files are downloaded and stored). */
  whatsappInboundContact: { limit: 60, windowSeconds: 60 * 60 },
  /** Admins sending a WhatsApp test message (each one is a real, charged message). */
  whatsappTestActor: { limit: 10, windowSeconds: 60 * 60 },
  /** Public "track an application" lookups, per visitor and per reference (stops guessing the email for a known reference). */
  trackIp: { limit: 20, windowSeconds: 15 * 60 },
  trackReference: { limit: 10, windowSeconds: 15 * 60 },
} as const satisfies Record<string, RateLimitRule>;
