import { randomInt, randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => {
  // WhatsApp on, live mode, with the provider replaced: nothing leaves the test.
  Object.assign(process.env, {
    WHATSAPP_ENABLED: "true",
    WHATSAPP_MODE: "live",
    WHATSAPP_ACCESS_TOKEN: "test-access-token-not-real",
    WHATSAPP_PHONE_NUMBER_ID: "1111",
    WHATSAPP_BUSINESS_ACCOUNT_ID: "2222",
    WHATSAPP_APP_SECRET: "test-app-secret-for-signatures",
    WHATSAPP_VERIFY_TOKEN: "test-verify-token-123456",
    WHATSAPP_BUSINESS_NUMBER: "+2348000000001",
  });
  return { customer: null, admin: null } as SessionState;
});
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as approveRoute } from "@/app/api/v1/admin/management-alerts/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/v1/admin/management-alerts/[id]/reject/route";
import { GET as alertsGet } from "@/app/api/v1/admin/management-alerts/route";
import { POST as codeRoute } from "@/app/api/v1/admin/management-recipients/[id]/code/route";
import { DELETE as recipientDelete, PATCH as recipientPatch } from "@/app/api/v1/admin/management-recipients/[id]/route";
import { GET as recipientsGet, POST as recipientsPost } from "@/app/api/v1/admin/management-recipients/route";
import { GET as healthGet } from "@/app/api/v1/admin/operations/health/route";
import { GET as operationsGet } from "@/app/api/v1/admin/operations/route";
import { POST as escalateRoute } from "@/app/api/v1/admin/registrations/[id]/management-alerts/route";
import { POST as webhookPost } from "@/app/api/webhooks/whatsapp/route";
import type { ManagementAlertType } from "@/generated/prisma/client";
import { setDocumentStorage } from "@/lib/storage";
import type { WhatsAppProvider } from "@/lib/whatsapp/provider";
import { setWhatsAppProvider } from "@/lib/whatsapp/provider";
import { signMetaBody } from "@/lib/whatsapp/signature";
import { assignApplication } from "@/modules/assignments/assignment.service";
import { processDueEvents } from "@/modules/events/handlers";
import { runFollowUps } from "@/modules/follow-ups/engine";
import { raiseAlert } from "@/modules/management/alerts.service";
import { alertView, confirmCodeView, recipientSaved, recipientView } from "@/modules/management/contracts";
import { runManagement, summaryPeriod } from "@/modules/management/summary.service";
import { healthView, operationsView } from "@/modules/operations/contracts";
import { recordJobRun } from "@/modules/operations/jobs";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";
import { processWhatsAppOutbox } from "@/modules/whatsapp/outbox.service";
import { processWebhookEvents } from "@/modules/whatsapp/webhook.service";

import { call, createStaff, stageFixtureUploads } from "../../support/api";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const SECRET = "test-app-secret-for-signatures";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Staff = NonNullable<SessionState["admin"]>;
const asStaff = (admin: Staff) => {
  session.customer = null;
  session.admin = admin;
};

// ─── A provider that records what it is asked to send ────────────────────────

type Sent = { to: string; kind: "text" | "template"; body?: string; template?: string; params?: string[] };
const sent: Sent[] = [];
let counter = 0;
const accept = (entry: Sent) => {
  sent.push(entry);
  return { providerMessageId: `wamid.out.${++counter}.${randomUUID()}` };
};
const fake: WhatsAppProvider = {
  sendText: async (to, body) => accept({ to, kind: "text", body }),
  sendTemplate: async (to, template) => accept({ to, kind: "template", template: template.name, params: template.params }),
  sendMedia: async () => {
    throw new Error("no media in these tests");
  },
  fetchMedia: async () => {
    throw new Error("no media in these tests");
  },
  listTemplates: async () => [],
  createTemplate: async (template) => ({ id: `remote-${template.name}`, status: "PENDING", category: template.category }),
  subscribeWebhooks: async () => ({ apps: ["SME GEAR"] }),
};

let superAdmin: Staff;
let admin: Staff;
let reviewer: Staff;

