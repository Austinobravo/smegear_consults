import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as completeRoute } from "@/app/api/v1/admin/privacy-requests/[id]/complete/route";
import { POST as declineRoute } from "@/app/api/v1/admin/privacy-requests/[id]/decline/route";
import { GET as listRoute } from "@/app/api/v1/admin/privacy-requests/route";
import { GET as exportRoute } from "@/app/api/v1/me/data-export/route";
import { GET as latestRoute, POST as requestRoute } from "@/app/api/v1/me/deletion-request/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { appendMessage, ensureConversation } from "@/modules/conversations/conversations.service";
import { submitApplication } from "@/modules/registrations/applications.service";
import { deletionRequestSchema, privacyRequestSchema } from "@/modules/privacy/contracts";

import { call, createCustomer, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };

function as(actor: { customer?: SessionState["customer"]; admin?: SessionState["admin"] }) {
  session.customer = actor.customer ?? null;
  session.admin = actor.admin ?? null;
}

async function draftFor(customer: SessionState["customer"]) {
  as({ customer });
  const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
  expect(created.status).toBe(201);
  return created.body!.data as { id: string; version: number };
}

async function submittedFor(customer: NonNullable<SessionState["customer"]>) {
  const draft = await draftFor(customer);
  const { values, uploads } = registrationFixture("trademark");
  await stageFixtureUploads(t.prisma, { userId: customer.userId }, uploads);
  const result = await submitApplication({ type: "USER", id: customer.userId }, { applicationId: draft.id, version: draft.version, values });
  if (!result.ok) throw new Error(result.reason);
  return { id: draft.id, values };
}

async function requestDeletion(customer: SessionState["customer"]) {
  as({ customer });
  const response = await call(requestRoute, { method: "POST" });
  expect(response.status).toBe(201);
  return deletionRequestSchema.parse(response.body!.data);
}

