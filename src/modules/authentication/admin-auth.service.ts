import "server-only";

import { randomUUID } from "node:crypto";

import { generateOtp, hashPassword, keyed, needsRehash, safeEqualHex, verifyPassword } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { deliverNow } from "@/lib/mailer";
import { adminOtpEmail } from "@/lib/mailer/templates";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { Permission } from "@/lib/rbac/permissions";
import { passwordBreachStatus } from "@/lib/security/breached-passwords";
import type { RequestMeta } from "@/lib/security/request-meta";
import { sendBreachedPasswordLink } from "@/modules/administration/staff-management.service";
import { loadAdminPermissions } from "@/modules/administration/staff.service";
import { recordAudit } from "@/modules/audit/audit.service";

import { getDummyPasswordHash } from "./dummy-hash";
import { isLocked, lockUntilAfterFailure } from "./lockout";

/**
 * Staff sign-in, in two steps:
 * 1. Email + password → a login challenge and a 6-digit code sent by email.
 * 2. Challenge + code → an AdminSession. This is the only way to create one.
 *
 * Codes are stored as HMACs bound to their challenge, expire after 10 minutes,
 * allow 5 attempts in total (resends do not reset the count) and are consumed
 * atomically, so a code works once even under concurrent requests.
 */

export const ADMIN_OTP = {
  ttlMinutes: 10,
  maxAttempts: 5,
  resendCooldownSeconds: 60,
  maxSends: 3,
} as const;

export const ADMIN_SESSION = {
  maxAgeSeconds: 24 * 60 * 60,
  idleSeconds: 8 * 60 * 60,
  touchIntervalSeconds: 60,
} as const;

const ipKey = (meta: RequestMeta) => (meta.ip ? keyed.hashIp(meta.ip) : "unknown");

async function registerFailure(adminId: string) {
  const db = getDb();
  const updated = await db.adminUser.update({
    where: { id: adminId },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });
  const lockedUntil = lockUntilAfterFailure(updated.failedLoginCount);
  if (lockedUntil) await db.adminUser.update({ where: { id: adminId }, data: { lockedUntil } });
  return { failedLoginCount: updated.failedLoginCount, locked: Boolean(lockedUntil) };
}

/** Sets a fresh code and emails it (never through the outbox: the code must not be stored). */
async function sendCode(challengeId: string, admin: { email: string; fullName: string }): Promise<boolean> {
  const code = generateOtp();
  await getDb().adminLoginChallenge.update({
    where: { id: challengeId },
    data: { codeHash: keyed.hashOtp(challengeId, code) },
  });
  const sent = await deliverNow(
    { to: admin.email, ...adminOtpEmail({ name: admin.fullName, code, expiresMinutes: ADMIN_OTP.ttlMinutes }) },
    { label: "admin sign-in code" },
  );
  return sent.ok;
}

// ─── Step 1: password ────────────────────────────────────────────────────────

export type ChallengeResult =
  | { ok: true; challengeId: string }
  | { ok: false; reason: "invalid" | "throttled" | "delivery_failed" }
  | { ok: false; reason: "password_breached"; linkSent: boolean };

