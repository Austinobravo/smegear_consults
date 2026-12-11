import { describe, expect, it } from "vitest";

import { bootstrapSuperAdmin, completePasswordSetup } from "@/modules/administration/staff-management.service";

import { createStaff } from "../../support/api";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();

const linkIn = (html: string) => {
  const match = /\/admin\/set-password\?token=([A-Za-z0-9_-]+)/.exec(html);
  if (!match) throw new Error("No set-password link in the email");
  return match[1]!;
};

describe("first super admin from the deploy", () => {
  it("creates the account without a password, emails a one-time link, and leaves it alone once set up", async () => {
    const email = uniqueEmail("owner").toUpperCase();
    const created = await bootstrapSuperAdmin({ email, fullName: "Ada Owner" });
    expect(created).toEqual({ outcome: "created", delivered: true });

    const admin = await t.prisma.adminUser.findUniqueOrThrow({ where: { email: email.toLowerCase() }, include: { role: true } });
    expect(admin).toMatchObject({ fullName: "Ada Owner", isActive: true, lastLoginAt: null, role: { key: "SUPER_ADMIN" } });
    expect(await t.prisma.auditLog.count({ where: { action: "staff.bootstrapped", entityId: admin.id, actorType: "SYSTEM" } })).toBe(1);

    const mail = t.lastMailTo(email.toLowerCase());
    expect(mail.subject).toMatch(/staff account/i);
    const token = linkIn(mail.html);

    // The next deploy, while the link is still valid: nothing happens, no second email.
    const sentBefore = t.outbox.length;
    expect(await bootstrapSuperAdmin({ email, fullName: "Ada Owner" })).toEqual({ outcome: "link_pending" });
    expect(t.outbox.length).toBe(sentBefore);

    // The link expires unused: the next deploy sends a fresh one.
    await t.prisma.adminPasswordToken.updateMany({ where: { adminUserId: admin.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await bootstrapSuperAdmin({ email, fullName: "Ada Owner" })).toEqual({ outcome: "link_resent", delivered: true });
    const fresh = linkIn(t.lastMailTo(email.toLowerCase()).html);
    expect(fresh).not.toBe(token);

    // The owner chooses a password; later deploys leave the account alone.
    expect(await completePasswordSetup(fresh, "a-strong-passphrase-2026", { ip: null, userAgent: null })).toEqual({ ok: true });
    const sentAfter = t.outbox.length;
    expect(await bootstrapSuperAdmin({ email, fullName: "Ada Owner" })).toEqual({ outcome: "already_set_up" });
    expect(t.outbox.length).toBe(sentAfter);
  });

  it("never creates a second super admin, and never takes over another staff account", async () => {
    // A super admin exists from the previous test.
    const other = uniqueEmail("second");
    expect(await bootstrapSuperAdmin({ email: other, fullName: "Second Owner" })).toEqual({ outcome: "super_admin_exists" });
    expect(await t.prisma.adminUser.findUnique({ where: { email: other } })).toBeNull();

    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const officerRow = await t.prisma.adminUser.findUniqueOrThrow({ where: { id: officer.adminId } });
    expect(await bootstrapSuperAdmin({ email: officerRow.email, fullName: "Someone" })).toEqual({ outcome: "email_in_use" });
    expect((await t.prisma.adminUser.findUniqueOrThrow({ where: { id: officer.adminId }, include: { role: true } })).role.key).toBe("REGISTRATION_OFFICER");
  });

  it("withdraws a link that could not be emailed, so the next deploy sends it again", async () => {
    // Start from an installation with no super admin.
    await t.prisma.adminUser.updateMany({ where: { role: { key: "SUPER_ADMIN" } }, data: { deletedAt: new Date(), email: `deleted-${Date.now()}@example.invalid` } });
    const email = uniqueEmail("unlucky");
    t.useMail(async () => {
      throw Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    });
    try {
      expect(await bootstrapSuperAdmin({ email, fullName: "Unlucky Owner" })).toEqual({ outcome: "created", delivered: false });
    } finally {
      t.restoreMail();
    }
    const admin = await t.prisma.adminUser.findUniqueOrThrow({ where: { email } });
    expect(await t.prisma.adminPasswordToken.count({ where: { adminUserId: admin.id, consumedAt: null } })).toBe(0);

    expect(await bootstrapSuperAdmin({ email, fullName: "Unlucky Owner" })).toEqual({ outcome: "link_resent", delivered: true });
    expect(t.lastMailTo(email).html).toMatch(/\/admin\/set-password\?token=/);
  });
});
