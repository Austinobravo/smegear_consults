import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as staffCreate } from "@/app/api/v1/admin/registrations/route";
import { GET as registrationGet } from "@/app/api/v1/registrations/[id]/route";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { authenticateCustomer, registerCustomer, verifyEmail } from "@/modules/authentication/customer-auth.service";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { linkStaffFiledApplications } from "@/modules/registrations/account-link.service";
import { getApplication } from "@/modules/registrations/queries";
import { trackApplication } from "@/modules/registrations/tracking.service";

import { call, createApiKey, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, tokenFrom, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };
const PASSWORD = "a long and memorable phrase";

function as(actor: { customer?: SessionState["customer"]; admin?: SessionState["admin"] }) {
  session.customer = actor.customer ?? null;
  session.admin = actor.admin ?? null;
}

/** A submitted application staff filed for someone without an account. */
async function staffFiledForGuest(email: string, phone?: string) {
  const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
  as({ admin: officer });
  const { values, uploads } = registrationFixture("trademark");
  await stageFixtureUploads(t.prisma, { adminId: officer.adminId }, uploads);
  const applicant = { fullName: "Ngozi Eze", email, ...(phone ? { phone } : {}) };
  const created = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", applicant, consent, submit: true, data: values } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  as({});
  const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: created.body!.data.id as string } });
  return { id: row.id, reference: row.reference, officer };
}

async function signUp(email: string) {
  const meta = uniqueMeta();
  await registerCustomer({ fullName: "Ngozi Eze", email, password: PASSWORD, acceptTerms: true }, meta);
  const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
  return { user, meta, customer: { kind: "customer" as const, userId: user.id, sessionId: `s-${user.id}` } };
}

describe("applications staff filed for someone without an account", () => {
  it("join the account once its owner confirms the same email, not before", async () => {
    const email = uniqueEmail("guest");
    const filed = await staffFiledForGuest(email, "+2348031234567");
    const { user, meta, customer } = await signUp(email);

    // Signing up and signing in with the address is not proof of owning it.
    const signedIn = await authenticateCustomer(email, PASSWORD, meta);
    expect(signedIn.ok).toBe(true);
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: filed.id } })).applicantUserId).toBeNull();
    as({ customer });
    expect((await call(registrationGet, { params: { id: filed.id } })).status).toBe(404);

    // Following the emailed link proves it, and the application moves in.
    expect(await verifyEmail(tokenFrom(t.lastMailTo(email)), meta)).toEqual({ ok: true });
    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: filed.id } });
    expect(row).toMatchObject({ applicantUserId: user.id, createdByAdminId: filed.officer.adminId });
    const seen = await call(registrationGet, { params: { id: filed.id } });
    expect(seen.status).toBe(200);
    expect(seen.body!.data.reference).toBe(filed.reference);

    expect(await t.prisma.auditLog.count({ where: { action: "registration.linked_to_account", entityId: filed.id } })).toBe(1);
    expect(await t.prisma.consentRecord.count({ where: { applicationId: filed.id, userId: user.id } })).toBe(1);

    // Staff now see the account, and keep the phone number they took down.
    const detail = await getApplication({ kind: "staff" }, filed.id);
    expect(detail?.applicant).toMatchObject({ kind: "customer", email, phone: "+2348031234567" });
  });

  it("filed after the account was confirmed, they appear at the next sign-in", async () => {
    const email = uniqueEmail("guest");
    const { user, meta } = await signUp(email);
    await verifyEmail(tokenFrom(t.lastMailTo(email)), meta);
    const filed = await staffFiledForGuest(email);

    expect((await authenticateCustomer(email, PASSWORD, meta)).ok).toBe(true);
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: filed.id } })).applicantUserId).toBe(user.id);
    // Running again changes nothing and records nothing twice.
    expect(await linkStaffFiledApplications(user.id)).toBe(0);
    expect(await t.prisma.auditLog.count({ where: { action: "registration.linked_to_account", entityId: filed.id } })).toBe(1);
  });

  it("never moves partner applications or someone else's", async () => {
    const email = uniqueEmail("guest");
    const partnerRow = await staffFiledForGuest(email);
    const { clientId } = await createApiKey(t.prisma, ["REGISTRATIONS_READ"]);
    await t.prisma.registrationApplication.update({ where: { id: partnerRow.id }, data: { apiClientId: clientId } });
    const other = await staffFiledForGuest(uniqueEmail("other"));

    const { user, meta } = await signUp(email);
    await verifyEmail(tokenFrom(t.lastMailTo(email)), meta);
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: partnerRow.id } })).applicantUserId).toBeNull();
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: other.id } })).applicantUserId).toBeNull();
    expect(await t.prisma.registrationApplication.count({ where: { applicantUserId: user.id } })).toBe(0);
  });
});

describe("public tracking", () => {
  it("shows the status to someone with the reference and the applicant's email, and nothing personal", async () => {
    const email = uniqueEmail("guest");
    const filed = await staffFiledForGuest(email);

    // Typed loosely: lower case, spaces, a capitalised email.
    const found = await trackApplication(` ${filed.reference.toLowerCase()} `, email.toUpperCase(), uniqueMeta());
    expect(found).toMatchObject({
      ok: true,
      application: { reference: filed.reference, serviceName: expect.any(String), status: "SUBMITTED", hasAccount: false },
    });
    if (!found.ok) throw new Error("not found");
    expect(found.application.timeline.map((entry) => entry.status)).toEqual(["SUBMITTED"]);
    const serialised = JSON.stringify(found);
    expect(serialised).not.toContain("Ngozi");
    expect(serialised).not.toContain(email);
    expect(await t.prisma.auditLog.count({ where: { action: "registration.tracked_publicly", entityId: filed.id } })).toBe(1);
  });

  it("gives the same answer for a wrong email, an unknown reference and a draft", async () => {
    const filed = await staffFiledForGuest(uniqueEmail("guest"));
    expect(await trackApplication(filed.reference, uniqueEmail("stranger"), uniqueMeta())).toEqual({ ok: false, reason: "not_found" });
    expect(await trackApplication("SMG-TMK-2612-ABCDEF", uniqueEmail("x"), uniqueMeta())).toEqual({ ok: false, reason: "not_found" });
    expect(await trackApplication("not a reference", uniqueEmail("x"), uniqueMeta())).toEqual({ ok: false, reason: "not_found" });

    const draftEmail = uniqueEmail("draft");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    const draft = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", applicant: { fullName: "Draft Person", email: draftEmail }, consent } });
    expect(draft.status).toBe(201);
    as({});
    const draftRow = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: draft.body!.data.id as string } });
    expect(draftRow.status).toBe("DRAFT");
    expect(await trackApplication(draftRow.reference, draftEmail, uniqueMeta())).toEqual({ ok: false, reason: "not_found" });
  });

  it("tracks a customer's application by their account email, and limits guessing", async () => {
    const email = uniqueEmail("guest");
    const filed = await staffFiledForGuest(email);
    const { meta } = await signUp(email);
    await verifyEmail(tokenFrom(t.lastMailTo(email)), meta);
    expect(await trackApplication(filed.reference, email, uniqueMeta())).toMatchObject({ ok: true, application: { hasAccount: true } });

    // Guessing emails for one reference is cut off, even from many addresses.
    for (let i = 1; i < RATE_LIMITS.trackReference.limit; i++) await trackApplication(filed.reference, uniqueEmail("guess"), uniqueMeta());
    expect(await trackApplication(filed.reference, email, uniqueMeta())).toEqual({ ok: false, reason: "rate_limited" });
  });
});
