import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as eventRetryRoute } from "@/app/api/v1/admin/events/[id]/retry/route";
import { GET as eventsRoute } from "@/app/api/v1/admin/events/route";
import { GET as staffPrefsGet, PUT as staffPrefsPut } from "@/app/api/v1/admin/me/notification-preferences/route";
import { GET as rulesGet, PUT as rulesPut } from "@/app/api/v1/admin/notification-rules/route";
import { PUT as assigneeRoute } from "@/app/api/v1/admin/registrations/[id]/assignee/route";
import { GET as customerPrefsGet, PUT as customerPrefsPut } from "@/app/api/v1/me/notification-preferences/route";
import { POST as noticesReadRoute } from "@/app/api/v1/me/notifications/read/route";
import { GET as noticesRoute } from "@/app/api/v1/me/notifications/route";
import { POST as customerMessagesPost } from "@/app/api/v1/registrations/[id]/messages/route";
import { POST as staffMessagesPost } from "@/app/api/v1/admin/conversations/[id]/messages/route";
import { processDueEvents } from "@/modules/events/handlers";
import { failedEventView, noticeView, notificationRuleView } from "@/modules/notifications/settings-contracts";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";

import { call, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();

type Staff = NonNullable<SessionState["admin"]>;

function asStaff(admin: Staff) {
  session.customer = null;
  session.admin = admin;
}

function asCustomer(userId: string) {
  session.admin = null;
  session.customer = { kind: "customer", userId, sessionId: `s-${userId}` };
}

async function submitted() {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("rules"), passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: new Date() } });
  const actor: RegistrationActor = { type: "USER", id: user.id };
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { userId: user.id }, uploads);
  const draft = await createDraft(actor, { serviceSlug: "cac-business-name" });
  if (!draft.ok) throw new Error(draft.reason);
  const done = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!done.ok) throw new Error(done.reason);
  return { id: draft.applicationId, reference: draft.reference, version: done.version, user };
}

const setRules = (changes: object[]) => call(rulesPut, { method: "PUT", json: { changes } });
const emailsTo = (to: string, template?: string) => t.prisma.emailOutbox.findMany({ where: { toEmail: to.toLowerCase(), ...(template ? { template } : {}) } });

// Rules are organisation-wide, so each test restores what it changed.
async function resetRules() {
  await t.prisma.notificationRule.deleteMany({});
}

describe("notification rules", () => {
  it("lists every rule with its default, and only admins with notifications.settings can change them", async () => {
    await resetRules();
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    asStaff(officer);
    expect((await call(rulesGet)).status).toBe(403);
    expect((await setRules([{ event: "application.under_review", audience: "APPLICANT", enabled: false }])).status).toBe(403);

    asStaff(await createStaff(t.prisma, "ADMIN"));
    const listed = await call(rulesGet);
    expect(listed.status).toBe(200);
    for (const rule of listed.body!.data) expect(notificationRuleView.safeParse(rule).success).toBe(true);
    expect(listed.body!.data.find((r: { event: string; audience: string }) => r.event === "application.action_required" && r.audience === "APPLICANT")).toMatchObject({ locked: true, enabled: true });
    expect(listed.body!.data.find((r: { event: string; audience: string }) => r.event === "application.under_review")).toMatchObject({ locked: false, enabled: true, changedBy: null });
  });

  it("stops a switched-off email, keeps the dashboard notice, and refuses to switch off essential emails", async () => {
    await resetRules();
    const admin = await createStaff(t.prisma, "ADMIN");
    asStaff(admin);

    // A locked rule in the batch: nothing is saved.
    const refused = await setRules([
      { event: "application.under_review", audience: "APPLICANT", enabled: false },
      { event: "application.action_required", audience: "APPLICANT", enabled: false },
    ]);
    expect(refused.status).toBe(422);
    expect(refused.body!.errors).toEqual([{ path: "changes.1", message: "This email is essential and always sent." }]);
    expect(await t.prisma.notificationRule.count()).toBe(0);
    expect((await setRules([{ event: "application.nonsense", audience: "APPLICANT", enabled: false }])).status).toBe(422);

    const saved = await setRules([
      { event: "application.under_review", audience: "APPLICANT", enabled: false },
      { event: "application.submitted", audience: "TEAM_MAILBOX", enabled: false },
    ]);
    expect(saved.status).toBe(200);
    expect(saved.body!.data.find((r: { event: string }) => r.event === "application.under_review")).toMatchObject({ enabled: false, changedBy: "Staff Tester" });
    expect(await t.prisma.auditLog.findFirst({ where: { action: "notification_rules.updated", actorId: admin.adminId } })).toMatchObject({
      metadata: { changes: [{ rule: "application.under_review|APPLICANT|EMAIL", enabled: false }, { rule: "application.submitted|TEAM_MAILBOX|EMAIL", enabled: false }] },
    });
    // Saving the same again changes nothing.
    expect((await setRules([{ event: "application.under_review", audience: "APPLICANT", enabled: false }])).body!.message).toBe("No change.");

    const teamBefore = await t.prisma.emailOutbox.count({ where: { template: "staff.new_submission" } });
    const app = await submitted();
    // The receipt is essential; the team mailbox copy is off.
    expect(await emailsTo(app.user.email, "application.submitted")).toHaveLength(1);
    expect(await t.prisma.emailOutbox.count({ where: { template: "staff.new_submission" } })).toBe(teamBefore);

    const review = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    expect(await emailsTo(app.user.email, "application.status_changed")).toHaveLength(0);
    expect(await t.prisma.notification.count({ where: { userId: app.user.id, type: "application.under_review" } })).toBe(1);

    // Essential emails still go.
    const action = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: review.version, to: "ACTION_REQUIRED", reason: "Upload a clearer ID." });
    if (!action.ok) throw new Error(action.reason);
    expect(await emailsTo(app.user.email, "application.action_required")).toHaveLength(1);
    await resetRules();
  });
});