beforeAll(async () => {
  setDocumentStorage(createMemoryStorage().storage);
  setWhatsAppProvider(fake);
  superAdmin = await createStaff(t.prisma, "SUPER_ADMIN");
  admin = await createStaff(t.prisma, "ADMIN");
  reviewer = await createStaff(t.prisma, "REVIEWER");
  // The default templates, approved by Meta.
  await t.prisma.whatsAppTemplate.updateMany({ where: { status: "DRAFT", name: { startsWith: "smegear_" } }, data: { status: "ACTIVE" } });
});
beforeEach(async () => {
  // Each test registers its own recipients.
  await t.prisma.managementRecipient.deleteMany();
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

const randomPhone = () => `23480${String(randomInt(10_000_000, 99_999_999))}`;
const seconds = (at = Date.now()) => String(Math.floor(at / 1000));

async function post(payload: unknown) {
  const body = JSON.stringify(payload);
  return call(webhookPost, { method: "POST", path: "/api/webhooks/whatsapp", body, headers: { "content-type": "application/json", "x-hub-signature-256": signMetaBody(body, SECRET) }, sameOrigin: false });
}
/** A text message from a number to the business number, handled as the cron would. */
async function whatsappFrom(from: string, body: string) {
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "2222",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "2348000000001", phone_number_id: "1111" },
              contacts: [{ wa_id: from, profile: { name: "Manager" } }],
              messages: [{ from, id: `wamid.in.${randomUUID()}`, timestamp: seconds(), type: "text", text: { body } }],
            },
          },
        ],
      },
    ],
  };
  expect((await post(payload)).status).toBe(200);
  await processWebhookEvents();
  await processWhatsAppOutbox();
}

type RecipientBody = { name?: string; email?: string | null; phone?: string | null; alerts?: ManagementAlertType[]; immediate?: boolean; summary?: "NONE" | "DAILY" | "WEEKLY"; summaryHour?: number };
async function addRecipient(body: RecipientBody = {}) {
  asStaff(superAdmin);
  const response = await call(recipientsPost, {
    method: "POST",
    path: "/api/v1/admin/management-recipients",
    json: { name: "Folake Adeyemi", alerts: ["ESCALATED", "UNASSIGNED", "STAFF_ESCALATION", "DELIVERY_FAILURES"], immediate: true, summary: "NONE", summaryHour: 8, ...body },
  });
  expect(response.status).toBe(201);
  return response.body!.data as { recipient: { id: string; whatsapp: string; phone: string | null }; code: { code: string; message: string; url: string | null } | null };
}
/** A recipient whose WhatsApp number is confirmed from that number. */
async function confirmedRecipient(body: RecipientBody = {}) {
  const phone = randomPhone();
  const saved = await addRecipient({ phone: `+${phone}`, email: uniqueEmail("mgmt"), ...body });
  await whatsappFrom(phone, saved.code!.message);
  return { ...saved, phone };
}

async function submitted() {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("mg"), passwordHash: "x", fullName: "Ngozi Eze", emailVerifiedAt: new Date() } });
  const actor: RegistrationActor = { type: "USER", id: user.id };
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { userId: user.id }, uploads);
  const draft = await createDraft(actor, { serviceSlug: "cac-business-name" });
  if (!draft.ok) throw new Error(draft.reason);
  const done = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!done.ok) throw new Error(done.reason);
  await processDueEvents();
  return { id: draft.applicationId, reference: draft.reference, version: done.version, user };
}

const alertsFor = (applicationId: string) => t.prisma.managementAlert.findMany({ where: { applicationId }, orderBy: { createdAt: "asc" } });
const emailsTo = (to: string, template = "management.alert") => t.prisma.emailOutbox.findMany({ where: { toEmail: to.toLowerCase(), template } });
const sentTo = (phone: string) => sent.filter((s) => s.to === phone);

// ─── Recipients ──────────────────────────────────────────────────────────────