describe("data export (right of access)", () => {
  it("downloads the customer's own account, consents and answers as a file, without staff notes, and audits it", async () => {
    const customer = await createCustomer(t.prisma);
    const app = await submittedFor(customer);
    const staff = await createStaff(t.prisma);
    await t.prisma.applicationNote.create({ data: { applicationId: app.id, authorId: staff.adminId, body: "Internal: looks fine" } });
    // Their conversation is theirs too, but internal notes in it are not.
    const conversation = await ensureConversation(t.prisma, app.id);
    await appendMessage(t.prisma, { conversationId: conversation.id, channel: "PORTAL", author: { type: "CUSTOMER", userId: customer.userId }, body: "When will it be done?" });
    await appendMessage(t.prisma, { conversationId: conversation.id, channel: "PORTAL", author: { type: "STAFF", adminId: staff.adminId }, visibility: "INTERNAL", body: "Note: chase the registry" });
    await appendMessage(t.prisma, { conversationId: conversation.id, channel: "PORTAL", author: { type: "STAFF", adminId: staff.adminId }, body: "Within a week." });
    as({ customer });

    const response = await call(exportRoute);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="smegear-my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const data = response.body as unknown as { account: { email: string }; consents: unknown[]; applications: { answers: Record<string, unknown>; history: unknown[] }[] };
    expect(data.account.email).toMatch(/@/);
    expect(data.consents.length).toBeGreaterThan(0);
    expect(data.applications).toHaveLength(1);
    expect(data.applications[0]!.answers.trademarkName).toBe(app.values.trademarkName);
    expect(JSON.stringify(data)).not.toContain("Internal: looks fine");
    expect((data.applications[0] as unknown as { messages: { from: string; text: string }[] }).messages.map((m) => [m.from, m.text])).toEqual([
      ["you", "When will it be done?"],
      ["SME GEAR", "Within a week."],
    ]);
    expect(JSON.stringify(data)).not.toContain("chase the registry");

    const audit = await t.prisma.auditLog.findFirst({ where: { action: "privacy.data_exported", actorId: customer.userId } });
    expect(audit).not.toBeNull();
  });

  it("is limited to 5 downloads an hour", async () => {
    const customer = await createCustomer(t.prisma);
    as({ customer });
    for (let i = 0; i < 5; i++) expect((await call(exportRoute)).status).toBe(200);
    const limited = await call(exportRoute);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("needs a customer session", async () => {
    as({ admin: await createStaff(t.prisma) });
    expect((await call(exportRoute)).status).toBe(401);
  });
});

describe("account deletion requests", () => {
  it("a customer opens one request at a time and is emailed a reference", async () => {
    const customer = await createCustomer(t.prisma);
    const request = await requestDeletion(customer);
    expect(request.reference).toMatch(/^DSR-[0-9A-F]{8}$/);

    const again = await call(requestRoute, { method: "POST" });
    expect(again.status).toBe(409);
    expect(again.body!.code).toBe("REQUEST_ALREADY_OPEN");

    const latest = await call(latestRoute);
    expect(latest.body!.data.reference).toBe(request.reference);

    const email = await t.prisma.emailOutbox.findFirstOrThrow({ where: { template: "privacy.deletion_requested", dedupeKey: `dsr:${request.id}:requested` } });
    expect(JSON.stringify(email.payload)).toContain(request.reference);
  });

  it("refuses to complete while an application is in progress, and staff can decline with a reason", async () => {
    const customer = await createCustomer(t.prisma);
    await submittedFor(customer);
    const request = await requestDeletion(customer);

    as({ admin: await createStaff(t.prisma, "ADMIN") });
    const listed = await call(listRoute, { path: "/api/v1/admin/privacy-requests?status=OPEN" });
    const row = privacyRequestSchema.parse(listed.body!.data.find((r: { id: string }) => r.id === request.id));
    expect(row.applications).toEqual({ active: 1, drafts: 0, closed: 0 });

    const blocked = await call(completeRoute, { method: "POST", params: { id: request.id }, json: {} });
    expect(blocked.status).toBe(409);
    expect(blocked.body!.code).toBe("ACTIVE_APPLICATIONS");

    const short = await call(declineRoute, { method: "POST", params: { id: request.id }, json: { reason: "No" } });
    expect(short.status).toBe(422);
    const declined = await call(declineRoute, { method: "POST", params: { id: request.id }, json: { reason: "Your trademark filing is still with the registry." } });
    expect(declined.status).toBe(204);
    expect((await t.prisma.dataSubjectRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("REJECTED");
    expect(await t.prisma.emailOutbox.count({ where: { template: "privacy.deletion_declined", dedupeKey: `dsr:${request.id}:declined` } })).toBe(1);

    const twice = await call(declineRoute, { method: "POST", params: { id: request.id }, json: { reason: "Your trademark filing is still with the registry." } });
    expect(twice.status).toBe(409);

    // The customer sees the reply and can ask again.
    as({ customer });
    const latest = await call(latestRoute);
    expect(latest.body!.data.notes).toContain("still with the registry");
    expect((await call(requestRoute, { method: "POST" })).status).toBe(201);
  });

  it("completing erases the account and drafts, keeps closed applications, ends sessions and emails the customer", async () => {
    const customer = await createCustomer(t.prisma);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    const closed = await submittedFor(customer);
    await t.prisma.registrationApplication.update({ where: { id: closed.id }, data: { status: "COMPLETED" } });
    const draft = await draftFor(customer);
    const staged = await t.prisma.upload.create({
      data: {
        cloudinaryPublicId: `test/${randomUUID()}`,
        resourceType: "RAW",
        format: "pdf",
        bytes: 1024,
        sha256: "a".repeat(64),
        detectedMime: "application/pdf",
        originalFilename: "draft.pdf",
        ownerUserId: customer.userId,
        applicationId: draft.id,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    await t.prisma.userSession.create({ data: { userId: customer.userId, expiresAt: new Date(Date.now() + 86_400_000) } });
    await t.prisma.notification.create({ data: { userId: customer.userId, type: "x", title: "t", body: "b" } });
    const request = await requestDeletion(customer);

    const staff = await createStaff(t.prisma, "SUPER_ADMIN");
    as({ admin: staff });
    const done = await call(completeRoute, { method: "POST", params: { id: request.id }, json: { notes: "Verified by phone" } });
    expect(done.status).toBe(200);
    expect(done.body!.data).toEqual({ erasedDrafts: 1, keptApplications: 1 });

    const erased = await t.prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    expect(erased.email).toBe(`erased-${customer.userId}@erased.invalid`);
    expect(erased.fullName).toBe("Erased customer");
    expect(erased.phone).toBeNull();
    expect(erased.deletedAt).not.toBeNull();
    expect(erased.passwordHash).not.toBe(user.passwordHash);
    expect(await t.prisma.userSession.count({ where: { userId: customer.userId } })).toBe(0);
    expect(await t.prisma.notification.count({ where: { userId: customer.userId } })).toBe(0);

    const draftRow = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: draft.id } });
    expect(draftRow.deletedAt).not.toBeNull();
    expect(draftRow.draftData).toBeNull();
    const kept = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: closed.id } });
    expect(kept.deletedAt).toBeNull();
    expect(await t.prisma.upload.findUniqueOrThrow({ where: { id: staged.id } })).toMatchObject({ status: "DELETED", deletedAt: null });

    const row = await t.prisma.dataSubjectRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(row).toMatchObject({ status: "COMPLETED", handledById: staff.adminId, email: "erased@erased.invalid" });
    const email = await t.prisma.emailOutbox.findFirstOrThrow({ where: { template: "privacy.deletion_completed", dedupeKey: `dsr:${request.id}:completed` } });
    expect(email.toEmail).toBe(user.email);
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: "privacy.deletion_completed", entityId: request.id } });
    expect(audit.metadata).toEqual({ erasedDrafts: 1, keptApplications: 1 });
  });
});
