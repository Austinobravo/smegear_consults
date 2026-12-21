import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as calendarGet, PUT as calendarPut } from "@/app/api/v1/admin/business-calendar/route";
import { DELETE as holidayDelete } from "@/app/api/v1/admin/business-calendar/holidays/[id]/route";
import { POST as holidayPost } from "@/app/api/v1/admin/business-calendar/holidays/route";
import { POST as escalationAck } from "@/app/api/v1/admin/escalations/[id]/acknowledge/route";
import { GET as escalationsGet } from "@/app/api/v1/admin/escalations/route";
import { GET as settingsGet, PUT as settingsPut } from "@/app/api/v1/admin/follow-up-settings/route";
import { POST as followUpAck } from "@/app/api/v1/admin/follow-ups/[id]/acknowledge/route";
import { POST as followUpComplete } from "@/app/api/v1/admin/follow-ups/[id]/complete/route";
import { POST as followUpReassign } from "@/app/api/v1/admin/follow-ups/[id]/reassign/route";
import { GET as followUpGet, PATCH as followUpPatch } from "@/app/api/v1/admin/follow-ups/[id]/route";
import { GET as followUpsGet, POST as followUpsPost } from "@/app/api/v1/admin/follow-ups/route";
import { DELETE as authorityDelete, PUT as authorityPut } from "@/app/api/v1/admin/registrations/[id]/authority/route";
import { GET as clocksGet } from "@/app/api/v1/admin/registrations/[id]/clocks/route";
import type { FollowUpKind } from "@/generated/prisma/client";
import { setDocumentStorage } from "@/lib/storage";
import { assignApplication } from "@/modules/assignments/assignment.service";
import { processDueEvents } from "@/modules/events/handlers";
import { addTime } from "@/modules/follow-ups/calendar";
import { clocksView, escalationView, followUpView, holidayView, policyView } from "@/modules/follow-ups/contracts";
import { reassessApplication, runFollowUps } from "@/modules/follow-ups/engine";
import { KIND } from "@/modules/follow-ups/kinds";
import { loadCalendar } from "@/modules/follow-ups/settings.service";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";

import { call, createApiKey, createStaff, stageFixtureUploads } from "../../support/api";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const DAY = 86_400_000;

type Staff = NonNullable<SessionState["admin"]>;
const asStaff = (admin: Staff) => {
  session.customer = null;
  session.admin = admin;
};

let superAdmin: Staff;
let admin: Staff;
let reviewer: Staff;

beforeAll(async () => {
  setDocumentStorage(createMemoryStorage().storage);
  superAdmin = await createStaff(t.prisma, "SUPER_ADMIN");
  admin = await createStaff(t.prisma, "ADMIN");
  reviewer = await createStaff(t.prisma, "REVIEWER");
});
afterAll(async () => {
  await t.prisma.slaPolicy.deleteMany();
});

// â”€â”€â”€ Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/** A moment `days` (or a little less) from now at an hour of the day in Lagos (UTC+1). */
function lagos(days: number, hour: number): Date {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(hour - 1, 0, 0, 0);
  return date;
}

async function draft() {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("fu"), passwordHash: "x", fullName: "Chidi Okafor", emailVerifiedAt: new Date() } });
  const actor: RegistrationActor = { type: "USER", id: user.id };
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { userId: user.id }, uploads);
  const created = await createDraft(actor, { serviceSlug: "cac-business-name" });
  if (!created.ok) throw new Error(created.reason);
  return { id: created.applicationId, version: created.version, user, actor, values };
}

async function submitted() {
  const app = await draft();
  const done = await submitApplication(app.actor, { applicationId: app.id, version: app.version, values: app.values });
  if (!done.ok) throw new Error(done.reason);
  await processDueEvents();
  return { ...app, version: done.version };
}

async function assign(applicationId: string, to: Staff) {
  const result = await assignApplication({ adminId: superAdmin.adminId }, { applicationId, adminId: to.adminId });
  expect(result.ok).toBe(true);
  await processDueEvents();
}

async function move(applicationId: string, version: number, to: "UNDER_REVIEW" | "ACTION_REQUIRED" | "REJECTED", reason?: string) {
  const result = await transitionApplication({ adminId: superAdmin.adminId }, { applicationId, version, to, reason });
  if (!result.ok) throw new Error(result.reason);
  await processDueEvents();
  return result.version;
}

