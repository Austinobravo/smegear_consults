import { describe, expect, it } from "vitest";

import { LOCKOUT_THRESHOLD } from "@/modules/authentication/lockout";
import {
  authenticateCustomer,
  CUSTOMER_SESSION,
  registerCustomer,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  revokeAllCustomerSessions,
  revokeCustomerSession,
  validateCustomerSession,
  verifyEmail,
} from "@/modules/authentication/customer-auth.service";

import { tokenFrom, uniqueEmail, uniqueMeta, setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const PASSWORD = "a long and memorable phrase";

async function registered(email = uniqueEmail()) {
  const meta = uniqueMeta();
  await registerCustomer({ fullName: "Ada Obi", email, password: PASSWORD, acceptTerms: true }, meta);
  return { email, meta };
}

describe("registration", () => {
  it("creates the account with a hashed password, a consent record and a verification email", async () => {
    const { email } = await registered();
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.emailVerifiedAt).toBeNull();
    expect(await t.prisma.consentRecord.count({ where: { userId: user.id, purpose: "account" } })).toBe(1);

    const mail = t.lastMailTo(email);
    expect(mail.subject).toMatch(/confirm your email/i);
    expect(mail.text).toContain("http://localhost:3000/verify-email?token=");
  });

  it("does not reveal that an address is taken, and tells its owner instead", async () => {
    const { email } = await registered();
    const before = t.outbox.length;
    const result = await registerCustomer(
      { fullName: "Someone Else", email, password: "another long phrase here", acceptTerms: true },
      uniqueMeta(),
    );
    expect(result).toEqual({ ok: true });
    expect(await t.prisma.user.count({ where: { email } })).toBe(1);
    expect(t.outbox.length).toBe(before + 1);
    expect(t.lastMailTo(email).subject).toMatch(/already have/i);
  });
});

describe("email verification", () => {
  it("verifies once; the token cannot be replayed", async () => {
    const { email } = await registered();
    const token = tokenFrom(t.lastMailTo(email));
    expect(await verifyEmail(token, uniqueMeta())).toEqual({ ok: true });
    expect((await t.prisma.user.findUniqueOrThrow({ where: { email } })).emailVerifiedAt).not.toBeNull();
    expect(await verifyEmail(token, uniqueMeta())).toEqual({ ok: false });
  });

  it("rejects expired, unknown and superseded tokens", async () => {
    const { email } = await registered();
    const first = tokenFrom(t.lastMailTo(email));
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    await resendVerificationEmail(user.id);
    const second = tokenFrom(t.lastMailTo(email));
    expect(second).not.toBe(first);
    expect(await verifyEmail(first, uniqueMeta())).toEqual({ ok: false }); // superseded
    expect(await verifyEmail("x".repeat(43), uniqueMeta())).toEqual({ ok: false });

    await t.prisma.verificationToken.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await verifyEmail(second, uniqueMeta())).toEqual({ ok: false });
  });

  it("stores only a hash of each token", async () => {
    const { email } = await registered();
    const token = tokenFrom(t.lastMailTo(email));
    const rows = await t.prisma.verificationToken.findMany({ where: { user: { email } } });
    expect(rows.every((row) => row.tokenHash !== token && !row.tokenHash.includes(token))).toBe(true);
  });
});

describe("sign-in", () => {
  it("signs in with the right password and creates a session row", async () => {
    const { email } = await registered();
    const result = await authenticateCustomer(email, PASSWORD, uniqueMeta());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const session = await t.prisma.userSession.findUniqueOrThrow({ where: { id: result.sessionId } });
    expect(session.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await validateCustomerSession(result.sessionId)).toEqual({ userId: result.userId });
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const { email } = await registered();
    expect(await authenticateCustomer(email, "wrong password!!", uniqueMeta())).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticateCustomer(uniqueEmail("ghost"), PASSWORD, uniqueMeta())).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("locks the account after repeated failures, even for the right password, and records it", async () => {
    const { email } = await registered();
    for (let i = 0; i < LOCKOUT_THRESHOLD; i++) {
      await authenticateCustomer(email, `wrong password ${i}`, uniqueMeta());
    }
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.failedLoginCount).toBe(LOCKOUT_THRESHOLD);
    expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await authenticateCustomer(email, PASSWORD, uniqueMeta())).toEqual({ ok: false, reason: "throttled" });
    expect(await t.prisma.auditLog.count({ where: { actorId: user.id, action: "customer.login.failed" } })).toBe(
      LOCKOUT_THRESHOLD,
    );
  });

  it("rate-limits guessing from one IP across many accounts", async () => {
    const meta = uniqueMeta();
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await authenticateCustomer(uniqueEmail("spray"), "irrelevant pw", meta));
    expect(results.slice(0, 20).every((r) => !r.ok && r.reason === "invalid")).toBe(true);
    expect(results[20]).toEqual({ ok: false, reason: "throttled" });
  });
});

