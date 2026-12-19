import { describe, expect, it } from "vitest";

import { createAdminAccount, loadAdminPermissions } from "@/modules/administration/staff.service";
import {
  ADMIN_OTP,
  ADMIN_SESSION,
  resendAdminCode,
  revokeAllAdminSessions,
  revokeAdminSession,
  startAdminChallenge,
  validateAdminSession,
  verifyAdminCode,
} from "@/modules/authentication/admin-auth.service";
import { LOCKOUT_THRESHOLD } from "@/modules/authentication/lockout";

import { codeFrom, uniqueEmail, uniqueMeta, setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const PASSWORD = "staff password phrase";

async function staff(roleKey: "SUPER_ADMIN" | "SUPPORT" | "REVIEWER" = "REVIEWER") {
  const email = uniqueEmail("staff");
  const { id } = await createAdminAccount({ email, fullName: "Bola Staff", roleKey, password: PASSWORD });
  return { id, email };
}

async function challenge(email: string) {
  const result = await startAdminChallenge(email, PASSWORD, uniqueMeta());
  if (!result.ok) throw new Error(`challenge failed: ${result.reason}`);
  return { challengeId: result.challengeId, code: codeFrom(t.lastMailTo(email)) };
}

const otherCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("step 1: password", () => {
  it("emails a 6-digit code, keeps it out of the subject and stores only its hash", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    const mail = t.lastMailTo(email);
    expect(mail.subject).not.toContain(code);
    const row = await t.prisma.adminLoginChallenge.findUniqueOrThrow({ where: { id: challengeId } });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(code);
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(ADMIN_OTP.ttlMinutes * 60_000);
  });

  it("answers the same for an unknown email, a wrong password and a deactivated account", async () => {
    const active = await staff();
    const inactive = await staff();
    await t.prisma.adminUser.update({ where: { id: inactive.id }, data: { isActive: false } });
    const before = t.outbox.length;
    expect(await startAdminChallenge(uniqueEmail("ghost"), PASSWORD, uniqueMeta())).toEqual({ ok: false, reason: "invalid" });
    expect(await startAdminChallenge(active.email, "wrong password!!", uniqueMeta())).toEqual({ ok: false, reason: "invalid" });
    expect(await startAdminChallenge(inactive.email, PASSWORD, uniqueMeta())).toEqual({ ok: false, reason: "invalid" });
    expect(t.outbox.length).toBe(before);
  });

  it("starting again cancels the previous challenge", async () => {
    const { email } = await staff();
    const first = await challenge(email);
    await challenge(email);
    expect(await verifyAdminCode(first.challengeId, first.code, uniqueMeta())).toEqual({ ok: false, reason: "expired" });
  });
});

describe("step 2: code", () => {
  it("signs in with the right code and creates an 8-hour session", async () => {
    const { id, email } = await staff();
    const { challengeId, code } = await challenge(email);
    const result = await verifyAdminCode(challengeId, code, uniqueMeta());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.adminId).toBe(id);
    const session = await t.prisma.adminSession.findUniqueOrThrow({ where: { id: result.sessionId } });
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBeLessThanOrEqual(ADMIN_SESSION.maxAgeSeconds * 1000);
    expect(await t.prisma.auditLog.count({ where: { actorId: id, action: "admin.login.success" } })).toBe(1);
  });

  it("cannot be replayed", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    expect((await verifyAdminCode(challengeId, code, uniqueMeta())).ok).toBe(true);
    expect(await verifyAdminCode(challengeId, code, uniqueMeta())).toEqual({ ok: false, reason: "expired" });
  });

  it("succeeds only once when the same code is submitted concurrently", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    const results = await Promise.all(Array.from({ length: 5 }, () => verifyAdminCode(challengeId, code, uniqueMeta())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await t.prisma.adminSession.count({ where: { adminUser: { email } } })).toBe(1);
  });

  it("allows 5 attempts in total, then burns the challenge", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    const wrong = otherCode(code);
    const outcomes = [];
    for (let i = 0; i < ADMIN_OTP.maxAttempts; i++) outcomes.push(await verifyAdminCode(challengeId, wrong, uniqueMeta()));
    expect(outcomes[0]).toEqual({ ok: false, reason: "invalid", attemptsLeft: 4 });
    expect(outcomes.at(-1)).toEqual({ ok: false, reason: "expired" });
    // Even the right code no longer works.
    expect(await verifyAdminCode(challengeId, code, uniqueMeta())).toEqual({ ok: false, reason: "expired" });
  });

  it("caps parallel guessing at the attempt limit", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    const wrong = otherCode(code);
    await Promise.all(Array.from({ length: 12 }, () => verifyAdminCode(challengeId, wrong, uniqueMeta())));
    const row = await t.prisma.adminLoginChallenge.findUniqueOrThrow({ where: { id: challengeId } });
    expect(row.attempts).toBe(ADMIN_OTP.maxAttempts);
  });

  it("rejects an expired code", async () => {
    const { email } = await staff();
    const { challengeId, code } = await challenge(email);
    await t.prisma.adminLoginChallenge.update({ where: { id: challengeId }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await verifyAdminCode(challengeId, code, uniqueMeta())).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a correct code if the account was deactivated in the meantime", async () => {
    const { id, email } = await staff();
    const { challengeId, code } = await challenge(email);
    await t.prisma.adminUser.update({ where: { id }, data: { isActive: false } });
    expect(await verifyAdminCode(challengeId, code, uniqueMeta())).toEqual({ ok: false, reason: "expired" });
  });
});