describe("management recipients", () => {
  it("only super admins manage recipients; a number gets a code and the list masks it", async () => {
    for (const staff of [admin, reviewer]) {
      asStaff(staff);
      expect((await call(recipientsGet, { path: "/api/v1/admin/management-recipients" })).status).toBe(403);
      expect((await call(recipientsPost, { method: "POST", path: "/api/v1/admin/management-recipients", json: { name: "X Y", email: "x@example.com", alerts: [], immediate: true, summary: "NONE", summaryHour: 8 } })).status).toBe(403);
    }

    const saved = await addRecipient({ phone: "0803 123 4567", email: "Folake@Example.com" });
    expect(recipientSaved.safeParse(saved).success).toBe(true);
    expect(saved.recipient).toMatchObject({ whatsapp: "waiting_for_code", phone: expect.stringContaining("•••") });
    expect(saved.recipient.phone).not.toContain("123 4567");
    expect(saved.code!.message).toMatch(/^Confirm SME GEAR management alerts: [A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(saved.code!.url).toContain("https://wa.me/2348000000001?text=");

    // Stored encrypted, the email lower-cased; the audit log never holds the full number.
    const row = await t.prisma.managementRecipient.findUniqueOrThrow({ where: { id: saved.recipient.id } });
    expect(row.phone).not.toContain("8031234567");
    expect(row.email).toBe("folake@example.com");
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { entityId: saved.recipient.id, action: "management_recipient.created" } });
    expect(JSON.stringify(audit)).not.toContain("8031234567");

    const list = await call(recipientsGet, { path: "/api/v1/admin/management-recipients" });
    expect(list.body!.data).toHaveLength(1);
    expect(recipientView.safeParse(list.body!.data[0]).success).toBe(true);
  });

  it("refuses a duplicate number, a bad number and a recipient with no way to reach them", async () => {
    const first = await addRecipient({ phone: "+2348039998888" });
    asStaff(superAdmin);
    const base = { name: "Bayo Ojo", alerts: ["ESCALATED"], immediate: true, summary: "NONE", summaryHour: 8 };
    const duplicate = await call(recipientsPost, { method: "POST", path: "/api/v1/admin/management-recipients", json: { ...base, phone: "08039998888" } });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "PHONE_TAKEN" } });
    expect((await call(recipientsPost, { method: "POST", path: "/api/v1/admin/management-recipients", json: { ...base, phone: "12" } })).status).toBe(422);
    expect((await call(recipientsPost, { method: "POST", path: "/api/v1/admin/management-recipients", json: base })).status).toBe(422);
    // Removing the only channel is refused too.
    const cleared = await call(recipientPatch, { method: "PATCH", path: "/x", params: { id: first.recipient.id }, json: { phone: null } });
    expect(cleared.status).toBe(422);
  });

  it("confirms a number only when the code comes from that number, once", async () => {
    const phone = randomPhone();
    const saved = await addRecipient({ phone: `+${phone}` });
    const other = randomPhone();

    // The right code from another phone does nothing (and the code still works afterwards).
    await whatsappFrom(other, saved.code!.message);
    expect(sentTo(other).at(-1)?.body).toContain("expired or is not for this number");
    expect((await t.prisma.managementRecipient.findUniqueOrThrow({ where: { id: saved.recipient.id } })).phoneVerifiedAt).toBeNull();

    await whatsappFrom(phone, saved.code!.message.toLowerCase());
    expect(sentTo(phone).at(-1)?.body).toContain("will now receive SME GEAR management alerts");
    const row = await t.prisma.managementRecipient.findUniqueOrThrow({ where: { id: saved.recipient.id } });
    expect(row).toMatchObject({ phoneVerifiedAt: expect.any(Date), codeHash: null, contactId: expect.any(String) });
    // No customer account is linked by confirming a management number.
    expect((await t.prisma.whatsAppContact.findUniqueOrThrow({ where: { id: row.contactId! } })).userId).toBeNull();

    // Used once: sending it again is refused.
    await whatsappFrom(phone, saved.code!.message);
    expect(sentTo(phone).at(-1)?.body).toContain("expired or is not for this number");

    asStaff(superAdmin);
    expect((await call(recipientsGet, { path: "/api/v1/admin/management-recipients" })).body!.data[0].whatsapp).toBe("confirmed");
  });

  it("a new number starts unconfirmed with a new code; a fresh code can be issued; removing works", async () => {
    const { recipient, phone } = await confirmedRecipient();
    asStaff(superAdmin);
    const same = await call(recipientPatch, { method: "PATCH", path: "/x", params: { id: recipient.id }, json: { phone: `+${phone}`, name: "Folake A." } });
    expect(same.body!.data).toMatchObject({ recipient: { whatsapp: "confirmed", name: "Folake A." }, code: null });

    const changed = await call(recipientPatch, { method: "PATCH", path: "/x", params: { id: recipient.id }, json: { phone: `+${randomPhone()}` } });
    expect(changed.status).toBe(200);
    expect(changed.body!.data.recipient.whatsapp).toBe("waiting_for_code");
    expect(changed.body!.data.code.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const renewed = await call(codeRoute, { method: "POST", path: "/x", params: { id: recipient.id } });
    expect(renewed.status).toBe(200);
    expect(confirmCodeView.safeParse(renewed.body!.data).success).toBe(true);
    expect(renewed.body!.data.code).not.toBe(changed.body!.data.code.code);

    const emailOnly = await addRecipient({ email: uniqueEmail("mgmt") });
    asStaff(superAdmin);
    expect((await call(codeRoute, { method: "POST", path: "/x", params: { id: emailOnly.recipient.id } })).status).toBe(409);

    expect((await call(recipientDelete, { method: "DELETE", path: "/x", params: { id: recipient.id } })).status).toBe(200);
    expect((await call(recipientDelete, { method: "DELETE", path: "/x", params: { id: recipient.id } })).status).toBe(404);
  });

  it("STOP from a management number stops its alerts; the code again turns them back on", async () => {
    const r = await confirmedRecipient({ alerts: ["DELIVERY_FAILURES"] });
    await whatsappFrom(r.phone, "STOP");
    asStaff(superAdmin);
    expect((await call(recipientsGet, { path: "/api/v1/admin/management-recipients" })).body!.data[0].whatsapp).toBe("stopped");

    const before = sentTo(r.phone).length;
    await raiseAlert({ type: "DELIVERY_FAILURES", reason: "Test of a stopped number.", dedupeKey: `test:${randomUUID()}` });
    await processWhatsAppOutbox();
    expect(sentTo(r.phone)).toHaveLength(before);

    await whatsappFrom(r.phone, "START");
    asStaff(superAdmin);
    expect((await call(recipientsGet, { path: "/api/v1/admin/management-recipients" })).body!.data[0].whatsapp).toBe("confirmed");
    await raiseAlert({ type: "DELIVERY_FAILURES", reason: "Test after START.", dedupeKey: `test:${randomUUID()}` });
    await processWhatsAppOutbox();
    expect(sentTo(r.phone).at(-1)).toMatchObject({ kind: "template", template: "smegear_management_alert" });
  });
});