describe("sessions", () => {
  async function signedIn() {
    const { email } = await registered();
    const result = await authenticateCustomer(email, PASSWORD, uniqueMeta());
    if (!result.ok) throw new Error("sign-in failed");
    return result;
  }

  it("rejects a revoked session immediately", async () => {
    const { sessionId } = await signedIn();
    await revokeCustomerSession(sessionId);
    expect(await validateCustomerSession(sessionId)).toBeNull();
  });

  it("rejects expired and idle sessions", async () => {
    const a = await signedIn();
    await t.prisma.userSession.update({ where: { id: a.sessionId }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await validateCustomerSession(a.sessionId)).toBeNull();

    const b = await signedIn();
    await t.prisma.userSession.update({
      where: { id: b.sessionId },
      data: { lastSeenAt: new Date(Date.now() - CUSTOMER_SESSION.idleSeconds * 1000 - 1000) },
    });
    expect(await validateCustomerSession(b.sessionId)).toBeNull();
  });

  it("rejects sessions of deleted accounts and unknown session ids", async () => {
    const { sessionId, userId } = await signedIn();
    await t.prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    expect(await validateCustomerSession(sessionId)).toBeNull();
    expect(await validateCustomerSession("00000000-0000-7000-8000-000000000000")).toBeNull();
    expect(await validateCustomerSession(undefined)).toBeNull();
  });

  it("signs out everywhere", async () => {
    const { email } = await registered();
    const first = await authenticateCustomer(email, PASSWORD, uniqueMeta());
    const second = await authenticateCustomer(email, PASSWORD, uniqueMeta());
    if (!first.ok || !second.ok) throw new Error("sign-in failed");
    expect(await revokeAllCustomerSessions(first.userId)).toBe(2);
    expect(await validateCustomerSession(first.sessionId)).toBeNull();
    expect(await validateCustomerSession(second.sessionId)).toBeNull();
  });
});

describe("password reset", () => {
  it("resets once, unlocks the account, signs out every session and notifies the owner", async () => {
    const { email } = await registered();
    const session = await authenticateCustomer(email, PASSWORD, uniqueMeta());
    if (!session.ok) throw new Error("sign-in failed");
    await t.prisma.user.update({ where: { email }, data: { failedLoginCount: 9, lockedUntil: new Date(Date.now() + 60_000) } });

    await requestPasswordReset(email, uniqueMeta());
    const token = tokenFrom(t.lastMailTo(email));
    const newPassword = "a brand new phrase to use";
    expect(await resetPassword(token, newPassword, uniqueMeta())).toEqual({ ok: true });
    expect(await resetPassword(token, "yet another phrase here", uniqueMeta())).toEqual({ ok: false, reason: "invalid_link" });

    expect(await validateCustomerSession(session.sessionId)).toBeNull();
    expect(t.lastMailTo(email).subject).toMatch(/password was changed/i);
    expect((await authenticateCustomer(email, newPassword, uniqueMeta())).ok).toBe(true);
    expect((await authenticateCustomer(email, PASSWORD, uniqueMeta())).ok).toBe(false);
  });

  it("answers identically for unknown addresses and sends nothing", async () => {
    const before = t.outbox.length;
    expect(await requestPasswordReset(uniqueEmail("nobody"), uniqueMeta())).toEqual({ ok: true });
    expect(t.outbox.length).toBe(before);
  });

  it("does not accept a verification token as a reset token", async () => {
    const { email } = await registered();
    const verifyToken = tokenFrom(t.lastMailTo(email));
    expect(await resetPassword(verifyToken, "a brand new phrase to use", uniqueMeta())).toEqual({ ok: false, reason: "invalid_link" });
  });

  it("limits how many emails one account can trigger", async () => {
    const { email } = await registered();
    const before = t.outbox.filter((m) => m.to === email).length;
    for (let i = 0; i < 8; i++) await requestPasswordReset(email, uniqueMeta());
    const sent = t.outbox.filter((m) => m.to === email).length - before;
    expect(sent).toBe(5); // RATE_LIMITS.emailSendAccount: 5 per hour; the requests still answer the same
  });
});
