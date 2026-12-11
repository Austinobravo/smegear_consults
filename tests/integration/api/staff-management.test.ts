import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as rolesGet } from "@/app/api/v1/admin/roles/route";
import { POST as passwordLinkPost } from "@/app/api/v1/admin/staff/[id]/password-link/route";
import { PATCH as staffPatch, GET as staffGet } from "@/app/api/v1/admin/staff/[id]/route";
import { DELETE as sessionsDelete } from "@/app/api/v1/admin/staff/[id]/sessions/route";
import { GET as staffListGet, POST as staffInvite } from "@/app/api/v1/admin/staff/route";
import { invitedStaffSchema, roleSchema, staffMemberSchema } from "@/modules/administration/contracts";
import { completePasswordSetup, passwordLinkValid, updateStaff } from "@/modules/administration/staff-management.service";
import { loadAdminPermissions } from "@/modules/administration/staff.service";
import { startAdminChallenge, validateAdminSession } from "@/modules/authentication/admin-auth.service";

import { call, createStaff } from "../../support/api";
import { setupTestDatabase, tokenFrom, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();
const PASSWORD = "a brand new staff passphrase";

async function asSuperAdmin() {
  const admin = await createStaff(t.prisma, "SUPER_ADMIN");
  session.customer = null;
  session.admin = admin;
  return admin;
}

async function invite(roleKey = "REVIEWER") {
  const email = uniqueEmail("newstaff");
  const response = await call(staffInvite, { method: "POST", json: { email, fullName: "Bola Ade", roleKey } });
  return { email, response };
}

async function openSession(adminUserId: string) {
  return t.prisma.adminSession.create({ data: { adminUserId, expiresAt: new Date(Date.now() + 3_600_000) } });
}

describe("staff invitations", () => {
  it("emails a one-time link; the new member chooses their own password and can then sign in", async () => {
    await asSuperAdmin();
    const { email, response } = await invite();
    expect(response.status).toBe(201);
    const invited = invitedStaffSchema.parse(response.body!.data);
    expect(invited).toMatchObject({ delivered: true, staff: { email, invitePending: true, isActive: true, role: { key: "REVIEWER" } } });

    // Nobody knows the account's password until the link is used.
    expect((await startAdminChallenge(email, PASSWORD, uniqueMeta())).ok).toBe(false);

    const mail = t.lastMailTo(email);
    expect(mail.subject).toMatch(/Set up your SME GEAR staff account/);
    expect(mail.text).toContain("/admin/set-password?token=");
    const token = tokenFrom(mail);
    expect(await passwordLinkValid(token)).toBe(true);
    const stored = await t.prisma.adminPasswordToken.findFirstOrThrow({ where: { adminUserId: invited.staff.id } });
    expect(stored.tokenHash).not.toContain(token);

    expect(await completePasswordSetup(token, PASSWORD, uniqueMeta())).toEqual({ ok: true });
    expect(await completePasswordSetup(token, "another passphrase here", uniqueMeta())).toEqual({ ok: false });
    expect(await passwordLinkValid(token)).toBe(false);
    expect((await startAdminChallenge(email, PASSWORD, uniqueMeta())).ok).toBe(true);
    expect(await t.prisma.auditLog.count({ where: { action: "staff.password_set", entityId: invited.staff.id } })).toBe(1);
  });

  it("a new link replaces the old one; expired links and duplicate emails are refused", async () => {
    await asSuperAdmin();
    const { email, response } = await invite();
    const id = response.body!.data.staff.id as string;
    const first = tokenFrom(t.lastMailTo(email));
    const again = await call(passwordLinkPost, { method: "POST", params: { id } });
    expect(again.body!.data).toEqual({ delivered: true });
    const second = tokenFrom(t.lastMailTo(email));
    expect(second).not.toBe(first);
    expect(await passwordLinkValid(first)).toBe(false);

    await t.prisma.adminPasswordToken.updateMany({ where: { adminUserId: id, consumedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await completePasswordSetup(second, PASSWORD, uniqueMeta())).toEqual({ ok: false });

    const duplicate = await call(staffInvite, { method: "POST", json: { email, fullName: "Someone Else", roleKey: "SUPPORT" } });
    expect(duplicate).toMatchObject({ status: 422, body: { errors: [{ path: "email" }] } });
  });

  it("keeps the account when the email cannot be sent, and says so", async () => {
    await asSuperAdmin();
    t.useMail(async () => {
      throw Object.assign(new Error("Mailbox unavailable"), { code: "EENVELOPE", responseCode: 550 });
    });
    try {
      const { response } = await invite();
      expect(response.status).toBe(201);
      expect(response.body!.data.delivered).toBe(false);
      expect(response.body!.message).toMatch(/could not be sent/);
    } finally {
      t.restoreMail();
    }
  });
});

describe("staff changes", () => {
  it("changes role, overrides and access; deactivating signs them out", async () => {
    await asSuperAdmin();
    const { response } = await invite("SUPPORT");
    const id = response.body!.data.staff.id as string;
    const sessionRow = await openSession(id);
    expect(await validateAdminSession(sessionRow.id)).not.toBeNull();

    const promoted = await call(staffPatch, {
      method: "PATCH",
      params: { id },
      json: { roleKey: "REVIEWER", overrides: [{ permission: "registrations.export", effect: "GRANT" }, { permission: "notes.write", effect: "DENY" }] },
    });
    expect(promoted.status).toBe(200);
    expect(staffMemberSchema.parse(promoted.body!.data)).toMatchObject({ role: { key: "REVIEWER" }, overrides: expect.arrayContaining([{ permission: "registrations.export", effect: "GRANT" }]) });
    const permissions = await loadAdminPermissions(id);
    expect(permissions.has("registrations.export")).toBe(true);
    expect(permissions.has("notes.write")).toBe(false);
    expect(permissions.has("documents.review")).toBe(true);

    const deactivated = await call(staffPatch, { method: "PATCH", params: { id }, json: { isActive: false } });
    expect(deactivated.body!.data).toMatchObject({ isActive: false, sessions: 0 });
    expect(await validateAdminSession(sessionRow.id)).toBeNull();
    const audit = await t.prisma.auditLog.findMany({ where: { action: "staff.updated", entityId: id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.metadata)).toEqual([
      expect.objectContaining({ role: { from: "SUPPORT", to: "REVIEWER" } }),
      { isActive: false },
    ]);

    expect((await call(staffPatch, { method: "PATCH", params: { id }, json: {} })).status).toBe(422);
  });

  it("revokes sessions on request", async () => {
    await asSuperAdmin();
    const other = await createStaff(t.prisma, "REVIEWER");
    const a = await openSession(other.adminId);
    await openSession(other.adminId);
    const revoked = await call(sessionsDelete, { method: "DELETE", params: { id: other.adminId } });
    expect(revoked.body!.data).toEqual({ revoked: 2 });
    expect(await validateAdminSession(a.id)).toBeNull();
    expect((await call(staffGet, { params: { id: other.adminId } })).body!.data.sessions).toBe(0);
  });

  it("nobody changes their own account or gives permissions they do not hold", async () => {
    const self = await asSuperAdmin();
    expect(await call(staffPatch, { method: "PATCH", params: { id: self.adminId }, json: { isActive: false } })).toMatchObject({
      status: 403,
      body: { code: "SELF_CHANGE_NOT_ALLOWED" },
    });
    expect((await call(passwordLinkPost, { method: "POST", params: { id: self.adminId } })).status).toBe(403);

    // A reviewer who was granted staff.manage still cannot hand out more than they hold.
    const reviewer = await createStaff(t.prisma, "REVIEWER");
    const manage = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "staff.manage" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: reviewer.adminId, permissionId: manage.id, effect: "GRANT" } });
    session.admin = { ...reviewer, permissions: await loadAdminPermissions(reviewer.adminId) };

    const superInvite = await call(staffInvite, { method: "POST", json: { email: uniqueEmail(), fullName: "Too Much", roleKey: "SUPER_ADMIN" } });
    expect(superInvite).toMatchObject({ status: 403, body: { code: "PERMISSION_ESCALATION" } });
    const target = await createStaff(t.prisma, "SUPPORT");
    const grant = await call(staffPatch, { method: "PATCH", params: { id: target.adminId }, json: { overrides: [{ permission: "api_keys.manage", effect: "GRANT" }] } });
    expect(grant).toMatchObject({ status: 403, body: { code: "PERMISSION_ESCALATION" } });
    const promote = await call(staffPatch, { method: "PATCH", params: { id: target.adminId }, json: { roleKey: "ADMIN" } });
    expect(promote).toMatchObject({ status: 403, body: { code: "PERMISSION_ESCALATION" } });
    // What they do hold, they may give.
    const allowed = await call(staffPatch, { method: "PATCH", params: { id: target.adminId }, json: { roleKey: "REVIEWER" } });
    expect(allowed.status).toBe(200);
  });

  it("lists staff and roles without secrets", async () => {
    await asSuperAdmin();
    const listed = await call(staffListGet, { path: "/api/v1/admin/staff?q=staff" });
    expect(listed.status).toBe(200);
    listed.body!.data.forEach((s: unknown) => staffMemberSchema.parse(s));
    expect(JSON.stringify(listed.body)).not.toMatch(/passwordHash|tokenHash|\$argon2/);
    const roles = await call(rolesGet);
    expect(roles.body!.data.map((r: unknown) => roleSchema.parse(r).key)).toEqual(["SUPER_ADMIN", "ADMIN", "REGISTRATION_OFFICER", "REVIEWER", "SUPPORT"]);
  });

  it("always leaves an active account that can manage staff", async () => {
    // Every other manager is inactive: only `last` can manage staff.
    const last = await createStaff(t.prisma, "SUPER_ADMIN");
    await t.prisma.adminUser.updateMany({ where: { id: { not: last.adminId } }, data: { isActive: false } });
    const actor = await createStaff(t.prisma, "ADMIN");
    const result = await updateStaff({ adminId: actor.adminId }, last.adminId, { isActive: false });
    expect(result).toEqual({ ok: false, reason: "last_manager" });
    expect((await t.prisma.adminUser.findUniqueOrThrow({ where: { id: last.adminId } })).isActive).toBe(true);
    const denied = await updateStaff({ adminId: actor.adminId }, last.adminId, { overrides: [{ permission: "staff.manage", effect: "DENY" }] });
    expect(denied).toEqual({ ok: false, reason: "last_manager" });
    expect(await t.prisma.adminPermissionOverride.count({ where: { adminUserId: last.adminId } })).toBe(0);
  });
});
