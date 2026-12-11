import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as retryPost } from "@/app/api/v1/admin/emails/[id]/retry/route";
import { GET as emailsGet } from "@/app/api/v1/admin/emails/route";
import { GET as statusGet } from "@/app/api/v1/admin/emails/status/route";
import { deliverNow } from "@/lib/mailer";
import { createAdminAccount } from "@/modules/administration/staff.service";
import { resendAdminCode, startAdminChallenge } from "@/modules/authentication/admin-auth.service";
import { registerSchema } from "@/modules/authentication/auth.schema";
import { registerCustomer, resendVerificationEmail } from "@/modules/authentication/customer-auth.service";
import { mailStatusSchema, outboxEntrySchema } from "@/modules/notifications/contracts";

import { call, createStaff } from "../../support/api";
import { codeFrom, setupTestDatabase, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();
afterEach(() => t.restoreMail());
const PASSWORD = "staff password phrase";

/** A transport that fails `failures` times with `error`, then delivers to the test mailbox. */
function flaky(failures: number, error: object) {
  let calls = 0;
  t.useMail(async (message) => {
    calls++;
    if (calls <= failures) throw Object.assign(new Error("SMTP said no to someone@example.com"), error);
    t.outbox.push(message);
    return { messageId: "ok" };
  });
  return () => calls;
}

describe("direct delivery (codes and links)", () => {
  it("retries a temporary failure quickly and succeeds", async () => {
    const calls = flaky(2, { code: "ETIMEDOUT" });
    const to = uniqueEmail("retry");
    expect(await deliverNow({ to, subject: "s", text: "t", html: "<p>t</p>" }, { label: "test" })).toMatchObject({ ok: true });
    expect(calls()).toBe(3);
    expect(t.outbox.filter((m) => m.to === to)).toHaveLength(1);
  });

  it("stops at once on a permanent rejection and logs only the code", async () => {
    const calls = flaky(5, { code: "EENVELOPE", responseCode: 550 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await deliverNow({ to: "someone@example.com", subject: "s", text: "t", html: "t" }, { label: "test" });
    expect(result).toEqual({ ok: false, error: { code: "EENVELOPE 550", permanent: true } });
    expect(calls()).toBe(1);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("someone@example.com");
    warn.mockRestore();
  });

  it("tells staff when the sign-in code could not be sent, and cancels that challenge", async () => {
    const email = uniqueEmail("otp");
    await createAdminAccount({ email, fullName: "Bola Staff", roleKey: "REVIEWER", password: PASSWORD });
    flaky(10, { code: "ECONNECTION" });
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    expect(await startAdminChallenge(email, PASSWORD, uniqueMeta())).toEqual({ ok: false, reason: "delivery_failed" });
    const challenge = await t.prisma.adminLoginChallenge.findFirstOrThrow({ where: { adminUser: { email } }, orderBy: { createdAt: "desc" } });
    expect(challenge.consumedAt).not.toBeNull();
    expect(await t.prisma.auditLog.count({ where: { action: "admin.login.code_failed", entityId: challenge.id } })).toBe(1);

    // Once mail works again, signing in works.
    t.restoreMail();
    const ok = await startAdminChallenge(email, PASSWORD, uniqueMeta());
    expect(ok.ok).toBe(true);
    expect(codeFrom(t.lastMailTo(email))).toMatch(/^\d{6}$/);

    // A failed resend is reported too.
    if (!ok.ok) return;
    await t.prisma.adminLoginChallenge.update({ where: { id: ok.challengeId }, data: { lastSentAt: new Date(Date.now() - 120_000) } });
    flaky(10, { code: "ECONNECTION" });
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    expect(await resendAdminCode(ok.challengeId, uniqueMeta())).toEqual({ ok: false, reason: "delivery_failed" });
  });

  it("keeps a new account when the confirmation email fails, and lets the customer ask again", async () => {
    flaky(10, { code: "ECONNECTION" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const email = uniqueEmail("signup");
    const registered = await registerCustomer(registerSchema.parse({ fullName: "Ada Obi", email, password: "Correct-Horse-Battery-9", confirmPassword: "Correct-Horse-Battery-9", acceptTerms: true }), uniqueMeta());
    expect(registered.ok).toBe(true);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(await resendVerificationEmail(user.id)).toEqual({ ok: false, reason: "delivery_failed" });
    warn.mockRestore();
    t.restoreMail();
    expect(await resendVerificationEmail(user.id)).toEqual({ ok: true });
  });
});

describe("staff email endpoints", () => {
  it("lists queued emails with masked recipients, reports SMTP status and retries abandoned ones", async () => {
    const dead = await t.prisma.emailOutbox.create({
      data: {
        template: "application.approved",
        toEmail: "amina.bello@example.com",
        payload: { name: "Amina", reference: "SMG-TMK-2612-ABCDEF", serviceName: "Trademark", audience: "guest" },
        dedupeKey: crypto.randomUUID(),
        status: "DEAD",
        attempts: 7,
        lastError: "ECONNECTION",
      },
    });
    session.customer = null;
    session.admin = await createStaff(t.prisma, "ADMIN");

    const list = await call(emailsGet, { path: "/api/v1/admin/emails?status=DEAD" });
    expect(list.status).toBe(200);
    const entry = list.body!.data.map((e: unknown) => outboxEntrySchema.parse(e)).find((e: { id: string }) => e.id === dead.id);
    expect(entry).toMatchObject({ to: "a••••••••••@example.com", status: "DEAD", lastError: "ECONNECTION", nextAttemptAt: null });
    expect(JSON.stringify(list.body)).not.toContain("amina.bello");

    const status = mailStatusSchema.parse((await call(statusGet)).body!.data);
    expect(status.transport).toEqual({ ok: true, mode: "smtp", error: null });
    expect(status.counts.DEAD).toBeGreaterThanOrEqual(1);

    const retried = await call(retryPost, { method: "POST", params: { id: dead.id } });
    expect(retried).toMatchObject({ status: 200, body: { data: { id: dead.id, status: "PENDING" } } });
    expect(await t.prisma.emailOutbox.findUniqueOrThrow({ where: { id: dead.id } })).toMatchObject({ status: "PENDING", attempts: 0, lastError: null });
    expect(await call(retryPost, { method: "POST", params: { id: dead.id } })).toMatchObject({ status: 409, body: { code: "NOT_RETRYABLE" } });
    expect((await call(retryPost, { method: "POST", params: { id: crypto.randomUUID() } })).status).toBe(404);
    expect(await t.prisma.auditLog.count({ where: { action: "email.retried", entityId: dead.id } })).toBe(1);
  });

  it("is limited to staff with notifications.manage", async () => {
    session.admin = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    expect((await call(emailsGet)).status).toBe(403);
    expect((await call(statusGet)).status).toBe(403);
    session.admin = null;
    expect((await call(emailsGet)).status).toBe(401);
  });
});