// ─── Automatic alerts ────────────────────────────────────────────────────────

describe("automatic alerts", () => {
  it("an unassigned application that escalates to admins alerts management once, by email and confirmed WhatsApp", async () => {
    const confirmed = await confirmedRecipient();
    const unconfirmed = await addRecipient({ phone: `+${randomPhone()}`, email: uniqueEmail("mgmt") });
    const notInterested = await addRecipient({ email: uniqueEmail("mgmt"), alerts: ["COMPLETED"] });
    const app = await submitted();

    await runFollowUps({ now: new Date(Date.now() + 10 * DAY), limit: 500 });
    await runFollowUps({ now: new Date(Date.now() + 20 * DAY), limit: 500 });
    const alerts = await alertsFor(app.id);
    expect(alerts.filter((a) => a.type === "UNASSIGNED")).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ status: "SENT", recipients: 2 });

    const email = (await emailsTo((await t.prisma.managementRecipient.findUniqueOrThrow({ where: { id: confirmed.recipient.id } })).email!))[0]!;
    expect(email.payload).toMatchObject({ title: "Nobody responsible", reference: app.reference, staffName: "Nobody yet" });
    expect(await t.prisma.emailOutbox.count({ where: { template: "management.alert", dedupeKey: { startsWith: `mgmt:${alerts[0]!.id}:${unconfirmed.recipient.id}` } } })).toBe(1);
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: { startsWith: `mgmt:${alerts[0]!.id}:${notInterested.recipient.id}` } } })).toBe(0);

    await processWhatsAppOutbox();
    const messages = sentTo(confirmed.phone).filter((s) => s.template === "smegear_management_alert");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.params).toContain(app.reference);
    // The unconfirmed number never had anything queued.
    expect(await t.prisma.whatsAppMessage.count({ where: { purpose: "management.alert", dedupeKey: { startsWith: `mgmt:${alerts[0]!.id}:${unconfirmed.recipient.id}` } } })).toBe(0);
  });

  it("routine events alert only when someone wants them; reasons never carry long numbers", async () => {
    const quiet = await submitted();
    expect((await alertsFor(quiet.id)).filter((a) => a.type === "NEW_APPLICATION")).toHaveLength(0);

    const wants = await addRecipient({ email: uniqueEmail("mgmt"), alerts: ["NEW_APPLICATION", "COMPLETED"] });
    const app = await submitted();
    const raised = (await alertsFor(app.id)).filter((a) => a.type === "NEW_APPLICATION");
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ status: "SENT", recipients: 1 });
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: `mgmt:${raised[0]!.id}:${wants.recipient.id}:email` } })).toBe(1);

    const alert = await raiseAlert({ type: "COMPLETED", reason: "Customer NIN 12345678901 confirmed.", dedupeKey: `test:${randomUUID()}` });
    const stored = await t.prisma.managementAlert.findUniqueOrThrow({ where: { id: alert!.id } });
    expect(stored.reason).not.toContain("12345678901");
    expect(stored.reason).toContain("[number removed]");
  });

  it("with no one to tell, an alert is recorded as having no recipients", async () => {
    const alert = await raiseAlert({ type: "ESCALATED", reason: "Nobody listening.", dedupeKey: `test:${randomUUID()}` });
    expect(await t.prisma.managementAlert.findUniqueOrThrow({ where: { id: alert!.id } })).toMatchObject({ status: "NO_RECIPIENTS", recipients: 0, sentAt: null });
  });
});

