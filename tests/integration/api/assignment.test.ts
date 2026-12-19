import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as markReadRoute } from "@/app/api/v1/admin/notifications/read/route";
import { PUT as assigneeRoute } from "@/app/api/v1/admin/registrations/[id]/assignee/route";
import { GET as staffListRoute } from "@/app/api/v1/admin/registrations/route";
import { PATCH as staffUpdateRoute } from "@/app/api/v1/admin/staff/[id]/route";
import { assignmentHistory, listAssignableStaff } from "@/modules/assignments/assignment.service";
import { ensureConversation } from "@/modules/conversations/conversations.service";
import { processEvents, publishEvent } from "@/modules/events/events.service";
import { processDueEvents } from "@/modules/events/handlers";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";
import { staffApplicationSummary } from "@/modules/registrations/contracts";

import { call, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();

function as(admin: SessionState["admin"]) {
  session.customer = null;
  session.admin = admin;
}

/** A business-name application a customer has submitted. */
async function submitted() {
  const user = await t.prisma.user.create({
    data: { email: uniqueEmail("assign"), passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: new Date() },
  });
  const actor: RegistrationActor = { type: "USER", id: user.id };
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { userId: user.id }, uploads);
  const draft = await createDraft(actor, { serviceSlug: "cac-business-name" });
  if (!draft.ok) throw new Error(draft.reason);
  const done = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!done.ok) throw new Error(done.reason);
  return { id: draft.applicationId, reference: draft.reference, version: done.version, actor, values };
}

const assign = (id: string, adminId: string | null, note?: string) =>
  call(assigneeRoute, { method: "PUT", params: { id }, json: { adminId, ...(note ? { note } : {}) } });

const noticesFor = (adminId: string) => t.prisma.notification.findMany({ where: { adminId }, orderBy: { createdAt: "asc" } });