describe("personal preferences", () => {
  it("lets a customer turn off message-reply emails, and the organisation rule can turn them off for everyone", async () => {
    await resetRules();
    const app = await submitted();
    const admin = await createStaff(t.prisma, "ADMIN");

    asCustomer(app.user.id);
    const defaults = await call(customerPrefsGet);
    expect(defaults.body!.data).toEqual([expect.objectContaining({ topic: "message_replies", enabled: true }), expect.objectContaining({ topic: "reminders", enabled: true })]);
    expect((await call(customerPrefsPut, { method: "PUT", json: { changes: [{ topic: "assigned", enabled: true }] } })).status).toBe(422);
    expect((await call(customerPrefsPut, { method: "PUT", json: { changes: [{ topic: "message_replies", enabled: false }] } })).body!.data[0].enabled).toBe(false);
    await call(customerMessagesPost, { method: "POST", params: { id: app.id }, json: { body: "Question" } });
    const conversationId = (await t.prisma.conversation.findUniqueOrThrow({ where: { applicationId: app.id } })).id;

    asStaff(admin);
    await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Answer" } });
    await processDueEvents();
    expect(await t.prisma.notification.count({ where: { userId: app.user.id, type: "message.received" } })).toBe(1);
    expect(await emailsTo(app.user.email, "conversation.staff_replied")).toHaveLength(0);

    // Back on for them, but off for everyone.
    asCustomer(app.user.id);
    await call(customerPrefsPut, { method: "PUT", json: { changes: [{ topic: "message_replies", enabled: true }] } });
    await t.prisma.conversationReadState.updateMany({ where: { userId: app.user.id }, data: { lastReadAt: new Date() } });
    asStaff(admin);
    await setRules([{ event: "conversation.staff_replied", audience: "APPLICANT", enabled: false }]);
    await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Another answer" } });
    await processDueEvents();
    expect(await emailsTo(app.user.email, "conversation.staff_replied")).toHaveLength(0);
    await resetRules();
  });

  it("emails staff copies of their notices only when they ask for them, linking into the portal", async () => {
    const app = await submitted();
    const manager = await createStaff(t.prisma, "ADMIN");
    const wants = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const quiet = await createStaff(t.prisma, "REGISTRATION_OFFICER");

    asStaff(wants);
    const defaults = await call(staffPrefsGet);
    expect(defaults.body!.data.map((p: { topic: string; enabled: boolean }) => [p.topic, p.enabled])).toEqual([
      ["assigned", false],
      ["customer_message", false],
      ["updates", false],
      ["new_submission", false],
      ["follow_ups", false],
      ["escalations", true],
    ]);
    expect((await call(staffPrefsPut, { method: "PUT", json: { changes: [{ topic: "message_replies", enabled: true }] } })).status).toBe(422);
    await call(staffPrefsPut, { method: "PUT", json: { changes: [{ topic: "assigned", enabled: true }, { topic: "customer_message", enabled: true }] } });

    asStaff(manager);
    await call(assigneeRoute, { method: "PUT", params: { id: app.id }, json: { adminId: wants.adminId } });
    await processDueEvents();
    const wantsEmail = (await t.prisma.adminUser.findUniqueOrThrow({ where: { id: wants.adminId } })).email;
    const copies = await emailsTo(wantsEmail, "staff.notice");
    expect(copies).toHaveLength(1);
    expect(copies[0]!.payload).toEqual({ title: "Application assigned to you", body: `CAC Business Name Registration, ${app.reference}`, path: `/admin/applications/${app.id}` });

    // An applicant message: the opted-in assignee gets a copy pointing at the conversation.
    asCustomer(app.user.id);
    await call(customerMessagesPost, { method: "POST", params: { id: app.id }, json: { body: "Hello" } });
    await processDueEvents();
    expect((await emailsTo(wantsEmail, "staff.notice")).map((e) => (e.payload as { path: string }).path)).toContain(`/admin/applications/${app.id}/messages`);
    // Re-running events never emails twice.
    await t.prisma.domainEvent.updateMany({ where: { applicationId: app.id }, data: { status: "PENDING" } });
    await processDueEvents();
    expect(await emailsTo(wantsEmail, "staff.notice")).toHaveLength(2);

    // Someone who did not ask gets the in-app notice only.
    asStaff(manager);
    await call(assigneeRoute, { method: "PUT", params: { id: app.id }, json: { adminId: quiet.adminId } });
    await processDueEvents();
    const quietEmail = (await t.prisma.adminUser.findUniqueOrThrow({ where: { id: quiet.adminId } })).email;
    expect(await t.prisma.notification.count({ where: { adminId: quiet.adminId, type: "staff.assigned" } })).toBe(1);
    expect(await emailsTo(quietEmail)).toHaveLength(0);
  });

  it("tells staff who opted in about every new application, if they can open applications", async () => {
    const manager = await createStaff(t.prisma, "ADMIN");
    const support = await createStaff(t.prisma, "SUPPORT");
    for (const staff of [manager, support]) {
      asStaff(staff);
      await call(staffPrefsPut, { method: "PUT", json: { changes: [{ topic: "new_submission", enabled: true }] } });
    }
    // Support loses access to applications: no more news of them.
    const read = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "registrations.read" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: support.adminId, permissionId: read.id, effect: "DENY" } });

    const app = await submitted();
    await processDueEvents();
    expect(await t.prisma.notification.findMany({ where: { adminId: manager.adminId, type: "staff.new_submission", applicationId: app.id } })).toMatchObject([
      { title: "New application", body: `CAC Business Name Registration, ${app.reference}, from a customer.` },
    ]);
    const managerEmail = (await t.prisma.adminUser.findUniqueOrThrow({ where: { id: manager.adminId } })).email;
    expect((await emailsTo(managerEmail, "staff.notice")).some((e) => (e.payload as { body: string }).body.includes(app.reference))).toBe(true);
    expect(await t.prisma.notification.count({ where: { adminId: support.adminId, type: "staff.new_submission" } })).toBe(0);
  });
});