// ─── Staff escalations, with approval ────────────────────────────────────────

describe("escalations to management", () => {
  it("wait for someone else's approval; rejected ones are never sent, approved ones are, once", async () => {
    const r = await confirmedRecipient({ alerts: ["STAFF_ESCALATION"] });
    const app = await submitted();

    asStaff(reviewer);
    const sensitive = await call(escalateRoute, { method: "POST", path: "/x", params: { id: app.id }, json: { reason: "Customer BVN 22334455667 does not match the name." } });
    expect(sensitive.status).toBe(422);
    const tooShort = await call(escalateRoute, { method: "POST", path: "/x", params: { id: app.id }, json: { reason: "help" } });
    expect(tooShort.status).toBe(422);

    const first = await call(escalateRoute, { method: "POST", path: "/x", params: { id: app.id }, json: { reason: "The registry has not responded for three weeks; please call them." } });
    expect(first).toMatchObject({ status: 201, body: { data: { status: "PENDING_APPROVAL" } } });
    const second = await call(escalateRoute, { method: "POST", path: "/x", params: { id: app.id }, json: { reason: "A second escalation that will be rejected by an approver." } });
    const firstId = first.body!.data.id as string;
    const secondId = second.body!.data.id as string;
    // Nothing sent before approval; approvers are told.
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: { startsWith: `mgmt:${firstId}:` } } })).toBe(0);
    expect(await t.prisma.notification.count({ where: { adminId: admin.adminId, type: "staff.approval_needed", applicationId: app.id } })).toBe(2);
    expect(await t.prisma.notification.count({ where: { adminId: reviewer.adminId, type: "staff.approval_needed" } })).toBe(0);

    // The reviewer cannot see or decide alerts.
    expect((await call(alertsGet, { path: "/api/v1/admin/management-alerts" })).status).toBe(403);
    expect((await call(approveRoute, { method: "POST", path: "/x", params: { id: firstId }, json: {} })).status).toBe(403);

    // Rejected: never sent.
    asStaff(admin);
    const rejected = await call(rejectRoute, { method: "POST", path: "/x", params: { id: secondId }, json: { note: "Handled by phone." } });
    expect(rejected).toMatchObject({ status: 200, body: { data: { status: "REJECTED" } } });
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: { startsWith: `mgmt:${secondId}:` } } })).toBe(0);

    const approved = await call(approveRoute, { method: "POST", path: "/x", params: { id: firstId }, json: {} });
    expect(approved).toMatchObject({ status: 200, body: { data: { status: "SENT" } } });
    expect((await call(approveRoute, { method: "POST", path: "/x", params: { id: firstId }, json: {} })).body).toMatchObject({ code: "ALREADY_DECIDED" });
    expect((await call(rejectRoute, { method: "POST", path: "/x", params: { id: firstId }, json: {} })).status).toBe(409);
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: `mgmt:${firstId}:${r.recipient.id}:email` } })).toBe(1);
    await processWhatsAppOutbox();
    expect(sentTo(r.phone).filter((s) => s.template === "smegear_management_alert")).toHaveLength(1);

    // The author hears the outcome of each.
    expect(await t.prisma.notification.count({ where: { adminId: reviewer.adminId, type: "staff.approval_decided", applicationId: app.id } })).toBe(2);
    expect(await t.prisma.auditLog.count({ where: { entityId: { in: [firstId, secondId] }, action: { in: ["management_alert.requested", "management_alert.approved", "management_alert.rejected"] } } })).toBe(4);

    const list = await call(alertsGet, { path: "/api/v1/admin/management-alerts?pageSize=100" });
    const item = list.body!.data.find((a: { id: string }) => a.id === firstId);
    expect(alertView.safeParse(item).success).toBe(true);
    expect(item).toMatchObject({ status: "SENT", reference: app.reference, recipients: 1, createdByMe: false });
  });

  it("nobody approves their own escalation", async () => {
    const app = await submitted();
    asStaff(admin);
    const mine = await call(escalateRoute, { method: "POST", path: "/x", params: { id: app.id }, json: { reason: "I would like management to look at this one." } });
    const id = mine.body!.data.id as string;
    expect((await call(approveRoute, { method: "POST", path: "/x", params: { id }, json: {} })).body).toMatchObject({ code: "OWN_ESCALATION" });
    const pending = await call(alertsGet, { path: "/api/v1/admin/management-alerts?view=pending&pageSize=100" });
    expect(pending.body!.data.find((a: { id: string }) => a.id === id)).toMatchObject({ createdByMe: true, status: "PENDING_APPROVAL" });

    asStaff(superAdmin);
    expect((await call(approveRoute, { method: "POST", path: "/x", params: { id }, json: { note: "Fine." } })).status).toBe(200);
    expect((await call(escalateRoute, { method: "POST", path: "/x", params: { id: randomUUID() }, json: { reason: "No such application exists at all." } })).status).toBe(404);
  });
});