describe("application assignment", () => {
  it("assigns, records history, keeps the conversation in step, and tells the new assignee", async () => {
    const app = await submitted();
    const manager = await createStaff(t.prisma, "ADMIN");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const conversation = await ensureConversation(t.prisma, app.id);
    as(manager);

    const response = await assign(app.id, officer.adminId, "Knows CAC well");
    expect(response.status).toBe(200);
    expect(response.body!.data).toEqual({ assignee: { id: officer.adminId, fullName: "Staff Tester" }, changed: true });

    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect(row.assignedAdminId).toBe(officer.adminId);
    expect(row.assignedAt).toBeInstanceOf(Date);
    expect((await t.prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } })).assignedAdminId).toBe(officer.adminId);
    expect(await assignmentHistory(app.id)).toMatchObject([{ reason: "assigned", note: "Knows CAC well", to: "Staff Tester", from: null, by: "Staff Tester" }]);
    expect(await t.prisma.auditLog.findFirst({ where: { action: "registration.assigned", entityId: app.id } })).toMatchObject({
      actorId: manager.adminId,
      metadata: { reference: app.reference, from: null, to: officer.adminId, reason: "assigned" },
    });

    // The same request again changes nothing and publishes nothing.
    expect((await assign(app.id, officer.adminId)).body!.data.changed).toBe(false);
    expect(await t.prisma.domainEvent.count({ where: { applicationId: app.id, type: "application.assigned" } })).toBe(1);

    await processDueEvents();
    expect(await noticesFor(officer.adminId)).toMatchObject([
      { type: "staff.assigned", title: "Application assigned to you", body: `CAC Business Name Registration, ${app.reference}`, applicationId: app.id, readAt: null },
    ]);
    // The person who assigned it is not notified about their own action.
    expect(await noticesFor(manager.adminId)).toEqual([]);

    // Handling the same event again (a worker crash, a retry) never notifies twice.
    await t.prisma.domainEvent.updateMany({ where: { applicationId: app.id }, data: { status: "PENDING" } });
    await processDueEvents();
    expect(await noticesFor(officer.adminId)).toHaveLength(1);
  });

  it("reassigns and unassigns, telling the previous assignee, and filters the staff list", async () => {
    const app = await submitted();
    const manager = await createStaff(t.prisma, "ADMIN");
    const first = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const second = await createStaff(t.prisma, "REVIEWER");
    as(manager);
    await assign(app.id, first.adminId);
    await processDueEvents();
    await assign(app.id, second.adminId);
    await processDueEvents();
    expect((await noticesFor(first.adminId)).map((n) => n.type)).toEqual(["staff.assigned", "staff.unassigned"]);
    expect((await noticesFor(first.adminId))[1]).toMatchObject({ title: "Application reassigned", body: `CAC Business Name Registration, ${app.reference} is no longer assigned to you.` });

    // Someone else's application must not appear in "mine".
    const other = await submitted();
    await assign(other.id, first.adminId);

    as(second);
    const mine = await call(staffListRoute, { path: "/api/v1/admin/registrations?assignee=me&pageSize=100" });
    expect(mine.status).toBe(200);
    const mineIds = mine.body!.data.map((a: { id: string }) => a.id);
    expect(mineIds).toContain(app.id);
    expect(mineIds).not.toContain(other.id);
    expect(mine.body!.data.every((a: { assignee: { id: string } | null }) => a.assignee?.id === second.adminId)).toBe(true);
    const item = mine.body!.data.find((a: { id: string }) => a.id === app.id);
    expect(staffApplicationSummary.safeParse(item).success).toBe(true);
    expect(item).toMatchObject({ assignee: { id: second.adminId }, waitingOn: "STAFF" });

    as(manager);
    const queue = await assign(app.id, null);
    expect(queue.body!.data).toEqual({ assignee: null, changed: true });
    const unassigned = await call(staffListRoute, { path: "/api/v1/admin/registrations?assignee=unassigned&pageSize=100" });
    expect(unassigned.body!.data.map((a: { id: string }) => a.id)).toContain(app.id);
    expect(unassigned.body!.data.every((a: { assignee: unknown }) => a.assignee === null)).toBe(true);
    const waiting = await call(staffListRoute, { path: "/api/v1/admin/registrations?waitingOn=CUSTOMER&pageSize=100" });
    expect(waiting.body!.data.map((a: { id: string }) => a.id)).not.toContain(app.id);
    expect((await call(staffListRoute, { path: "/api/v1/admin/registrations?assignee=someone" })).status).toBe(422);
    expect((await assignmentHistory(app.id)).map((h) => h.reason)).toEqual(["unassigned", "reassigned", "assigned"]);
  });

  it("refuses what it must: wrong permission, unusable staff, closed or missing applications, bad bodies", async () => {
    const app = await submitted();
    const reviewer = await createStaff(t.prisma, "REVIEWER");
    const manager = await createStaff(t.prisma, "ADMIN");

    as(reviewer);
    expect((await assign(app.id, reviewer.adminId)).status).toBe(403);

    as(manager);
    expect((await call(assigneeRoute, { method: "PUT", params: { id: app.id } })).status).toBe(400);
    expect((await call(assigneeRoute, { method: "PUT", params: { id: app.id }, json: { adminId: "not-a-uuid" } })).status).toBe(422);
    expect((await call(assigneeRoute, { method: "PUT", params: { id: app.id }, json: { adminId: null, extra: 1 } })).status).toBe(422);
    expect((await assign("00000000-0000-7000-8000-000000000999", manager.adminId)).status).toBe(404);

    // Inactive staff, and staff whose access to applications was taken away, cannot be given work.
    const inactive = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    await t.prisma.adminUser.update({ where: { id: inactive.adminId }, data: { isActive: false } });
    const denied = await createStaff(t.prisma, "SUPPORT");
    const read = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "registrations.read" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: denied.adminId, permissionId: read.id, effect: "DENY" } });
    for (const adminId of [inactive.adminId, denied.adminId]) {
      const refused = await assign(app.id, adminId);
      expect(refused.status).toBe(422);
      expect(refused.body!.errors).toEqual([{ path: "adminId", message: "Choose an active staff member who can open applications." }]);
    }
    const assignable = (await listAssignableStaff()).map((s) => s.id);
    expect(assignable).not.toContain(inactive.adminId);
    expect(assignable).not.toContain(denied.adminId);
    expect(assignable).toContain(reviewer.adminId);

    // A closed application keeps its last assignee.
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const review = await transitionApplication({ adminId: officer.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    const rejected = await transitionApplication({ adminId: officer.adminId }, { applicationId: app.id, version: review.version, to: "REJECTED", reason: "Not eligible." });
    expect(rejected.ok).toBe(true);
    const closed = await assign(app.id, officer.adminId);
    expect(closed.status).toBe(409);
    expect(closed.body!.code).toBe("INVALID_STATUS");
  });

  it("returns a deactivated staff member's open applications to the queue, keeping closed ones as a record", async () => {
    const open = await submitted();
    const closedApp = await submitted();
    const superAdmin = await createStaff(t.prisma, "SUPER_ADMIN");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as(superAdmin);
    await assign(open.id, officer.adminId);
    await assign(closedApp.id, officer.adminId);
    await t.prisma.registrationApplication.update({ where: { id: closedApp.id }, data: { status: "COMPLETED" } });
    await ensureConversation(t.prisma, open.id);

    const deactivated = await call(staffUpdateRoute, { method: "PATCH", params: { id: officer.adminId }, json: { isActive: false } });
    expect(deactivated.status).toBe(200);

    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: open.id } })).assignedAdminId).toBeNull();
    expect((await t.prisma.conversation.findUniqueOrThrow({ where: { applicationId: open.id } })).assignedAdminId).toBeNull();
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: closedApp.id } })).assignedAdminId).toBe(officer.adminId);
    expect((await assignmentHistory(open.id))[0]).toMatchObject({ reason: "staff_deactivated", from: "Staff Tester", to: null });
    expect(await t.prisma.auditLog.findFirst({ where: { action: "staff.updated", entityId: officer.adminId }, orderBy: { createdAt: "desc" } })).toMatchObject({
      metadata: { isActive: false, releasedApplications: 1 },
    });

    // Removing access to applications (here by a role change) releases work the same way.
    const support = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    await assign(open.id, support.adminId);
    const read = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "registrations.read" } });
    const narrowed = await call(staffUpdateRoute, {
      method: "PATCH",
      params: { id: support.adminId },
      json: { overrides: [{ permission: read.key, effect: "DENY" }] },
    });
    expect(narrowed.status).toBe(200);
    expect((await assignmentHistory(open.id))[0]).toMatchObject({ reason: "access_removed", to: null });

    // Assignments that were already undone by the time they are handled are not announced, and
    // nobody is told about work they can no longer open.
    await processDueEvents();
    expect(await noticesFor(officer.adminId)).toEqual([]);
    expect(await noticesFor(support.adminId)).toEqual([]);
  });
});