describe("resending codes", () => {
  it("enforces a cooldown, invalidates the old code and caps the number of sends", async () => {
    const { email } = await staff();
    const { challengeId, code: firstCode } = await challenge(email);
    expect(await resendAdminCode(challengeId, uniqueMeta())).toMatchObject({ ok: false, reason: "cooldown" });

    const backdate = () =>
      t.prisma.adminLoginChallenge.update({
        where: { id: challengeId },
        data: { lastSentAt: new Date(Date.now() - ADMIN_OTP.resendCooldownSeconds * 1000 - 1000) },
      });
    await backdate();
    expect(await resendAdminCode(challengeId, uniqueMeta())).toEqual({ ok: true });
    const secondCode = codeFrom(t.lastMailTo(email));
    await backdate();
    expect(await resendAdminCode(challengeId, uniqueMeta())).toEqual({ ok: true });
    await backdate();
    expect(await resendAdminCode(challengeId, uniqueMeta())).toEqual({ ok: false, reason: "limit" });

    const latest = codeFrom(t.lastMailTo(email));
    if (firstCode !== latest) {
      expect((await verifyAdminCode(challengeId, firstCode, uniqueMeta())).ok).toBe(false);
    }
    if (secondCode !== latest) {
      expect((await verifyAdminCode(challengeId, secondCode, uniqueMeta())).ok).toBe(false);
    }
    expect((await verifyAdminCode(challengeId, latest, uniqueMeta())).ok).toBe(true);
  });
});

describe("lockout", () => {
  it("locks the account after repeated wrong passwords, blocking even the right one", async () => {
    const { id, email } = await staff();
    for (let i = 0; i < LOCKOUT_THRESHOLD; i++) await startAdminChallenge(email, `wrong ${i} password`, uniqueMeta());
    expect(await startAdminChallenge(email, PASSWORD, uniqueMeta())).toEqual({ ok: false, reason: "throttled" });
    const admin = await t.prisma.adminUser.findUniqueOrThrow({ where: { id } });
    expect(admin.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("counts wrong codes towards the lockout", async () => {
    const { id, email } = await staff();
    const { challengeId, code } = await challenge(email);
    for (let i = 0; i < ADMIN_OTP.maxAttempts; i++) await verifyAdminCode(challengeId, otherCode(code), uniqueMeta());
    const admin = await t.prisma.adminUser.findUniqueOrThrow({ where: { id } });
    expect(admin.failedLoginCount).toBe(ADMIN_OTP.maxAttempts);
    expect(admin.lockedUntil).not.toBeNull();
  });
});

describe("sessions and permissions", () => {
  async function signedIn(roleKey: "SUPER_ADMIN" | "SUPPORT" | "REVIEWER" = "REVIEWER") {
    const account = await staff(roleKey);
    const { challengeId, code } = await challenge(account.email);
    const result = await verifyAdminCode(challengeId, code, uniqueMeta());
    if (!result.ok) throw new Error("sign-in failed");
    return { ...account, sessionId: result.sessionId };
  }

  it("resolves permissions from the role, fresh on every request", async () => {
    const { id, sessionId } = await signedIn("SUPPORT");
    const before = await validateAdminSession(sessionId);
    expect([...before!.permissions].sort()).toEqual(["conversations.read_all", "conversations.reply", "notes.write", "registrations.read"]);

    const permission = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "documents.read" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: id, permissionId: permission.id, effect: "GRANT" } });
    const notes = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "notes.write" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: id, permissionId: notes.id, effect: "DENY" } });

    const after = await validateAdminSession(sessionId);
    expect([...after!.permissions].sort()).toEqual(["conversations.read_all", "conversations.reply", "documents.read", "registrations.read"]);
    expect([...(await loadAdminPermissions(id))].sort()).toEqual(["conversations.read_all", "conversations.reply", "documents.read", "registrations.read"]);
  });

  it("ends sessions on revocation, deactivation, lockout, expiry and idleness", async () => {
    const revoked = await signedIn();
    await revokeAdminSession(revoked.sessionId);
    expect(await validateAdminSession(revoked.sessionId)).toBeNull();

    const deactivated = await signedIn();
    await t.prisma.adminUser.update({ where: { id: deactivated.id }, data: { isActive: false } });
    expect(await validateAdminSession(deactivated.sessionId)).toBeNull();

    const locked = await signedIn();
    await t.prisma.adminUser.update({ where: { id: locked.id }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
    expect(await validateAdminSession(locked.sessionId)).toBeNull();

    const expired = await signedIn();
    await t.prisma.adminSession.update({ where: { id: expired.sessionId }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await validateAdminSession(expired.sessionId)).toBeNull();

    const idle = await signedIn();
    await t.prisma.adminSession.update({
      where: { id: idle.sessionId },
      data: { lastSeenAt: new Date(Date.now() - ADMIN_SESSION.idleSeconds * 1000 - 1000) },
    });
    expect(await validateAdminSession(idle.sessionId)).toBeNull();
  });

  it("revokes every session of a staff member at once", async () => {
    const { id, email } = await signedIn();
    const again = await challenge(email);
    const second = await verifyAdminCode(again.challengeId, again.code, uniqueMeta());
    if (!second.ok) throw new Error("sign-in failed");
    expect(await revokeAllAdminSessions(id)).toBe(2);
    expect(await validateAdminSession(second.sessionId)).toBeNull();
  });

  it("customer session ids are not admin sessions", async () => {
    expect(await validateAdminSession("00000000-0000-7000-8000-000000000000")).toBeNull();
  });
});