// ─── Summaries and the delivery check ────────────────────────────────────────

describe("summaries", () => {
  it("works out daily and weekly periods in Lagos time", () => {
    // Wednesday 2026-12-23 10:00 Lagos.
    const now = new Date("2026-12-23T09:00:00Z");
    expect(summaryPeriod("NONE", 8, now)).toBeNull();
    expect(summaryPeriod("DAILY", 8, now)).toMatchObject({ key: "2026-12-23", dueAt: new Date("2026-12-23T07:00:00Z"), label: "Tuesday 22 December" });
    expect(summaryPeriod("WEEKLY", 8, now)).toMatchObject({ key: "week-of-2026-12-21", dueAt: new Date("2026-12-21T07:00:00Z"), from: new Date("2026-12-14T07:00:00Z") });
    // Just after midnight Lagos is already the next day.
    expect(summaryPeriod("DAILY", 0, new Date("2026-12-23T23:30:00Z"))!.key).toBe("2026-12-24");
  });

  it("goes once per period, to email and a confirmed number, and not before it is due", async () => {
    const r = await confirmedRecipient({ summary: "DAILY", summaryHour: 8, alerts: [] });
    const email = (await t.prisma.managementRecipient.findUniqueOrThrow({ where: { id: r.recipient.id } })).email!;
    const tomorrow = new Date(Date.now() + DAY);
    const day = summaryPeriod("DAILY", 8, tomorrow)!;

    await runManagement({ now: new Date(day.dueAt.getTime() - 60_000) });
    expect(await emailsTo(email, "management.summary")).toHaveLength(0);

    const due = new Date(day.dueAt.getTime() + 60_000);
    expect((await runManagement({ now: due })).summaries).toBe(1);
    expect((await runManagement({ now: new Date(due.getTime() + HOUR) })).summaries).toBe(0);
    const emails = await emailsTo(email, "management.summary");
    expect(emails).toHaveLength(1);
    expect(emails[0]!.payload).toMatchObject({ period: day.label, counts: expect.arrayContaining([expect.objectContaining({ label: "New applications" })]) });
    await processWhatsAppOutbox();
    expect(sentTo(r.phone).filter((s) => s.template === "smegear_management_summary")).toHaveLength(1);

    // The next day's goes the next day.
    expect((await runManagement({ now: new Date(due.getTime() + DAY) })).summaries).toBe(1);
  });

  it("raises one delivery-failure alert a day once enough deliveries failed", async () => {
    const r = await addRecipient({ email: uniqueEmail("mgmt"), alerts: ["DELIVERY_FAILURES"] });
    const now = new Date();
    await t.prisma.emailOutbox.createMany({
      data: [1, 2, 3].map((n) => ({ template: "application.submitted", toEmail: uniqueEmail("dead"), dedupeKey: `dead:${randomUUID()}:${n}`, payload: {}, status: "DEAD" as const })),
    });
    const first = await runManagement({ now });
    const again = await runManagement({ now: new Date(now.getTime() + 5 * 60_000) });
    expect(first.deliveryAlert && again.deliveryAlert).toBe(true);
    const alerts = await t.prisma.managementAlert.findMany({ where: { type: "DELIVERY_FAILURES", dedupeKey: { startsWith: "delivery:" } } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.reason).toMatch(/3 emails to applicants failed/);
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: `mgmt:${alerts[0]!.id}:${r.recipient.id}:email` } })).toBe(1);
    // Failed management emails do not count towards the next check.
    await t.prisma.emailOutbox.updateMany({ where: { dedupeKey: { startsWith: "dead:" } }, data: { status: "SENT" } });
  });
});