describe("customer notices", () => {
  it("lists and marks read only the customer's own notices", async () => {
    const app = await submitted();
    const other = await submitted();
    asCustomer(app.user.id);
    const listed = await call(noticesRoute, { path: "/api/v1/me/notifications?pageSize=10" });
    expect(listed.status).toBe(200);
    expect(listed.body!.meta.unread).toBe(1);
    for (const notice of listed.body!.data) expect(noticeView.safeParse(notice).success).toBe(true);
    const otherNotice = await t.prisma.notification.findFirstOrThrow({ where: { userId: other.user.id } });

    // Someone else's id is simply not marked.
    expect((await call(noticesReadRoute, { method: "POST", json: { ids: [otherNotice.id] } })).body!.data).toEqual({ marked: 0 });
    expect((await call(noticesReadRoute, { method: "POST", json: {} })).body!.data).toEqual({ marked: 1 });
    expect((await call(noticesRoute, { path: "/api/v1/me/notifications?unread=true" })).body!.data).toEqual([]);
    expect((await t.prisma.notification.findUniqueOrThrow({ where: { id: otherNotice.id } })).readAt).toBeNull();

    session.customer = null;
    expect((await call(noticesRoute)).status).toBe(401);
  });
});

describe("failed events", () => {
  it("lists failed and abandoned events and retries them", async () => {
    const app = await submitted();
    const event = await t.prisma.domainEvent.findFirstOrThrow({ where: { applicationId: app.id } });
    await t.prisma.domainEvent.update({ where: { id: event.id }, data: { status: "DEAD", attempts: 6, lastError: "TypeError" } });

    asStaff(await createStaff(t.prisma, "REVIEWER"));
    expect((await call(eventsRoute)).status).toBe(403);

    const admin = await createStaff(t.prisma, "ADMIN");
    asStaff(admin);
    const listed = await call(eventsRoute, { path: "/api/v1/admin/events?pageSize=100" });
    const item = listed.body!.data.find((e: { id: string }) => e.id === event.id);
    expect(failedEventView.safeParse(item).success).toBe(true);
    expect(item).toMatchObject({ status: "DEAD", attempts: 6, lastError: "TypeError", application: { reference: app.reference } });

    expect((await call(eventRetryRoute, { method: "POST", params: { id: event.id } })).status).toBe(200);
    expect(await t.prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ status: "PENDING", attempts: 0, lastError: null });
    expect(await t.prisma.auditLog.count({ where: { action: "event.retried", entityId: event.id } })).toBe(1);
    expect((await call(eventRetryRoute, { method: "POST", params: { id: event.id } })).status).toBe(409);
  });
});
