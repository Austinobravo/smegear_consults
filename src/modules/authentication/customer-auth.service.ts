import "server-only";

import { generateToken, hashPassword, keyed, needsRehash, verifyPassword } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { deliverNow } from "@/lib/mailer";
import {
  accountExistsEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
} from "@/lib/mailer/templates";
import { consumeRateLimit, RATE_LIMITS, resetRateLimit } from "@/lib/rate-limit";
import { passwordBreachStatus } from "@/lib/security/breached-passwords";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";
import { linkStaffFiledApplicationsSafely } from "@/modules/registrations/account-link.service";

import type { RegisterInput } from "./auth.schema";
import { getDummyPasswordHash } from "./dummy-hash";
import { isLocked, lockUntilAfterFailure } from "./lockout";

/**
 * Customer accounts: registration, sign-in, revocable sessions, email
 * verification and password reset. Responses never reveal whether an email
 * address has an account.
 */

export const CUSTOMER_SESSION = {
  maxAgeSeconds: 7 * 24 * 60 * 60,
  idleSeconds: 3 * 24 * 60 * 60,
  touchIntervalSeconds: 5 * 60,
} as const;

const VERIFY_TTL_HOURS = 24;
const RESET_TTL_MINUTES = 30;
import { PRIVACY_POLICY_VERSION } from "./policy";

export { PRIVACY_POLICY_VERSION };

const subjectKey = (email: string) => keyed.hashToken(`email:${email}`);
const ipKey = (meta: RequestMeta) => (meta.ip ? keyed.hashIp(meta.ip) : "unknown");

function appUrl(pathname: string, params: Record<string, string>): string {
  const url = new URL(pathname, getEnv().APP_BASE_URL);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

// ─── Registration and email verification ─────────────────────────────────────

export type RegisterResult = { ok: true } | { ok: false; reason: "rate_limited" | "breached_password" };

export async function registerCustomer(input: RegisterInput, meta: RequestMeta): Promise<RegisterResult> {
  const limit = await consumeRateLimit(`register:ip:${ipKey(meta)}`, RATE_LIMITS.registerIp);
  if (!limit.allowed) return { ok: false, reason: "rate_limited" };
  // Says nothing about the address, so it cannot reveal whether an account exists.
  if ((await passwordBreachStatus(input.password)) === "breached") return { ok: false, reason: "breached_password" };

  // Hash first, so a known address responds as slowly as a new one (no timing oracle).
  const passwordHash = await hashPassword(input.password);
  const db = getDb();
  const existing = await db.user.findUnique({ where: { email: input.email } });
  if (existing) {
    // Same response as a new sign-up; the owner of the address is told instead.
    const mailLimit = await consumeRateLimit(`email:account:${existing.id}`, RATE_LIMITS.emailSendAccount);
    if (mailLimit.allowed && !existing.deletedAt) {
      await deliverNow(
        {
          to: existing.email,
          ...accountExistsEmail({
            name: existing.fullName,
            signInUrl: appUrl("/login", {}),
            resetUrl: appUrl("/forgot-password", {}),
          }),
        },
        { label: "account-exists notice" },
      );
    }
    await recordAudit({ actorType: "SYSTEM", action: "customer.register.duplicate", entityType: "User", entityId: existing.id, meta });
    return { ok: true };
  }

  const user = await db.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { email: input.email, fullName: input.fullName, phone: input.phone ?? null, passwordHash },
    });
    await tx.consentRecord.create({
      data: {
        userId: created.id,
        purpose: "account",
        policyVersion: PRIVACY_POLICY_VERSION,
        ipHash: meta.ip ? keyed.hashIp(meta.ip) : null,
      },
    });
    await recordAudit({ actorType: "USER", actorId: created.id, action: "customer.registered", entityType: "User", entityId: created.id, meta }, tx);
    return created;
  });

  await sendVerificationEmail(user.id);
  return { ok: true };
}