export async function startAdminChallenge(email: string, password: string, meta: RequestMeta): Promise<ChallengeResult> {
  const [ipLimit, accountLimit] = await Promise.all([
    consumeRateLimit(`admin-login:ip:${ipKey(meta)}`, RATE_LIMITS.adminLoginIp),
    consumeRateLimit(`admin-login:account:${keyed.hashToken(`admin:${email}`)}`, RATE_LIMITS.adminLoginAccount),
  ]);
  if (!ipLimit.allowed || !accountLimit.allowed) return { ok: false, reason: "throttled" };

  const db = getDb();
  const admin = await db.adminUser.findUnique({ where: { email } });
  if (!admin || admin.deletedAt) {
    await verifyPassword(await getDummyPasswordHash(), password);
    await recordAudit({ actorType: "SYSTEM", action: "admin.login.unknown_account", meta });
    return { ok: false, reason: "invalid" };
  }
  if (isLocked(admin.lockedUntil)) {
    await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.locked", meta });
    return { ok: false, reason: "throttled" };
  }

  const passwordOk = await verifyPassword(admin.passwordHash, password);
  if (!passwordOk || !admin.isActive) {
    const failure = passwordOk ? null : await registerFailure(admin.id);
    await recordAudit({
      actorType: "ADMIN",
      actorId: admin.id,
      action: passwordOk ? "admin.login.inactive" : "admin.login.password_failed",
      meta,
      metadata: failure ?? undefined,
    });
    return { ok: false, reason: "invalid" };
  }

  // A password found in a known breach no longer signs anyone in: no code is sent, and the
  // staff member chooses a new password from an emailed link (repeat attempts reuse it).
  if ((await passwordBreachStatus(password)) === "breached") {
    const mail = await consumeRateLimit(`email:admin:${admin.id}`, RATE_LIMITS.emailSendAccount);
    const linkSent = mail.allowed ? await sendBreachedPasswordLink(admin) : true;
    await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.password_breached", meta, metadata: { linkSent, linkResent: mail.allowed } });
    return { ok: false, reason: "password_breached", linkSent };
  }

  if (needsRehash(admin.passwordHash)) {
    await db.adminUser.update({ where: { id: admin.id }, data: { passwordHash: await hashPassword(password) } });
  }

  const challengeId = randomUUID();
  await db.$transaction([
    // Starting again cancels any earlier challenge.
    db.adminLoginChallenge.updateMany({
      where: { adminUserId: admin.id, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    db.adminLoginChallenge.create({
      data: {
        id: challengeId,
        adminUserId: admin.id,
        codeHash: "pending",
        expiresAt: new Date(Date.now() + ADMIN_OTP.ttlMinutes * 60_000),
        maxAttempts: ADMIN_OTP.maxAttempts,
        ipHash: meta.ip ? keyed.hashIp(meta.ip) : null,
      },
    }),
  ]);
  if (!(await sendCode(challengeId, admin))) {
    // Nobody can use a challenge whose code never arrived; the password step must be repeated.
    await db.adminLoginChallenge.update({ where: { id: challengeId }, data: { consumedAt: new Date() } });
    await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.code_failed", entityType: "AdminLoginChallenge", entityId: challengeId, meta });
    return { ok: false, reason: "delivery_failed" };
  }
  await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.code_sent", entityType: "AdminLoginChallenge", entityId: challengeId, meta });
  return { ok: true, challengeId };
}

// ─── Resend ──────────────────────────────────────────────────────────────────

export type ResendCodeResult =
  | { ok: true }
  | { ok: false; reason: "cooldown"; retryAfterSeconds: number }
  | { ok: false; reason: "limit" | "expired" | "delivery_failed" };

export async function resendAdminCode(challengeId: string, meta: RequestMeta): Promise<ResendCodeResult> {
  const db = getDb();
  const challenge = await db.adminLoginChallenge.findUnique({
    where: { id: challengeId },
    include: { adminUser: { select: { email: true, fullName: true, isActive: true, deletedAt: true } } },
  });
  const now = Date.now();
  if (
    !challenge ||
    challenge.consumedAt ||
    challenge.expiresAt.getTime() <= now ||
    challenge.attempts >= challenge.maxAttempts ||
    !challenge.adminUser.isActive ||
    challenge.adminUser.deletedAt
  ) {
    return { ok: false, reason: "expired" };
  }
  const elapsed = (now - challenge.lastSentAt.getTime()) / 1000;
  if (elapsed < ADMIN_OTP.resendCooldownSeconds) {
    return { ok: false, reason: "cooldown", retryAfterSeconds: Math.ceil(ADMIN_OTP.resendCooldownSeconds - elapsed) };
  }
  // Conditional update: two concurrent resends cannot both pass the cap.
  const { count } = await db.adminLoginChallenge.updateMany({
    where: { id: challengeId, consumedAt: null, sendCount: { lt: ADMIN_OTP.maxSends } },
    data: {
      sendCount: { increment: 1 },
      lastSentAt: new Date(now),
      expiresAt: new Date(now + ADMIN_OTP.ttlMinutes * 60_000),
    },
  });
  if (count === 0) return { ok: false, reason: "limit" };
  if (!(await sendCode(challengeId, challenge.adminUser))) {
    // The previous code was replaced, so it no longer works; the cooldown still applies to the next try.
    await recordAudit({ actorType: "ADMIN", actorId: challenge.adminUserId, action: "admin.login.code_failed", entityType: "AdminLoginChallenge", entityId: challengeId, meta });
    return { ok: false, reason: "delivery_failed" };
  }
  await recordAudit({ actorType: "ADMIN", actorId: challenge.adminUserId, action: "admin.login.code_resent", entityType: "AdminLoginChallenge", entityId: challengeId, meta });
  return { ok: true };
}

// ─── Step 2: code ────────────────────────────────────────────────────────────

export type VerifyResult =
  | { ok: true; adminId: string; sessionId: string }
  | { ok: false; reason: "invalid"; attemptsLeft: number }
  | { ok: false; reason: "expired" | "throttled" };

export async function verifyAdminCode(challengeId: string, code: string, meta: RequestMeta): Promise<VerifyResult> {
  const ipLimit = await consumeRateLimit(`admin-otp:ip:${ipKey(meta)}`, RATE_LIMITS.adminOtpIp);
  if (!ipLimit.allowed) return { ok: false, reason: "throttled" };

  const db = getDb();
  // Count the attempt before checking the code, atomically, so parallel guesses cannot exceed the limit.
  const attempt = await db.adminLoginChallenge.updateMany({
    where: { id: challengeId, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: ADMIN_OTP.maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (attempt.count === 0) return { ok: false, reason: "expired" };

  const challenge = await db.adminLoginChallenge.findUniqueOrThrow({
    where: { id: challengeId },
    include: { adminUser: true },
  });
  const admin = challenge.adminUser;

  if (!safeEqualHex(keyed.hashOtp(challengeId, code), challenge.codeHash)) {
    const failure = await registerFailure(admin.id);
    await recordAudit({
      actorType: "ADMIN",
      actorId: admin.id,
      action: "admin.login.otp_failed",
      entityType: "AdminLoginChallenge",
      entityId: challengeId,
      meta,
      metadata: { attempts: challenge.attempts, ...failure },
    });
    const attemptsLeft = Math.max(0, challenge.maxAttempts - challenge.attempts);
    return attemptsLeft === 0 ? { ok: false, reason: "expired" } : { ok: false, reason: "invalid", attemptsLeft };
  }

  // Single use: only one request can flip consumedAt from null.
  const consumed = await db.adminLoginChallenge.updateMany({
    where: { id: challengeId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count === 0 || !admin.isActive || admin.deletedAt || isLocked(admin.lockedUntil)) {
    await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.otp_rejected", entityType: "AdminLoginChallenge", entityId: challengeId, meta });
    return { ok: false, reason: "expired" };
  }

  const now = new Date();
  const session = await db.$transaction(async (tx) => {
    await tx.adminUser.update({
      where: { id: admin.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    const created = await tx.adminSession.create({
      data: {
        adminUserId: admin.id,
        expiresAt: new Date(now.getTime() + ADMIN_SESSION.maxAgeSeconds * 1000),
        ipHash: meta.ip ? keyed.hashIp(meta.ip) : null,
        userAgent: meta.userAgent,
      },
    });
    await recordAudit({ actorType: "ADMIN", actorId: admin.id, action: "admin.login.success", entityType: "AdminSession", entityId: created.id, meta }, tx);
    return created;
  });
  return { ok: true, adminId: admin.id, sessionId: session.id };
}

// ─── Sessions ────────────────────────────────────────────────────────────────

export type ValidAdminSession = { adminId: string; sessionId: string; permissions: ReadonlySet<Permission> };

/** Revoked, expired, idle, deactivated or locked → null. Permissions are loaded fresh on every call. */
export async function validateAdminSession(sessionId: string | undefined): Promise<ValidAdminSession | null> {
  if (!sessionId) return null;
  const db = getDb();
  const session = await db.adminSession.findUnique({
    where: { id: sessionId },
    include: { adminUser: { select: { isActive: true, deletedAt: true, lockedUntil: true } } },
  });
  const now = Date.now();
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= now ||
    session.lastSeenAt.getTime() <= now - ADMIN_SESSION.idleSeconds * 1000 ||
    !session.adminUser.isActive ||
    session.adminUser.deletedAt ||
    isLocked(session.adminUser.lockedUntil)
  ) {
    return null;
  }
  if (session.lastSeenAt.getTime() <= now - ADMIN_SESSION.touchIntervalSeconds * 1000) {
    await db.adminSession.update({ where: { id: sessionId }, data: { lastSeenAt: new Date(now) } });
  }
  return { adminId: session.adminUserId, sessionId, permissions: await loadAdminPermissions(session.adminUserId) };
}

export async function revokeAdminSession(sessionId: string, revokedById?: string): Promise<void> {
  await getDb().adminSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: revokedById ?? null },
  });
}

export async function revokeAllAdminSessions(adminId: string, revokedById?: string): Promise<number> {
  const { count } = await getDb().adminSession.updateMany({
    where: { adminUserId: adminId, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: revokedById ?? null },
  });
  return count;
}
