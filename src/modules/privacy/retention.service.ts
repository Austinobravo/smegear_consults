import "server-only";

import { getDb } from "@/lib/db/client";

/**
 * Data minimisation: security records are deleted once they are no longer
 * useful. Expired or revoked sessions and used or expired one-time tokens are
 * kept for 30 days (to investigate an incident), then deleted. Idempotency
 * records go when they expire, and rate-limit counters a day after last use.
 * The API request log (what partners called, never what they sent) is kept for 30 days.
 * WhatsApp connection codes go 30 days after use or expiry (webhook deliveries are purged
 * by the outbox job, also after 30 days).
 * Audit logs are never purged here: they are append-only by database trigger.
 */

export const SECURITY_RECORD_RETENTION_DAYS = 30;

export type PurgeSummary = {
  customerSessions: number;
  staffSessions: number;
  verificationTokens: number;
  loginChallenges: number;
  passwordLinks: number;
  idempotencyRecords: number;
  rateLimitBuckets: number;
  apiRequestLogs: number;
  whatsappLinkCodes: number;
};

export async function purgeExpiredRecords(now = new Date()): Promise<PurgeSummary> {
  const db = getDb();
  const cutoff = new Date(now.getTime() - SECURITY_RECORD_RETENTION_DAYS * 86_400_000);
  const stale = { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] };
  const usedOrExpired = { OR: [{ expiresAt: { lt: cutoff } }, { consumedAt: { lt: cutoff } }] };

  const [customerSessions, staffSessions, verificationTokens, loginChallenges, passwordLinks, idempotencyRecords, rateLimitBuckets, apiRequestLogs, whatsappLinkCodes] = await Promise.all([
    db.userSession.deleteMany({ where: stale }),
    db.adminSession.deleteMany({ where: stale }),
    db.verificationToken.deleteMany({ where: usedOrExpired }),
    db.adminLoginChallenge.deleteMany({ where: usedOrExpired }),
    db.adminPasswordToken.deleteMany({ where: usedOrExpired }),
    db.idempotencyRecord.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.rateLimitBucket.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - 86_400_000) } } }),
    db.apiRequestLog.deleteMany({ where: { createdAt: { lt: cutoff } } }),
    db.whatsAppLinkCode.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }] } }),
  ]);
  return {
    customerSessions: customerSessions.count,
    staffSessions: staffSessions.count,
    verificationTokens: verificationTokens.count,
    loginChallenges: loginChallenges.count,
    passwordLinks: passwordLinks.count,
    idempotencyRecords: idempotencyRecords.count,
    rateLimitBuckets: rateLimitBuckets.count,
    apiRequestLogs: apiRequestLogs.count,
    whatsappLinkCodes: whatsappLinkCodes.count,
  };
}