/** Emails a fresh confirmation link. A failure leaves the account usable: the customer can ask again. */
async function sendVerificationEmail(userId: string): Promise<boolean> {
  const db = getDb();
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const token = generateToken();
  await db.$transaction([
    // Only the newest link works.
    db.verificationToken.updateMany({
      where: { userId, purpose: "EMAIL_VERIFICATION", consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    db.verificationToken.create({
      data: {
        userId,
        purpose: "EMAIL_VERIFICATION",
        tokenHash: keyed.hashToken(token),
        expiresAt: new Date(Date.now() + VERIFY_TTL_HOURS * 3_600_000),
      },
    }),
  ]);
  const sent = await deliverNow(
    { to: user.email, ...verificationEmail({ name: user.fullName, url: appUrl("/verify-email", { token }), expiresHours: VERIFY_TTL_HOURS }) },
    { label: "email confirmation link" },
  );
  return sent.ok;
}

export type ResendResult = { ok: true } | { ok: false; reason: "already_verified" | "rate_limited" | "delivery_failed" };

export async function resendVerificationEmail(userId: string): Promise<ResendResult> {
  const user = await getDb().user.findUniqueOrThrow({ where: { id: userId } });
  if (user.emailVerifiedAt) return { ok: false, reason: "already_verified" };
  const limit = await consumeRateLimit(`email:account:${userId}`, RATE_LIMITS.emailSendAccount);
  if (!limit.allowed) return { ok: false, reason: "rate_limited" };
  return (await sendVerificationEmail(userId)) ? { ok: true } : { ok: false, reason: "delivery_failed" };
}

/** Consumes a single-use token atomically; returns its user id, or null if invalid, used or expired. */
async function consumeToken(token: string, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET"): Promise<string | null> {
  if (!token || token.length > 200) return null;
  const db = getDb();
  const record = await db.verificationToken.findUnique({ where: { tokenHash: keyed.hashToken(token) } });
  if (!record || record.purpose !== purpose) return null;
  const { count } = await db.verificationToken.updateMany({
    where: { id: record.id, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  });
  return count === 1 ? record.userId : null;
}

export async function verifyEmail(token: string, meta: RequestMeta): Promise<{ ok: boolean }> {
  const userId = await consumeToken(token, "EMAIL_VERIFICATION");
  if (!userId) return { ok: false };
  await getDb().user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  await recordAudit({ actorType: "USER", actorId: userId, action: "customer.email_verified", entityType: "User", entityId: userId, meta });
  // Now that the address is proven, applications staff filed for it join the account.
  await linkStaffFiledApplicationsSafely(userId);
  return { ok: true };
}

// ─── Sign-in and sessions ────────────────────────────────────────────────────

export type SignInResult =
  | { ok: true; userId: string; sessionId: string }
  | { ok: false; reason: "invalid" | "throttled" };

export async function authenticateCustomer(email: string, password: string, meta: RequestMeta): Promise<SignInResult> {
  const [ipLimit, accountLimit] = await Promise.all([
    consumeRateLimit(`login:ip:${ipKey(meta)}`, RATE_LIMITS.customerLoginIp),
    consumeRateLimit(`login:account:${subjectKey(email)}`, RATE_LIMITS.customerLoginAccount),
  ]);
  if (!ipLimit.allowed || !accountLimit.allowed) return { ok: false, reason: "throttled" };

  const db = getDb();
  const user = await db.user.findUnique({ where: { email } });
  if (!user || user.deletedAt) {
    await verifyPassword(await getDummyPasswordHash(), password); // equalise timing
    return { ok: false, reason: "invalid" };
  }
  if (isLocked(user.lockedUntil)) {
    await recordAudit({ actorType: "USER", actorId: user.id, action: "customer.login.locked", meta });
    return { ok: false, reason: "throttled" };
  }

  if (!(await verifyPassword(user.passwordHash, password))) {
    const updated = await db.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    const lockedUntil = lockUntilAfterFailure(updated.failedLoginCount);
    if (lockedUntil) await db.user.update({ where: { id: user.id }, data: { lockedUntil } });
    await recordAudit({
      actorType: "USER",
      actorId: user.id,
      action: "customer.login.failed",
      meta,
      metadata: { failedLoginCount: updated.failedLoginCount, locked: Boolean(lockedUntil) },
    });
    return { ok: false, reason: "invalid" };
  }

  const now = new Date();
  // Passwords chosen before the breach check existed (or since breached elsewhere) are caught
  // here; the password is checked in memory and only the flag is kept. "unknown" leaves it as is.
  const breach = await passwordBreachStatus(password);
  const upgradedHash = needsRehash(user.passwordHash) ? await hashPassword(password) : null;
  const session = await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: now,
        ...(upgradedHash ? { passwordHash: upgradedHash } : {}),
        ...(breach === "breached" ? { passwordBreachedAt: user.passwordBreachedAt ?? now } : breach === "clear" ? { passwordBreachedAt: null } : {}),
      },
    });
    const created = await tx.userSession.create({
      data: {
        userId: user.id,
        expiresAt: new Date(now.getTime() + CUSTOMER_SESSION.maxAgeSeconds * 1000),
        ipHash: meta.ip ? keyed.hashIp(meta.ip) : null,
        userAgent: meta.userAgent,
      },
    });
    await recordAudit({ actorType: "USER", actorId: user.id, action: "customer.login.success", entityType: "UserSession", entityId: created.id, meta }, tx);
    if (breach === "breached" && !user.passwordBreachedAt) {
      await recordAudit({ actorType: "SYSTEM", action: "customer.password_breached", entityType: "User", entityId: user.id, meta }, tx);
    }
    return created;
  });
  await resetRateLimit(`login:account:${subjectKey(email)}`);
  // Picks up anything staff filed for this (confirmed) address since the last sign-in.
  if (user.emailVerifiedAt) await linkStaffFiledApplicationsSafely(user.id);
  return { ok: true, userId: user.id, sessionId: session.id };
}