/** A submitted application, assigned to the reviewer and asked for corrections. */
async function needingAction() {
  const app = await submitted();
  await assign(app.id, reviewer);
  const review = await move(app.id, app.version, "UNDER_REVIEW");
  const version = await move(app.id, review, "ACTION_REQUIRED", "Upload a clearer ID.");
  return { ...app, version };
}

const tasks = (applicationId: string) => t.prisma.followUpTask.findMany({ where: { applicationId }, orderBy: { createdAt: "asc" } });
const open = (applicationId: string, kind?: FollowUpKind) =>
  t.prisma.followUpTask.findMany({ where: { applicationId, ...(kind ? { kind } : {}), status: { notIn: ["COMPLETED", "CANCELLED"] } } });
const one = async (applicationId: string, kind: FollowUpKind) => {
  const found = await open(applicationId, kind);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const reminders = (userId: string) => t.prisma.notification.findMany({ where: { userId, type: "application.reminder" } });
const reminderEmails = (to: string) => t.prisma.emailOutbox.findMany({ where: { toEmail: to.toLowerCase(), template: "application.reminder" }, orderBy: { createdAt: "asc" } });

// â”€â”€â”€ The automatic follow-ups â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("follow-up lifecycle", () => {
  it("opens an unassigned follow-up on submission and escalates it to admins, then super admins, once each", async () => {
    const app = await submitted();
    const task = await one(app.id, "UNASSIGNED");
    expect(task).toMatchObject({ status: "PENDING", assignedAdminId: null, escalationLevel: 0 });
    // Due 30 working minutes after submission, on the business calendar.
    expect(task.dueAt).toEqual(addTime("business", task.startedAt, 30, await loadCalendar()));

    // No owner: level 1 is skipped and admins hear first.
    await runFollowUps({ now: lagos(10, 10), limit: 500 });
    const raised = await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(raised).toMatchObject({ escalationLevel: 2, status: "OVERDUE", priority: "HIGH" });
    expect(await t.prisma.notification.count({ where: { adminId: admin.adminId, applicationId: app.id, type: "staff.escalation" } })).toBe(1);
    expect(await t.prisma.notification.count({ where: { adminId: superAdmin.adminId, applicationId: app.id, type: "staff.escalation" } })).toBe(0);

    await runFollowUps({ now: lagos(20, 10), limit: 500 });
    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ escalationLevel: 3, priority: "URGENT", nextCheckAt: null });
    expect(await t.prisma.notification.count({ where: { adminId: superAdmin.adminId, applicationId: app.id, type: "staff.escalation" } })).toBe(1);

    // Level 3 is the last: later runs send nothing more.
    await runFollowUps({ now: lagos(30, 10), limit: 500 });
    await runFollowUps({ now: lagos(40, 10), limit: 500 });
    expect((await t.prisma.escalation.findMany({ where: { taskId: task.id } })).map((e) => e.level).sort()).toEqual([2, 3]);
    expect(await t.prisma.notification.count({ where: { applicationId: app.id, type: "staff.escalation" } })).toBe(
      await t.prisma.followUpAttempt.count({ where: { taskId: task.id, audience: "MANAGEMENT" } }),
    );
  });

  it("moves from the unassigned queue to the owner's review, and closes each follow-up when its situation ends", async () => {
    const app = await submitted();
    const unassigned = await one(app.id, "UNASSIGNED");
    await assign(app.id, reviewer);

    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: unassigned.id } })).toMatchObject({ status: "COMPLETED", resolution: KIND.UNASSIGNED.resolvedBy });
    const review = await one(app.id, "REVIEW_PENDING");
    expect(review.assignedAdminId).toBe(reviewer.adminId);

    // The reviewer starts before it is due: no reminder, no escalation.
    await move(app.id, app.version, "UNDER_REVIEW");
    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ status: "COMPLETED", escalationLevel: 0 });
    expect(await t.prisma.escalation.count({ where: { applicationId: app.id } })).toBe(0);
    // Under review with our team: the idle check, owned by the reviewer.
    expect((await one(app.id, "APPLICATION_IDLE")).assignedAdminId).toBe(reviewer.adminId);

    // Reassignment carries the open follow-up to the new owner.
    await assign(app.id, admin);
    expect((await one(app.id, "APPLICATION_IDLE")).assignedAdminId).toBe(admin.adminId);
  });

  it("reminds the applicant twice, tells the owner, then escalates; resubmitting stops it all", async () => {
    const app = await needingAction();
    const task = await one(app.id, "CUSTOMER_ACTION");
    expect(task).toMatchObject({ status: "WAITING_FOR_CUSTOMER", assignedAdminId: reviewer.adminId });
    expect(task.dueAt.getTime() - task.startedAt.getTime()).toBe(2 * DAY);

    // Not yet due: nothing.
    await runFollowUps({ now: lagos(1, 10), limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(0);

    await runFollowUps({ now: lagos(3, 10), limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(1);
    const [email] = await reminderEmails(app.user.email);
    expect(email).toMatchObject({ payload: expect.objectContaining({ reason: "action", attempt: 1, applicationId: app.id }) });
    expect(JSON.stringify(email!.payload)).not.toMatch(/nin|bvn/i);
    let current = await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(current).toMatchObject({ attempts: 1, escalationLevel: 1, status: "WAITING_FOR_CUSTOMER" });
    expect(await t.prisma.notification.count({ where: { adminId: reviewer.adminId, applicationId: app.id, type: "staff.follow_up" } })).toBe(1);
    expect((await t.prisma.followUpAttempt.findMany({ where: { taskId: task.id, audience: "CUSTOMER" } })).map((a) => a.channel).sort()).toEqual(["EMAIL", "IN_APP", "WHATSAPP"]);

    // Running again at the same moment does nothing more.
    await runFollowUps({ now: lagos(3, 10), limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(1);

    // The second reminder three days later, then admins two days after that.
    await runFollowUps({ now: lagos(7, 10), limit: 500 });
    expect(await reminderEmails(app.user.email)).toHaveLength(2);
    await runFollowUps({ now: lagos(10, 10), limit: 500 });
    current = await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(current).toMatchObject({ attempts: 2, escalationLevel: 2, status: "OVERDUE" });
    expect(await reminders(app.user.id)).toHaveLength(2);

    // The applicant fixes it: the follow-up completes and its escalations resolve.
    const resubmitted = await submitApplication(app.actor, { applicationId: app.id, version: app.version, values: app.values });
    expect(resubmitted.ok).toBe(true);
    await processDueEvents();
    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ status: "COMPLETED", nextCheckAt: null });
    expect(await t.prisma.escalation.count({ where: { taskId: task.id, resolvedAt: null } })).toBe(0);
    await runFollowUps({ now: lagos(14, 10), limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(2);
    // Back with the owner for review.
    expect((await one(app.id, "REVIEW_PENDING")).assignedAdminId).toBe(reviewer.adminId);
  });

  it("holds applicant reminders during quiet hours until the morning", async () => {
    const app = await needingAction();
    const task = await one(app.id, "CUSTOMER_ACTION");

    const night = lagos(3, 22);
    await runFollowUps({ now: night, limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(0);
    const held = await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(held.attempts).toBe(0);
    // 08:00 Lagos the next morning is 07:00 UTC.
    expect(held.nextCheckAt).toEqual(new Date(Date.UTC(night.getUTCFullYear(), night.getUTCMonth(), night.getUTCDate() + 1, 7)));

    await runFollowUps({ now: held.nextCheckAt!, limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(1);
  });

  it("never sends customer reminders on a partner's application", async () => {
    const app = await submitted();
    const partner = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    await t.prisma.registrationApplication.update({ where: { id: app.id }, data: { apiClientId: partner.clientId } });
    await assign(app.id, reviewer);
    const review = await move(app.id, app.version, "UNDER_REVIEW");
    await move(app.id, review, "ACTION_REQUIRED", "Upload a clearer ID.");
    const task = await one(app.id, "CUSTOMER_ACTION");

    await runFollowUps({ now: lagos(3, 10), limit: 500 });
    expect(await reminders(app.user.id)).toHaveLength(0);
    expect(await reminderEmails(app.user.email)).toHaveLength(0);
    // The owner still hears that it has stalled.
    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ attempts: 0, escalationLevel: 1 });
    expect(await t.prisma.notification.count({ where: { adminId: reviewer.adminId, applicationId: app.id, type: "staff.follow_up" } })).toBe(1);
  });

  it("reminds account holders about an unfinished draft, and stops when they submit", async () => {
    const app = await draft();
    await runFollowUps({ now: lagos(3, 10), limit: 500 });
    const task = await one(app.id, "DRAFT_INACTIVE");
    expect(task.assignedAdminId).toBeNull();
    expect(await reminderEmails(app.user.email)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: "draft" }) })]);

    const done = await submitApplication(app.actor, { applicationId: app.id, version: app.version, values: app.values });
    expect(done.ok).toBe(true);
    await processDueEvents();
    expect(await open(app.id, "DRAFT_INACTIVE")).toHaveLength(0);
  });

  it("keeps one open follow-up per situation, however often it is checked", async () => {
    const app = await submitted();
    await Promise.all([reassessApplication(app.id), reassessApplication(app.id), runFollowUps({ limit: 500 })]);
    await reassessApplication(app.id);
    expect(await open(app.id, "UNASSIGNED")).toHaveLength(1);

    await Promise.all([runFollowUps({ now: lagos(10, 10), limit: 500 }), runFollowUps({ now: lagos(10, 10), limit: 500 })]);
    const task = await one(app.id, "UNASSIGNED");
    expect(await t.prisma.escalation.count({ where: { taskId: task.id } })).toBe(1);
  });

  it("cancels every open follow-up, manual ones too, when the application closes", async () => {
    const app = await submitted();
    await assign(app.id, reviewer);
    const version = await move(app.id, app.version, "UNDER_REVIEW");
    asStaff(reviewer);
    const manual = await call(followUpsPost, { method: "POST", json: { applicationId: app.id, reason: "Call the applicant about the name.", dueAt: new Date(Date.now() + DAY).toISOString() } });
    expect(manual.status).toBe(201);

    await move(app.id, version, "REJECTED", "The name is already registered.");
    const all = await tasks(app.id);
    expect(all.length).toBeGreaterThan(1);
    expect(all.filter((task) => !["COMPLETED", "CANCELLED"].includes(task.status))).toHaveLength(0);
    expect(all.find((task) => task.kind === "MANUAL")).toMatchObject({ status: "CANCELLED", resolution: "Application not approved" });
    await runFollowUps({ now: lagos(30, 10), limit: 500 });
    expect(await open(app.id)).toHaveLength(0);
  });
});

// â”€â”€â”€ Staff actions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("follow-up routes", () => {
  it("lists your own follow-ups, keeps everyone's for managers, and acknowledging holds off the next escalation", async () => {
    const app = await submitted();
    await assign(app.id, reviewer);
    const task = await one(app.id, "REVIEW_PENDING");

    asStaff(reviewer);
    const mine = await call(followUpsGet, { path: "/api/v1/admin/follow-ups" });
    expect(mine.status).toBe(200);
    expect(mine.body!.data.map((f: { id: string }) => f.id)).toContain(task.id);
    for (const item of mine.body!.data) followUpView.parse(item);
    expect((await call(followUpsGet, { path: "/api/v1/admin/follow-ups?view=all" })).status).toBe(403);
    expect((await call(escalationsGet, { path: "/api/v1/admin/escalations" })).status).toBe(403);

    asStaff(admin);
    const overdueBefore = await call(followUpsGet, { path: "/api/v1/admin/follow-ups?view=all&pageSize=100" });
    expect(overdueBefore.status).toBe(200);

    // Due and passed to the owner, then to admins.
    await runFollowUps({ now: lagos(10, 10), limit: 500 });
    await runFollowUps({ now: lagos(20, 10), limit: 500 });
    const raised = await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(raised.escalationLevel).toBeGreaterThanOrEqual(2);

    const escalations = await call(escalationsGet, { path: "/api/v1/admin/escalations?pageSize=100" });
    expect(escalations.status).toBe(200);
    const mineEscalated = escalations.body!.data.filter((e: { followUpId: string }) => e.followUpId === task.id);
    expect(mineEscalated.length).toBeGreaterThan(0);
    for (const item of mineEscalated) escalationView.parse(item);

    // The owner says they are on it.
    asStaff(reviewer);
    const ack = await call(followUpAck, { method: "POST", params: { id: task.id } });
    expect(ack.status).toBe(200);
    expect(ack.body!.data).toMatchObject({ status: "IN_PROGRESS" });
    expect(new Date(ack.body!.data.nextCheckAt).getTime()).toBeGreaterThan(Date.now());
    expect(await t.prisma.escalation.count({ where: { taskId: task.id, acknowledgedAt: null } })).toBe(0);
    expect(await t.prisma.auditLog.count({ where: { action: "follow_up.acknowledged", entityId: task.id } })).toBe(1);

    asStaff(admin);
    const acknowledged = await call(escalationsGet, { path: "/api/v1/admin/escalations?state=acknowledged&pageSize=100" });
    expect(acknowledged.body!.data.some((e: { followUpId: string }) => e.followUpId === task.id)).toBe(true);
    const again = await call(escalationAck, { method: "POST", params: { id: mineEscalated[0].id } });
    expect(again.status).toBe(200);

    // Someone else cannot complete the reviewer's follow-up without managing follow-ups.
    const other = await createStaff(t.prisma, "REVIEWER");
    asStaff(other);
    expect((await call(followUpComplete, { method: "POST", params: { id: task.id }, json: {} })).status).toBe(403);
    asStaff(reviewer);
    const done = await call(followUpComplete, { method: "POST", params: { id: task.id }, json: { note: "Reviewed and moved on." } });
    expect(done.status).toBe(200);
    expect(done.body!.data).toMatchObject({ status: "COMPLETED", resolution: "Reviewed and moved on." });
    expect((await call(followUpComplete, { method: "POST", params: { id: task.id }, json: {} })).status).toBe(409);

    // Closed by hand for this episode: the sweep does not open it again.
    await runFollowUps({ now: lagos(21, 10), limit: 500 });
    expect(await open(app.id, "REVIEW_PENDING")).toHaveLength(0);
  });

  it("adds, changes and hands over manual follow-ups within the rules", async () => {
    const app = await submitted();
    asStaff(reviewer);
    const due = new Date(Date.now() + 2 * DAY).toISOString();
    const created = await call(followUpsPost, { method: "POST", json: { applicationId: app.id, reason: "Check the CAC name search.", dueAt: due, priority: "HIGH" } });
    expect(created.status).toBe(201);
    const manual = followUpView.parse(created.body!.data);
    expect(manual).toMatchObject({ kind: "MANUAL", priority: "HIGH", owner: expect.objectContaining({ id: reviewer.adminId }) });

    // A reviewer cannot give work to someone else, or pick a time in the past.
    expect((await call(followUpsPost, { method: "POST", json: { applicationId: app.id, reason: "For you.", dueAt: due, assigneeId: admin.adminId } })).status).toBe(403);
    expect((await call(followUpsPost, { method: "POST", json: { applicationId: app.id, reason: "Too late.", dueAt: new Date(Date.now() - DAY).toISOString() } })).status).toBe(422);

    const later = new Date(Date.now() + 3 * DAY).toISOString();
    const changed = await call(followUpPatch, { method: "PATCH", params: { id: manual.id }, json: { dueAt: later, reason: "Check the CAC name search again." } });
    expect(changed.status).toBe(200);
    expect(changed.body!.data).toMatchObject({ dueAt: later, reason: "Check the CAC name search again.", escalationLevel: 0 });

    // Automatic follow-ups keep their own timing and owner.
    const automatic = await one(app.id, "UNASSIGNED");
    asStaff(admin);
    expect((await call(followUpPatch, { method: "PATCH", params: { id: automatic.id }, json: { dueAt: later } })).status).toBe(409);
    expect((await call(followUpReassign, { method: "POST", params: { id: automatic.id }, json: { adminId: reviewer.adminId } })).status).toBe(409);
    expect((await call(followUpPatch, { method: "PATCH", params: { id: automatic.id }, json: { priority: "URGENT" } })).body!.data).toMatchObject({ priority: "URGENT" });

    // Managers hand manual ones over, only to staff who can hold applications.
    const handed = await call(followUpReassign, { method: "POST", params: { id: manual.id }, json: { adminId: admin.adminId } });
    expect(handed.status).toBe(200);
    expect(handed.body!.data.owner).toMatchObject({ id: admin.adminId });
    const support = await createStaff(t.prisma, "SUPPORT");
    await t.prisma.adminUser.update({ where: { id: support.adminId }, data: { isActive: false } });
    expect((await call(followUpReassign, { method: "POST", params: { id: manual.id }, json: { adminId: support.adminId } })).status).toBe(422);

    const fetched = await call(followUpGet, { params: { id: manual.id } });
    expect(fetched.body!.data).toMatchObject({ id: manual.id, owner: expect.objectContaining({ id: admin.adminId }) });
    expect(await t.prisma.auditLog.count({ where: { entityId: manual.id, action: { startsWith: "follow_up." } } })).toBeGreaterThanOrEqual(3);
  });

  it("tracks time with an agency on its own clock, with a check on the expected date", async () => {
    const app = await submitted();
    await assign(app.id, reviewer);
    asStaff(reviewer);
    // Only once we are working on it.
    expect((await call(authorityPut, { method: "PUT", params: { id: app.id }, json: { authority: "CAC" } })).status).toBe(409);
    expect((await call(authorityDelete, { method: "DELETE", params: { id: app.id } })).status).toBe(409);

    await move(app.id, app.version, "UNDER_REVIEW");
    const expected = new Date(Date.now() + 5 * DAY);
    const filed = await call(authorityPut, { method: "PUT", params: { id: app.id }, json: { authority: "CAC", expectedAt: expected.toISOString() } });
    expect(filed.status).toBe(200);
    await processDueEvents();

    expect(await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } })).toMatchObject({ waitingOn: "AUTHORITY", authorityName: "CAC" });
    expect(await open(app.id, "APPLICATION_IDLE")).toHaveLength(0);
    expect((await one(app.id, "AUTHORITY_CHECK")).dueAt).toEqual(expected);
    expect(await t.prisma.notification.count({ where: { userId: app.user.id, type: "application.with_authority" } })).toBe(1);

    // A new date from the agency moves the check.
    const moved = new Date(Date.now() + 8 * DAY);
    expect((await call(authorityPut, { method: "PUT", params: { id: app.id }, json: { authority: "CAC", expectedAt: moved.toISOString() } })).status).toBe(200);
    await processDueEvents();
    expect((await one(app.id, "AUTHORITY_CHECK")).dueAt).toEqual(moved);

    const clocks = await call(clocksGet, { params: { id: app.id } });
    expect(clocks.status).toBe(200);
    expect(clocksView.parse(clocks.body!.data)).toMatchObject({ current: "AUTHORITY" });

    // The agency answered: back with our team.
    const back = await call(authorityDelete, { method: "DELETE", params: { id: app.id } });
    expect(back.status).toBe(200);
    await processDueEvents();
    expect(await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } })).toMatchObject({ waitingOn: "STAFF", authorityName: null, authorityExpectedAt: null });
    expect(await open(app.id, "AUTHORITY_CHECK")).toHaveLength(0);
    expect(await one(app.id, "APPLICATION_IDLE")).toBeTruthy();
    expect(await t.prisma.waitingPeriod.count({ where: { applicationId: app.id, party: "AUTHORITY", endedAt: { not: null } } })).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: "registration.waiting_on_authority", entityId: app.id } })).toBeGreaterThanOrEqual(2);
  });
});