// ─── The operations report ───────────────────────────────────────────────────

describe("operations report", () => {
  it("needs analytics access and reports applications, staff and follow-ups with filters", async () => {
    asStaff(reviewer);
    expect((await call(operationsGet, { path: "/api/v1/admin/operations" })).status).toBe(403);
    expect((await call(healthGet, { path: "/api/v1/admin/operations/health" })).status).toBe(403);

    const app = await submitted();
    const assigned = await assignApplication({ adminId: superAdmin.adminId }, { applicationId: app.id, adminId: reviewer.adminId });
    expect(assigned.ok).toBe(true);
    await processDueEvents();
    const reviewing = await transitionApplication({ adminId: superAdmin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!reviewing.ok) throw new Error(reviewing.reason);
    await processDueEvents();

    asStaff(admin);
    const report = await call(operationsGet, { path: "/api/v1/admin/operations" });
    expect(report.status).toBe(200);
    expect(operationsView.safeParse(report.body!.data).success).toBe(true);
    const data = report.body!.data;
    expect(data.applications.submitted).toBeGreaterThanOrEqual(1);
    expect(data.applications.byService).toEqual(expect.arrayContaining([expect.objectContaining({ name: expect.any(String), count: expect.any(Number) })]));
    const row = data.staff.find((s: { id: string }) => s.id === reviewer.adminId);
    expect(row).toMatchObject({ openAssigned: 1 });

    // Filtered to the reviewer, only their applications count.
    const mine = await call(operationsGet, { path: `/api/v1/admin/operations?staffId=${reviewer.adminId}` });
    expect(mine.body!.data.applications.submitted).toBe(1);
    expect(mine.body!.data.staff.map((s: { id: string }) => s.id)).toEqual([reviewer.adminId]);

    // A range in the past has no submissions; a reversed or too-long range is refused.
    expect((await call(operationsGet, { path: "/api/v1/admin/operations?from=2020-01-01&to=2020-01-31" })).body!.data.applications.submitted).toBe(0);
    expect((await call(operationsGet, { path: "/api/v1/admin/operations?from=2026-02-01&to=2026-01-01" })).status).toBe(422);
    expect((await call(operationsGet, { path: "/api/v1/admin/operations?from=2020-01-01&to=2026-01-01" })).status).toBe(422);
    expect((await call(operationsGet, { path: "/api/v1/admin/operations?status=NOPE" })).status).toBe(422);
  });

  it("health shows each scheduled job's last run and whether it failed", async () => {
    await recordJobRun("purge-expired", async () => "ok");
    await expect(
      recordJobRun("cleanup-uploads", async () => {
        throw new TypeError("storage down");
      }),
    ).rejects.toThrow("storage down");

    asStaff(admin);
    const health = await call(healthGet, { path: "/api/v1/admin/operations/health" });
    expect(health.status).toBe(200);
    expect(healthView.safeParse(health.body!.data).success).toBe(true);
    const jobs = Object.fromEntries(health.body!.data.jobs.map((j: { name: string }) => [j.name, j]));
    expect(jobs["purge-expired"]).toMatchObject({ ok: true, error: null, stale: false });
    // Only the error's class is kept, never its message.
    expect(jobs["cleanup-uploads"]).toMatchObject({ ok: false, error: "TypeError", stale: false });
    expect(jobs["process-outbox"]).toMatchObject({ stale: true, ok: null });
    expect(health.body!.data.whatsapp.configured).toBe(true);
  });
});