describe("domain events and whose move it is", () => {
  it("publishes one event per status change, tracks waiting-on, and tells the assignee about the applicant's moves", async () => {
    const app = await submitted();
    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect(row.waitingOn).toBe("STAFF");
    const since = row.waitingOnSince!;
    expect(await t.prisma.domainEvent.findMany({ where: { applicationId: app.id }, select: { type: true, actorType: true, payload: true } })).toEqual([
      { type: "application.submitted", actorType: "USER", payload: { reference: app.reference, channel: "customer" } },
    ]);

    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const manager = await createStaff(t.prisma, "ADMIN");
    as(manager);
    await assign(app.id, officer.adminId);

    const review = await transitionApplication({ adminId: officer.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW", requestId: "req-trace-1" });
    if (!review.ok) throw new Error(review.reason);
    // Still the team's move: the clock does not restart.
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } })).waitingOnSince).toEqual(since);

    const action = await transitionApplication(
      { adminId: manager.adminId },
      { applicationId: app.id, version: review.version, to: "ACTION_REQUIRED", reason: "Please upload a clearer passport photo." },
    );
    if (!action.ok) throw new Error(action.reason);
    const waiting = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect(waiting.waitingOn).toBe("CUSTOMER");
    expect(waiting.waitingOnSince!.getTime()).toBeGreaterThanOrEqual(since.getTime());

    const resubmitted = await submitApplication(app.actor, { applicationId: app.id, version: action.version, values: app.values });
    expect(resubmitted.ok).toBe(true);
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } })).waitingOn).toBe("STAFF");

    const events = await t.prisma.domainEvent.findMany({ where: { applicationId: app.id }, orderBy: { createdAt: "asc" }, select: { type: true, payload: true, correlationId: true } });
    expect(events.map((e) => e.type)).toEqual([
      "application.submitted",
      "application.assigned",
      "application.status_changed",
      "application.status_changed",
      "application.resubmitted",
    ]);
    expect(events[2]).toMatchObject({ payload: { from: "SUBMITTED", to: "UNDER_REVIEW" }, correlationId: "req-trace-1" });

    expect(await processDueEvents()).toMatchObject({ dead: 0, retrying: 0 });
    // The officer moved it to review themselves (no notice); a colleague asked for action, and the applicant resubmitted.
    expect((await noticesFor(officer.adminId)).map((n) => [n.type, n.title])).toEqual([
      ["staff.assigned", "Application assigned to you"],
      ["staff.status_changed", "Status changed to Action required"],
      ["staff.resubmitted", "Corrections received"],
    ]);
    expect(await t.prisma.domainEvent.count({ where: { applicationId: app.id, status: { not: "DONE" } } })).toBe(0);
  });

  it("retries a failing handler with backoff, gives up after the last attempt, and ignores a repeated key", async () => {
    await processDueEvents({ limit: 500 });
    await publishEvent(t.prisma, {
      type: "application.status_changed",
      key: "test:failing",
      actor: { type: "SYSTEM", id: null },
      payload: { reference: "SMG-TST", from: "SUBMITTED", to: "UNDER_REVIEW" },
    });
    await publishEvent(t.prisma, {
      type: "application.status_changed",
      key: "test:failing",
      actor: { type: "SYSTEM", id: null },
      payload: { reference: "SMG-TST", from: "SUBMITTED", to: "UNDER_REVIEW" },
    });
    expect(await t.prisma.domainEvent.count({ where: { eventKey: "test:failing" } })).toBe(1);

    class Boom extends Error {
      override name = "Boom";
    }
    const failing = { "application.status_changed": [async () => Promise.reject(new Boom("contains data"))] };
    const start = new Date(Date.now() + 365 * 86_400_000);
    // Other tests' events are already done; run far in the future so only this one is due, six times.
    let now = start;
    for (let i = 0; i < 6; i++) {
      await processEvents(failing, { now, limit: 500 });
      now = new Date(now.getTime() + 24 * 3_600_000);
    }
    const event = await t.prisma.domainEvent.findUniqueOrThrow({ where: { eventKey: "test:failing" } });
    expect(event).toMatchObject({ status: "DEAD", attempts: 6, lastError: "Boom" });
  });
});