// â”€â”€â”€ Settings â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("follow-up settings", () => {
  it("needs followups.settings, and turning a kind off cancels its open follow-ups", async () => {
    asStaff(reviewer);
    expect((await call(settingsGet, { path: "/api/v1/admin/follow-up-settings" })).status).toBe(403);
    expect((await call(calendarGet, { path: "/api/v1/admin/business-calendar" })).status).toBe(403);

    asStaff(admin);
    const listed = await call(settingsGet, { path: "/api/v1/admin/follow-up-settings" });
    expect(listed.status).toBe(200);
    for (const item of listed.body!.data) policyView.parse(item);
    expect(listed.body!.data.find((p: { kind: string }) => p.kind === "CUSTOMER_ACTION")).toMatchObject({ source: "default", firstAfterMinutes: 2 * 24 * 60 });

    const tooShort = await call(settingsPut, { method: "PUT", json: { changes: [{ kind: "CUSTOMER_ACTION", firstAfterMinutes: 1 }] } });
    expect(tooShort.status).toBe(422);

    const app = await submitted();
    const task = await one(app.id, "UNASSIGNED");
    const off = await call(settingsPut, { method: "PUT", json: { changes: [{ kind: "UNASSIGNED", enabled: false }, { kind: "CUSTOMER_ACTION", firstAfterMinutes: 24 * 60 }] } });
    expect(off.status).toBe(200);
    expect(off.body!.data.find((p: { kind: string }) => p.kind === "CUSTOMER_ACTION")).toMatchObject({ source: "all_services", firstAfterMinutes: 24 * 60, changedBy: "Staff Tester" });
    expect(await t.prisma.auditLog.count({ where: { action: "follow_up_policies.updated", actorId: admin.adminId } })).toBe(1);

    // Closed at once, not at its next check.
    expect(await t.prisma.followUpTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ status: "CANCELLED", resolution: "Turned off in follow-up settings" });
    await runFollowUps({ now: lagos(1, 10), limit: 500 });
    expect(await open(app.id, "UNASSIGNED")).toHaveLength(0);

    // One service can differ from the rest.
    const service = await t.prisma.registrationService.findUniqueOrThrow({ where: { slug: "cac-business-name" } });
    const own = await call(settingsPut, { method: "PUT", json: { serviceId: service.id, changes: [{ kind: "UNASSIGNED", enabled: true }] } });
    expect(own.body!.data.find((p: { kind: string }) => p.kind === "UNASSIGNED")).toMatchObject({ source: "service", enabled: true });
    // An episode closed while the kind was off stays closed; new ones follow the service's setting.
    await reassessApplication(app.id);
    expect(await open(app.id, "UNASSIGNED")).toHaveLength(0);
    const next = await submitted();
    expect(await open(next.id, "UNASSIGNED")).toHaveLength(1);

    const reset = await call(settingsPut, { method: "PUT", json: { serviceId: service.id, changes: [{ kind: "UNASSIGNED", reset: true }] } });
    expect(reset.body!.data.find((p: { kind: string }) => p.kind === "UNASSIGNED")).toMatchObject({ source: "all_services", enabled: false });
    await call(settingsPut, { method: "PUT", json: { changes: [{ kind: "UNASSIGNED", reset: true }, { kind: "CUSTOMER_ACTION", reset: true }] } });
    const restored = await call(settingsGet, { path: "/api/v1/admin/follow-up-settings" });
    expect(restored.body!.data.every((p: { source: string }) => p.source === "default")).toBe(true);
  });

  it("edits the business calendar and its holidays", async () => {
    asStaff(admin);
    const before = await call(calendarGet, { path: "/api/v1/admin/business-calendar" });
    expect(before.status).toBe(200);
    expect(before.body!.data.settings).toMatchObject({ workDays: [1, 2, 3, 4, 5], openMinute: 480, closeMinute: 1020 });

    const backwards = await call(calendarPut, { method: "PUT", json: { workDays: [1, 2, 3, 4, 5], openMinute: 1020, closeMinute: 480, quietStartMinute: 1200, quietEndMinute: 480 } });
    expect(backwards.status).toBe(422);
    const saturday = { workDays: [1, 2, 3, 4, 5, 6], openMinute: 540, closeMinute: 1020, quietStartMinute: 1260, quietEndMinute: 420 };
    expect((await call(calendarPut, { method: "PUT", json: saturday })).status).toBe(200);
    expect((await loadCalendar()).settings).toMatchObject(saturday);

    const eid = await call(holidayPost, { method: "POST", json: { date: "2027-03-10", name: "Eid al-Fitr" } });
    expect(eid.status).toBe(201);
    const holiday = holidayView.parse(eid.body!.data);
    expect((await call(holidayPost, { method: "POST", json: { date: "2027-03-10", name: "Eid again" } })).status).toBe(409);
    expect((await loadCalendar()).holidays).toEqual(expect.arrayContaining([expect.objectContaining({ date: "2027-03-10", name: "Eid al-Fitr", recurring: false })]));
    // Working time skips it: two working hours from 16:00 the day before end at 10:00 the day after.
    const calendar = await loadCalendar();
    expect(addTime("business", new Date("2027-03-09T15:00:00Z"), 120, calendar)).toEqual(new Date("2027-03-11T09:00:00Z"));

    expect((await call(holidayDelete, { method: "DELETE", params: { id: holiday.id } })).status).toBe(200);
    expect((await call(holidayDelete, { method: "DELETE", params: { id: holiday.id } })).status).toBe(404);
    expect(await t.prisma.auditLog.count({ where: { actorId: admin.adminId, action: { in: ["business_calendar.updated", "business_holiday.added", "business_holiday.removed"] } } })).toBe(3);

    await call(calendarPut, { method: "PUT", json: { workDays: [1, 2, 3, 4, 5], openMinute: 480, closeMinute: 1020, quietStartMinute: 1200, quietEndMinute: 480 } });
  });
});