/** Resolves a session id from the JWT to its user, or null if revoked, expired, idle or the account is gone. */
export async function validateCustomerSession(sessionId: string | undefined): Promise<{ userId: string } | null> {
  if (!sessionId) return null;
  const db = getDb();
  const session = await db.userSession.findUnique({
    where: { id: sessionId },
    include: { user: { select: { deletedAt: true } } },
  });
  const now = Date.now();
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= now ||
    session.lastSeenAt.getTime() <= now - CUSTOMER_SESSION.idleSeconds * 1000 ||
    session.user.deletedAt
  ) {
    return null;
  }
  if (session.lastSeenAt.getTime() <= now - CUSTOMER_SESSION.touchIntervalSeconds * 1000) {
    await db.userSession.update({ where: { id: sessionId }, data: { lastSeenAt: new Date(now) } });
  }
  return { userId: session.userId };
}

export async function revokeCustomerSession(sessionId: string): Promise<void> {
  await getDb().userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** Signs the customer out everywhere (optionally keeping the current session). */
export async function revokeAllCustomerSessions(userId: string, exceptSessionId?: string): Promise<number> {
  const { count } = await getDb().userSession.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
  return count;
}

// ─── Password reset ──────────────────────────────────────────────────────────

/** Always resolves the same way, whether or not the address has an account. */
export async function requestPasswordReset(email: string, meta: RequestMeta): Promise<{ ok: true } | { ok: false; reason: "rate_limited" }> {
  const limit = await consumeRateLimit(`reset:ip:${ipKey(meta)}`, RATE_LIMITS.passwordResetIp);
  if (!limit.allowed) return { ok: false, reason: "rate_limited" };

  const db = getDb();
  const user = await db.user.findUnique({ where: { email } });
  if (!user || user.deletedAt) return { ok: true };
  const mailLimit = await consumeRateLimit(`email:account:${user.id}`, RATE_LIMITS.emailSendAccount);
  if (!mailLimit.allowed) return { ok: true };

  const token = generateToken();
  await db.$transaction([
    db.verificationToken.updateMany({
      where: { userId: user.id, purpose: "PASSWORD_RESET", consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    db.verificationToken.create({
      data: {
        userId: user.id,
        purpose: "PASSWORD_RESET",
        tokenHash: keyed.hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
      },
    }),
  ]);
  // The answer is the same whether or not delivery worked, so it cannot reveal which addresses have accounts.
  await deliverNow(
    { to: user.email, ...passwordResetEmail({ name: user.fullName, url: appUrl("/reset-password", { token }), expiresMinutes: RESET_TTL_MINUTES }) },
    { label: "password reset link" },
  );
  await recordAudit({ actorType: "USER", actorId: user.id, action: "customer.password_reset.requested", meta });
  return { ok: true };
}

/**
 * Sets a new password, unlocks the account and signs out every session. A breached password is
 * refused before the link is used up, so the customer can pick another with the same link.
 */
export async function resetPassword(
  token: string,
  newPassword: string,
  meta: RequestMeta,
): Promise<{ ok: true } | { ok: false; reason: "invalid_link" | "breached_password" }> {
  if ((await passwordBreachStatus(newPassword)) === "breached") return { ok: false, reason: "breached_password" };
  const userId = await consumeToken(token, "PASSWORD_RESET");
  if (!userId) return { ok: false, reason: "invalid_link" };
  const passwordHash = await hashPassword(newPassword);
  const db = getDb();
  const user = await db.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: userId },
      // Following the emailed link also proves the address belongs to them.
      data: { passwordHash, failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: new Date(), passwordBreachedAt: null },
    });
    await tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit({ actorType: "USER", actorId: userId, action: "customer.password_reset.completed", entityType: "User", entityId: userId, meta }, tx);
    return updated;
  });
  await deliverNow({ to: user.email, ...passwordChangedEmail({ name: user.fullName }) }, { label: "password-changed notice" });
  await linkStaffFiledApplicationsSafely(userId);
  return { ok: true };
}

// ─── Profile ─────────────────────────────────────────────────────────────────

export type CustomerProfile = { id: string; fullName: string; email: string; emailVerified: boolean; passwordBreached: boolean };

export async function getCustomerProfile(userId: string): Promise<CustomerProfile | null> {
  const user = await getDb().user.findUnique({
    where: { id: userId },
    select: { id: true, fullName: true, email: true, emailVerifiedAt: true, passwordBreachedAt: true, deletedAt: true },
  });
  if (!user || user.deletedAt) return null;
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    passwordBreached: Boolean(user.passwordBreachedAt),
  };
}