describe("staff notices", () => {
  it("marks only the signed-in staff member's own notices read", async () => {
    const mine = await createStaff(t.prisma, "SUPPORT");
    const theirs = await createStaff(t.prisma, "SUPPORT");
    const [a, b] = await Promise.all(
      ["One", "Two"].map((title) => t.prisma.notification.create({ data: { adminId: mine.adminId, type: "staff.test", title, body: "x" } })),
    );
    const other = await t.prisma.notification.create({ data: { adminId: theirs.adminId, type: "staff.test", title: "Theirs", body: "x" } });

    as(mine);
    const one = await call(markReadRoute, { method: "POST", json: { ids: [a!.id, other.id] } });
    expect(one.body!.data).toEqual({ marked: 1 });
    expect((await t.prisma.notification.findUniqueOrThrow({ where: { id: other.id } })).readAt).toBeNull();
    const all = await call(markReadRoute, { method: "POST", json: {} });
    expect(all.body!.data).toEqual({ marked: 1 });
    expect((await t.prisma.notification.findUniqueOrThrow({ where: { id: b!.id } })).readAt).not.toBeNull();
    expect((await call(markReadRoute, { method: "POST", json: { ids: [] } })).status).toBe(422);

    as(null);
    expect((await call(markReadRoute, { method: "POST", json: {} })).status).toBe(401);
  });
});
