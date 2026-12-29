import { randomInt, randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => {
  // WhatsApp on, live mode: the provider is replaced per test, or Meta's API is stubbed at fetch.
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

import { POST as staffMessagesPost } from "@/app/api/v1/admin/conversations/[id]/messages/route";
import { GET as adminConversationGet } from "@/app/api/v1/admin/conversations/[id]/route";
import { PUT as notificationRulesPut } from "@/app/api/v1/admin/notification-rules/route";
import { POST as retryRoute } from "@/app/api/v1/admin/whatsapp/messages/[id]/retry/route";
import { GET as deliveriesRoute } from "@/app/api/v1/admin/whatsapp/messages/route";
import { GET as statusRoute } from "@/app/api/v1/admin/whatsapp/status/route";
import { POST as activateRoute } from "@/app/api/v1/admin/whatsapp/templates/[id]/activate/route";
import { PUT as templatePut } from "@/app/api/v1/admin/whatsapp/templates/[id]/route";
import { POST as submitRoute } from "@/app/api/v1/admin/whatsapp/templates/[id]/submit/route";
import { GET as templatesGet, POST as templatesPost } from "@/app/api/v1/admin/whatsapp/templates/route";
import { POST as subscribeRoute } from "@/app/api/v1/admin/whatsapp/subscribe/route";
import { POST as syncRoute } from "@/app/api/v1/admin/whatsapp/templates/sync/route";
import { POST as testRoute } from "@/app/api/v1/admin/whatsapp/test/route";
import { POST as dismissRoute } from "@/app/api/v1/admin/whatsapp/unmatched/[id]/dismiss/route";
import { POST as linkUnmatchedRoute } from "@/app/api/v1/admin/whatsapp/unmatched/[id]/link/route";
import { GET as unmatchedRoute } from "@/app/api/v1/admin/whatsapp/unmatched/route";
import { POST as linkRoute } from "@/app/api/v1/me/whatsapp/link/route";
import { DELETE as disconnectRoute, GET as myWhatsAppRoute } from "@/app/api/v1/me/whatsapp/route";
import { GET as customerMessagesGet, POST as customerMessagesPost } from "@/app/api/v1/registrations/[id]/messages/route";
import { GET as webhookGet, POST as webhookPost } from "@/app/api/webhooks/whatsapp/route";
import { setDocumentStorage } from "@/lib/storage";
import type { ProviderTemplate, WhatsAppProvider } from "@/lib/whatsapp/provider";
import { setWhatsAppProvider, WhatsAppProviderError } from "@/lib/whatsapp/provider";
import { signMetaBody } from "@/lib/whatsapp/signature";
import { processDueEvents } from "@/modules/events/handlers";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";
import { customerWhatsAppView, deliveryView, linkCodeView, templateView, unmatchedView, whatsappStatusView } from "@/modules/whatsapp/contracts";
import { processWhatsAppOutbox } from "@/modules/whatsapp/outbox.service";
import { processWebhookEvents } from "@/modules/whatsapp/webhook.service";

import { call, createApiKey, createStaff, stageFixtureUploads } from "../../support/api";
import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const SECRET = "test-app-secret-for-signatures";
const HOUR = 3_600_000;

type Staff = NonNullable<SessionState["admin"]>;
const asStaff = (admin: Staff) => {
  session.customer = null;
  session.admin = admin;
};
const asCustomer = (userId: string) => {
  session.admin = null;
  session.customer = { kind: "customer", userId, sessionId: `s-${userId}` };
};

// ─── A provider that records what it is asked to send ────────────────────────

type Sent = { to: string; kind: "text" | "template" | "media"; body?: string; template?: string; params?: string[]; link?: string };
const sent: Sent[] = [];
const remote: ProviderTemplate[] = [];
let nextFailure: WhatsAppProviderError | null = null;
let counter = 0;
const accept = (entry: Sent) => {
  if (nextFailure) {
    const failure = nextFailure;
    nextFailure = null;
    throw failure;
  }
  sent.push(entry);
  return { providerMessageId: `wamid.out.${++counter}.${randomUUID()}` };
};
const fake: WhatsAppProvider = {
  sendText: async (to, body) => accept({ to, kind: "text", body }),
  sendTemplate: async (to, template) => accept({ to, kind: "template", template: template.name, params: template.params }),
  sendMedia: async (to, media) => accept({ to, kind: "media", body: media.caption, link: media.link }),
  fetchMedia: async () => ({ data: SAMPLE_FILES.pdf, mime: "application/pdf" }),
  listTemplates: async () => remote,
  createTemplate: async (template) => ({ id: `remote-${template.name}`, status: "PENDING", category: template.category }),
  subscribeWebhooks: async () => ({ apps: ["SME GEAR"] }),
};

beforeAll(() => {
  setDocumentStorage(createMemoryStorage().storage);
  setWhatsAppProvider(fake);
});
afterEach(() => {
  setWhatsAppProvider(fake);
  vi.unstubAllGlobals();
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

const randomPhone = () => `23480${String(randomInt(10_000_000, 99_999_999))}`;
const seconds = (at = Date.now()) => String(Math.floor(at / 1000));

function delivery(value: object) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "2222", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "2348000000001", phone_number_id: "1111" }, ...value } }] }],
  };
}
const text = (from: string, body: string, extra: object = {}) => ({ from, id: `wamid.in.${randomUUID()}`, timestamp: seconds(), type: "text", text: { body }, ...extra });

async function post(payload: unknown, secret = SECRET) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  return call(webhookPost, {
    method: "POST",
    path: "/api/webhooks/whatsapp",
    body,
    headers: { "content-type": "application/json", "x-hub-signature-256": signMetaBody(body, secret) },
    sameOrigin: false,
  });
}

/** Delivers messages from Meta and handles them, as the after-response work and cron do. */
async function receive(messages: object[], name = "Amina") {
  const from = (messages[0] as { from: string }).from;
  const response = await post(delivery({ contacts: [{ wa_id: from, profile: { name } }], messages }));
  expect(response.status).toBe(200);
  await processWebhookEvents();
}
async function statuses(items: object[]) {
  expect((await post(delivery({ statuses: items }))).status).toBe(200);
  await processWebhookEvents();
}
const sendAll = async (now?: Date) => processWhatsAppOutbox(now ? { now } : {});

async function submitted() {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("wa"), passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: new Date() } });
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

/** A customer with a submitted application who connected WhatsApp with a code. */
async function connected() {
  const app = await submitted();
  const phone = randomPhone();
  asCustomer(app.user.id);
  const link = await call(linkRoute, { method: "POST" });
  expect(link.status).toBe(201);
  await receive([text(phone, link.body!.data.message)]);
  await sendAll();
  return { ...app, phone };
}

const conversationOf = async (applicationId: string) => (await t.prisma.conversation.findUniqueOrThrow({ where: { applicationId } })).id;
const activateDefaults = () => t.prisma.whatsAppTemplate.updateMany({ where: { status: "DRAFT", name: { startsWith: "smegear_" } }, data: { status: "ACTIVE" } });

// ─── Webhook ─────────────────────────────────────────────────────────────────

describe("webhook", () => {
  it("answers Meta's subscription check only with the verify token", async () => {
    const check = (token: string) =>
      webhookGet(new Request(`http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=987654`));
    const ok = await check("test-verify-token-123456");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("987654");
    expect((await check("wrong-token-000000000")).status).toBe(403);
  });

  it("refuses bad signatures and malformed payloads, and stores a repeated delivery once", async () => {
    const before = await t.prisma.whatsAppWebhookEvent.count();
    const payload = delivery({ statuses: [] });
    expect((await post(payload, "not-the-secret")).status).toBe(401);
    const unsigned = await call(webhookPost, { method: "POST", path: "/api/webhooks/whatsapp", json: payload, sameOrigin: false });
    expect(unsigned.status).toBe(401);
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ object: "page", entry: [] })).status).toBe(400);
    expect(await t.prisma.whatsAppWebhookEvent.count()).toBe(before);

    expect((await post(payload)).status).toBe(200);
    expect((await post(payload)).status).toBe(200);
    expect(await t.prisma.whatsAppWebhookEvent.count()).toBe(before + 1);
    await processWebhookEvents();
    expect(await t.prisma.whatsAppWebhookEvent.count({ where: { status: "DONE" } })).toBeGreaterThan(0);
  });

  it("keeps the raw delivery encrypted", async () => {
    const phone = randomPhone();
    await post(delivery({ messages: [text(phone, "A very private question")] }));
    const stored = await t.prisma.whatsAppWebhookEvent.findFirstOrThrow({ orderBy: { receivedAt: "desc" } });
    expect(stored.payload).not.toContain(phone);
    expect(stored.payload).not.toContain("private question");
    await processWebhookEvents();
  });
});

// ─── Connecting a number ─────────────────────────────────────────────────────

describe("connecting WhatsApp", () => {
  it("links a number only when the account's code is sent from it, and replies there", async () => {
    const app = await submitted();
    asCustomer(app.user.id);
    const before = await call(myWhatsAppRoute);
    expect(customerWhatsAppView.safeParse(before.body!.data).success).toBe(true);
    expect(before.body!.data).toMatchObject({ available: true, connected: false, phone: null });

    const link = await call(linkRoute, { method: "POST" });
    expect(linkCodeView.safeParse(link.body!.data).success).toBe(true);
    expect(link.body!.data.url).toMatch(/^https:\/\/wa\.me\/2348000000001\?text=/);
    const phone = randomPhone();

    // A wrong code links nothing; the sender is told.
    await receive([text(phone, "Connect my SME GEAR account: ABCD-EFGH")]);
    expect(await t.prisma.whatsAppContact.count({ where: { userId: app.user.id } })).toBe(0);
    await sendAll();
    expect(sent.at(-1)).toMatchObject({ to: phone, kind: "text", body: expect.stringContaining("expired or is not right") });

    await receive([text(phone, link.body!.data.message)]);
    const contact = await t.prisma.whatsAppContact.findUniqueOrThrow({ where: { userId: app.user.id } });
    expect(contact.verifiedAt).not.toBeNull();
    expect(contact.phone).not.toContain(phone);
    expect(await t.prisma.consentRecord.count({ where: { userId: app.user.id, purpose: "whatsapp_updates", withdrawnAt: null } })).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: "whatsapp.connected", actorId: app.user.id } })).toBe(1);
    await sendAll();
    expect(sent.at(-1)).toMatchObject({ to: phone, body: expect.stringContaining("now connected") });
    // The code message is not stored in any conversation.
    expect(await t.prisma.conversationMessage.count({ where: { conversation: { applicationId: app.id }, channel: "WHATSAPP" } })).toBe(0);

    const after = await call(myWhatsAppRoute);
    expect(after.body!.data).toMatchObject({ connected: true, phone: `+234 ${phone.slice(3, 6)} ••• ${phone.slice(-4)}` });

    // The same code cannot connect another number.
    const thief = randomPhone();
    await receive([text(thief, link.body!.data.message)]);
    expect((await t.prisma.whatsAppContact.findUniqueOrThrow({ where: { userId: app.user.id } })).id).toBe(contact.id);
  });

  it("disconnects: consent withdrawn, nothing more sent", async () => {
    const app = await connected();
    asCustomer(app.user.id);
    const result = await call(disconnectRoute, { method: "DELETE" });
    expect(result.status).toBe(200);
    expect(result.body!.data.connected).toBe(false);
    expect(await t.prisma.consentRecord.count({ where: { userId: app.user.id, purpose: "whatsapp_updates", withdrawnAt: null } })).toBe(0);
    await activateDefaults();
    asStaff(await createStaff(t.prisma, "ADMIN"));
    const review = await transitionApplication({ adminId: session.admin!.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    expect(review.ok).toBe(true);
    await processDueEvents();
    expect(await t.prisma.whatsAppMessage.count({ where: { applicationId: app.id, direction: "OUTBOUND" } })).toBe(0);
  });
});

// ─── Incoming messages ───────────────────────────────────────────────────────

describe("incoming messages", () => {
  it("files a connected customer's messages under their application, once, with files, and tells the assignee", async () => {
    const app = await connected();
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    await t.prisma.registrationApplication.update({ where: { id: app.id }, data: { assignedAdminId: officer.adminId } });

    const first = text(app.phone, "Is my logo needed?");
    const second = { from: app.phone, id: `wamid.in.${randomUUID()}`, timestamp: seconds(), type: "document", document: { id: "98765", filename: "id-card.pdf", mime_type: "application/pdf", caption: "My ID" } };
    const voice = { from: app.phone, id: `wamid.in.${randomUUID()}`, timestamp: seconds(), type: "audio", audio: { id: "55" } };
    await receive([first, second, voice]);
    // Meta delivers the first message again, inside a different payload.
    await receive([first]);

    const conversationId = await conversationOf(app.id);
    const messages = await t.prisma.conversationMessage.findMany({ where: { conversationId, channel: "WHATSAPP" }, include: { attachments: { include: { upload: true } } }, orderBy: { createdAt: "asc" } });
    expect(messages).toHaveLength(3);
    expect(messages.every((m) => m.authorType === "CUSTOMER" && m.authorUserId === app.user.id)).toBe(true);
    expect(messages[1]!.attachments[0]!.upload).toMatchObject({ status: "ATTACHED", detectedMime: "application/pdf", originalFilename: "id-card.pdf", applicationId: app.id });
    expect((await t.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).awaiting).toBe("STAFF");

    await processDueEvents();
    expect(await t.prisma.notification.count({ where: { adminId: officer.adminId, type: "staff.customer_message", applicationId: app.id } })).toBe(1);

    // Staff read the text through the API, including the note about the voice message.
    asStaff(officer);
    const view = await call(adminConversationGet, { params: { id: conversationId } });
    expect(view.body!.data.whatsapp).toMatchObject({ connected: true, optedOut: false });
    expect(view.body!.data.whatsapp.windowOpenUntil).not.toBeNull();
  });

  it("holds messages from unknown numbers for staff, who link or dismiss them", async () => {
    const app = await submitted();
    const stranger = randomPhone();
    await receive([text(stranger, "Hello, I applied last week")], "Stranger");
    await receive([text(randomPhone(), "Win a prize!!!")], "Spam");
    // Nothing reached any customer's conversation.
    expect(await t.prisma.conversationMessage.count({ where: { channel: "WHATSAPP", body: { contains: "applied last week" } } })).toBe(0);

    asStaff(await createStaff(t.prisma, "REGISTRATION_OFFICER"));
    expect((await call(unmatchedRoute)).status).toBe(403);
    const support = await createStaff(t.prisma, "SUPPORT");
    asStaff(support);
    const listed = await call(unmatchedRoute, { path: "/api/v1/admin/whatsapp/unmatched?pageSize=100" });
    expect(listed.status).toBe(200);
    for (const item of listed.body!.data) expect(unmatchedView.safeParse(item).success).toBe(true);
    const hello = listed.body!.data.find((m: { text: string }) => m.text === "Hello, I applied last week");
    const spam = listed.body!.data.find((m: { text: string }) => m.text === "Win a prize!!!");
    expect(hello).toMatchObject({ profileName: "Stranger", knownCustomer: false, from: expect.stringContaining("•••") });

    expect((await call(linkUnmatchedRoute, { method: "POST", params: { id: hello.id }, json: { reference: "SMG-NOPE" } })).status).toBe(422);
    const linked = await call(linkUnmatchedRoute, { method: "POST", params: { id: hello.id }, json: { reference: app.reference } });
    expect(linked.status).toBe(200);
    const message = await t.prisma.conversationMessage.findFirstOrThrow({ where: { conversationId: linked.body!.data.conversationId, channel: "WHATSAPP" } });
    // Filed as a staff-only note by whoever linked it, never as the applicant's own message: the
    // applicant's thread never shows a stranger's message filed under their reference.
    expect(message).toMatchObject({ authorType: "STAFF", authorAdminId: support.adminId, authorUserId: null, visibility: "INTERNAL", providerMessageId: null });
    asCustomer(app.user.id);
    const thread = await call(customerMessagesGet, { params: { id: app.id } });
    expect(thread.status).toBe(200);
    expect(thread.body!.data.messages.map((m: { id: string }) => m.id)).not.toContain(message.id);
    asStaff(support);
    expect(await t.prisma.auditLog.count({ where: { action: "whatsapp.message_linked", actorId: support.adminId } })).toBe(1);
    // Linking proves nothing about the number.
    expect(await t.prisma.whatsAppContact.count({ where: { userId: app.user.id } })).toBe(0);

    expect((await call(dismissRoute, { method: "POST", params: { id: spam.id } })).status).toBe(200);
    const after = await call(unmatchedRoute, { path: "/api/v1/admin/whatsapp/unmatched?pageSize=100" });
    expect(after.body!.data.map((m: { id: string }) => m.id)).not.toContain(spam.id);
    expect(after.body!.data.map((m: { id: string }) => m.id)).not.toContain(hello.id);
    expect((await t.prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: spam.id } })).content).toBeNull();
  });

  it("STOP turns WhatsApp off (one confirmation, nothing after) and START turns it back on", async () => {
    await activateDefaults();
    const app = await connected();
    await receive([text(app.phone, "A question first")]);
    const admin = await createStaff(t.prisma, "ADMIN");
    const before = sent.length;

    await receive([text(app.phone, "stop")]);
    const contact = await t.prisma.whatsAppContact.findUniqueOrThrow({ where: { userId: app.user.id } });
    expect(contact.optedOutAt).not.toBeNull();
    expect(await t.prisma.consentRecord.count({ where: { userId: app.user.id, purpose: "whatsapp_updates", withdrawnAt: null } })).toBe(0);
    await sendAll();
    expect(sent.slice(before)).toEqual([expect.objectContaining({ to: app.phone, body: expect.stringContaining("Reply START") })]);

    const review = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    await processDueEvents();
    await sendAll();
    expect(sent.length).toBe(before + 1);
    asStaff(admin);
    const refused = await call(staffMessagesPost, { method: "POST", params: { id: await conversationOf(app.id) }, json: { body: "Hello", whatsapp: true } });
    expect(refused.status).toBe(409);
    expect(refused.body!.message).toContain("turned WhatsApp messages off");
    // STOP is not stored as a message in the conversation.
    expect(await t.prisma.conversationMessage.count({ where: { conversationId: await conversationOf(app.id), channel: "WHATSAPP" } })).toBe(1);

    await receive([text(app.phone, "START")]);
    expect((await t.prisma.whatsAppContact.findUniqueOrThrow({ where: { id: contact.id } })).optedOutAt).toBeNull();
    await sendAll();
    expect(sent.at(-1)!.body).toContain("back on");
  });
});

// ─── Sending ─────────────────────────────────────────────────────────────────

describe("sending", () => {
  it("sends staff replies inside the 24-hour window and records delivery only from Meta's statuses", async () => {
    const app = await connected();
    await receive([text(app.phone, "When will it be done?")]);
    const conversationId = await conversationOf(app.id);
    asStaff(await createStaff(t.prisma, "ADMIN"));

    const reply = await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Within a week.", whatsapp: true } });
    expect(reply.status).toBe(201);
    expect(reply.body!.data).toMatchObject({ channel: "WHATSAPP", deliveryStatus: "QUEUED" });
    await sendAll();
    const row = await t.prisma.whatsAppMessage.findFirstOrThrow({ where: { conversationMessageId: reply.body!.data.id } });
    expect(row.status).toBe("ACCEPTED");
    expect(sent.at(-1)).toMatchObject({ to: app.phone, kind: "text", body: "Within a week." });
    expect((await t.prisma.conversationMessage.findUniqueOrThrow({ where: { id: reply.body!.data.id } })).deliveryStatus).toBe("ACCEPTED");

    // Out of order: "read" arrives before "sent" and "delivered"; the later ones change nothing.
    const at = Date.now();
    await statuses([{ id: row.providerMessageId, status: "read", timestamp: seconds(at + 3000), recipient_id: app.phone }]);
    await statuses([
      { id: row.providerMessageId, status: "sent", timestamp: seconds(at + 1000), recipient_id: app.phone },
      { id: row.providerMessageId, status: "delivered", timestamp: seconds(at + 2000), recipient_id: app.phone },
    ]);
    const after = await t.prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("READ");
    expect(after.readAt).not.toBeNull();
    expect(after.deliveredAt).not.toBeNull();
    expect((await t.prisma.conversationMessage.findUniqueOrThrow({ where: { id: reply.body!.data.id } })).deliveryStatus).toBe("READ");

    // The reply went on WhatsApp: no separate email or WhatsApp alert.
    await processDueEvents();
    expect(await t.prisma.emailOutbox.count({ where: { toEmail: app.user.email, template: "conversation.staff_replied" } })).toBe(0);
    expect(await t.prisma.whatsAppMessage.count({ where: { applicationId: app.id, purpose: "conversation.staff_replied" } })).toBe(0);
  });

  it("retries a status for a message it has not stored yet", async () => {
    await statuses([{ id: "wamid.not-yet-known", status: "delivered", timestamp: seconds() }]);
    const event = await t.prisma.whatsAppWebhookEvent.findFirstOrThrow({ orderBy: { receivedAt: "desc" } });
    expect(event).toMatchObject({ status: "FAILED", lastError: "UNKNOWN_MESSAGE" });
  });

  it("outside the window, refuses free text and sends the approved 'new message' template instead", async () => {
    await activateDefaults();
    const app = await connected();
    await receive([text(app.phone, "Hello")]);
    await t.prisma.whatsAppContact.update({ where: { userId: app.user.id }, data: { lastInboundAt: new Date(Date.now() - 25 * HOUR) } });
    const conversationId = await conversationOf(app.id);
    asStaff(await createStaff(t.prisma, "ADMIN"));

    const refused = await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Update", whatsapp: true } });
    expect(refused.status).toBe(409);
    expect(refused.body!.code).toBe("WHATSAPP_UNAVAILABLE");

    const portal = await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Update in the portal" } });
    expect(portal.status).toBe(201);
    await processDueEvents();
    await sendAll();
    expect(sent.at(-1)).toMatchObject({ to: app.phone, kind: "template", template: "smegear_new_message", params: ["Amina Bello", "CAC Business Name Registration", app.reference] });
  });

  it("sends application updates as templates, once, only while the rule is on and a template is active", async () => {
    await activateDefaults();
    const app = await connected();
    const admin = await createStaff(t.prisma, "ADMIN");
    const review = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    await processDueEvents();
    // Handling the event again queues nothing new.
    await t.prisma.domainEvent.updateMany({ where: { applicationId: app.id, type: "application.status_changed" }, data: { status: "PENDING" } });
    await processDueEvents();
    expect(await t.prisma.whatsAppMessage.count({ where: { applicationId: app.id, purpose: "application.under_review" } })).toBe(1);
    await sendAll();
    expect(sent.at(-1)).toMatchObject({ kind: "template", template: "smegear_under_review", params: ["Amina Bello", app.reference] });

    // Rule off: no WhatsApp (the email is unaffected).
    asStaff(admin);
    const off = await call(notificationRulesPut, {
      method: "PUT",
      json: { changes: [{ event: "application.action_required", audience: "APPLICANT", channel: "WHATSAPP", enabled: false }] },
    });
    expect(off.status).toBe(200);
    const action = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: review.version, to: "ACTION_REQUIRED", reason: "Upload a clearer ID." });
    if (!action.ok) throw new Error(action.reason);
    await processDueEvents();
    expect(await t.prisma.whatsAppMessage.count({ where: { applicationId: app.id, purpose: "application.action_required" } })).toBe(0);
    expect(await t.prisma.emailOutbox.count({ where: { toEmail: app.user.email, template: "application.action_required" } })).toBe(1);
    await t.prisma.notificationRule.deleteMany({});

    // No active template for the purpose: failed, visible, retryable.
    await t.prisma.whatsAppTemplate.updateMany({ where: { purpose: "application.approved" }, data: { status: "ARCHIVED" } });
    const other = await connected();
    const back = await transitionApplication({ adminId: admin.adminId }, { applicationId: other.id, version: other.version, to: "UNDER_REVIEW" });
    if (!back.ok) throw new Error(back.reason);
    const approved = await transitionApplication({ adminId: admin.adminId }, { applicationId: other.id, version: back.version, to: "APPROVED" });
    if (!approved.ok) throw new Error(approved.reason);
    await processDueEvents();
    await sendAll();
    expect(await t.prisma.whatsAppMessage.findFirstOrThrow({ where: { applicationId: other.id, purpose: "application.approved" } })).toMatchObject({ status: "FAILED", failureCode: "template_unavailable" });
  });

  it("never messages partner applicants on WhatsApp", async () => {
    await activateDefaults();
    const app = await connected();
    // Even with a connected number, an application that came from a partner is the partner's to talk about.
    const { clientId } = await createApiKey(t.prisma, ["REGISTRATIONS_READ"]);
    await t.prisma.registrationApplication.update({ where: { id: app.id }, data: { apiClientId: clientId } });
    const admin = await createStaff(t.prisma, "ADMIN");
    const review = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    await processDueEvents();
    expect(await t.prisma.whatsAppMessage.count({ where: { applicationId: app.id, direction: "OUTBOUND" } })).toBe(0);
  });

  it("keeps submissions working when WhatsApp is down: messages wait in the queue", async () => {
    await activateDefaults();
    const app = await connected();
    setWhatsAppProvider(null);
    const admin = await createStaff(t.prisma, "ADMIN");
    const review = await transitionApplication({ adminId: admin.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW" });
    expect(review.ok).toBe(true);
    await processDueEvents();
    expect(await sendAll()).toMatchObject({ skipped: "not_configured" });
    expect(await t.prisma.whatsAppMessage.findFirstOrThrow({ where: { applicationId: app.id, purpose: "application.under_review" } })).toMatchObject({ status: "QUEUED" });
    // Email is a separate queue and goes regardless.
    expect(await t.prisma.emailOutbox.count({ where: { toEmail: app.user.email, template: "application.status_changed" } })).toBe(1);
  });
});

// ─── Meta's API, stubbed at fetch ────────────────────────────────────────────

describe("Meta Cloud API adapter", () => {
  it("retries rate limits, outages and token errors; stops on bad numbers and on uncertain sends; never claims delivery", async () => {
    const app = await connected();
    await receive([text(app.phone, "Hi")]);
    const conversationId = await conversationOf(app.id);
    asStaff(await createStaff(t.prisma, "ADMIN"));
    const reply = await call(staffMessagesPost, { method: "POST", params: { id: conversationId }, json: { body: "Checking now.", whatsapp: true } });
    const row = () => t.prisma.whatsAppMessage.findFirstOrThrow({ where: { conversationMessageId: reply.body!.data.id } });
    const mirrored = async () => (await t.prisma.conversationMessage.findUniqueOrThrow({ where: { id: reply.body!.data.id } })).deliveryStatus;

    // Only this reply may reach the stub: messages earlier tests left queued would take its answers.
    const own = await row();
    await t.prisma.whatsAppMessage.updateMany({ where: { id: { not: own.id }, status: { in: ["QUEUED", "PROCESSING"] } }, data: { status: "CANCELLED" } });

    setWhatsAppProvider(undefined); // the real Meta adapter, from the environment
    const requests: { url: string; init: RequestInit }[] = [];
    const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const plan: (() => Response)[] = [
      () => respond(429, { error: { code: 130429, message: "Rate limit hit" } }),
      () => respond(500, { error: { code: 1, message: "Unknown" } }),
      () => respond(401, { error: { code: 190, message: "Invalid OAuth access token" } }),
    ];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return plan.shift()!();
    });

    const expected = ["rate_limited", "provider_unavailable", "auth_failed"];
    for (const [index, code] of expected.entries()) {
      await sendAll(new Date(Date.now() + (index + 1) * HOUR));
      expect(await row()).toMatchObject({ status: "QUEUED", failureCode: code, attempts: index + 1 });
    }
    expect(requests[0]!.url).toBe("https://graph.facebook.com/v26.0/1111/messages");
    expect((requests[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer test-access-token-not-real");
    expect(JSON.parse(requests[0]!.init.body as string)).toMatchObject({ messaging_product: "whatsapp", to: app.phone, type: "text", text: { body: "Checking now." } });

    // A timeout may mean Meta accepted it: never sent again on its own, staff decide.
    plan.push(() => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    await sendAll(new Date(Date.now() + 4 * HOUR));
    expect(await row()).toMatchObject({ status: "FAILED", failureCode: "timeout", attempts: 4 });
    expect(await mirrored()).toBe("FAILED");
    const sentSoFar = requests.length;
    await sendAll(new Date(Date.now() + 5 * HOUR));
    expect(requests).toHaveLength(sentSoFar);

    const admin = await createStaff(t.prisma, "ADMIN");
    asStaff(admin);
    const retry = async () => expect((await call(retryRoute, { method: "POST", params: { id: (await row()).id } })).status).toBe(200);

    // A success we cannot read is just as uncertain.
    await retry();
    plan.push(() => new Response("<html>ok</html>", { status: 200 }));
    await sendAll(new Date(Date.now() + 6 * HOUR));
    expect(await row()).toMatchObject({ status: "FAILED", failureCode: "unexpected_response" });

    // A number Meta cannot deliver to fails at once.
    await retry();
    plan.push(() => respond(400, { error: { code: 131026, message: "Message undeliverable" } }));
    await sendAll(new Date(Date.now() + 7 * HOUR));
    expect(await row()).toMatchObject({ status: "FAILED", failureCode: "undeliverable" });

    // Staff retry; Meta accepts. Accepted is all we claim.
    await retry();
    plan.push(() => respond(200, { messaging_product: "whatsapp", contacts: [{ wa_id: app.phone }], messages: [{ id: "wamid.meta.accepted" }] }));
    await sendAll(new Date(Date.now() + 8 * HOUR));
    expect(await row()).toMatchObject({ status: "ACCEPTED", providerMessageId: "wamid.meta.accepted", deliveredAt: null });
    expect(await mirrored()).toBe("ACCEPTED");

    // A "delivered" status handled before the sender's mirror write is never moved back.
    await statuses([{ id: "wamid.meta.accepted", status: "delivered", timestamp: seconds(), recipient_id: app.phone }]);
    expect(await mirrored()).toBe("DELIVERED");
    await statuses([{ id: "wamid.meta.accepted", status: "sent", timestamp: seconds(), recipient_id: app.phone }]);
    expect(await mirrored()).toBe("DELIVERED");
  });
});

// ─── Templates and admin views ───────────────────────────────────────────────

describe("templates", () => {
  it("drafts, submits, syncs review results and switches the template in use", async () => {
    asStaff(await createStaff(t.prisma, "REGISTRATION_OFFICER"));
    expect((await call(templatesGet)).status).toBe(403);
    const admin = await createStaff(t.prisma, "ADMIN");
    asStaff(admin);

    const invalid = await call(templatesPost, { method: "POST", json: { purpose: "application.cancelled", name: "cancel_v1", body: "Hello {{nin}}, cancelled." } });
    expect(invalid.status).toBe(422);
    expect(invalid.body!.errors![0]!.path).toBe("body");

    const body = "Hello {{customerName}}, your {{serviceName}} application {{applicationReference}} was cancelled.";
    const first = await call(templatesPost, { method: "POST", json: { purpose: "application.cancelled", name: "cancel_v1", body } });
    expect(first.status).toBe(201);
    expect(templateView.safeParse(first.body!.data).success).toBe(true);
    expect((await call(templatesPost, { method: "POST", json: { purpose: "application.cancelled", name: "cancel_v1", body } })).status).toBe(422);
    const second = await call(templatesPost, { method: "POST", json: { purpose: "application.cancelled", name: "cancel_v2", body } });

    for (const id of [first.body!.data.id, second.body!.data.id]) {
      const submitted = await call(submitRoute, { method: "POST", params: { id } });
      expect(submitted.body!.data.status).toBe("SUBMITTED");
    }
    expect((await call(templatePut, { method: "PUT", params: { id: first.body!.data.id }, json: { purpose: "application.cancelled", name: "cancel_v1", body } })).status).toBe(409);

    remote.push(
      { id: "r1", name: "cancel_v1", language: "en", status: "APPROVED", category: "UTILITY", rejectedReason: null },
      { id: "r2", name: "cancel_v2", language: "en", status: "APPROVED", category: "UTILITY", rejectedReason: null },
    );
    expect((await call(syncRoute, { method: "POST" })).body!.data.updated).toBe(2);
    const statuses = async () => Object.fromEntries((await call(templatesGet)).body!.data.filter((x: { purpose: string }) => x.purpose === "application.cancelled").map((x: { name: string; status: string }) => [x.name, x.status]));
    // The first approved for the purpose goes into use; the other waits.
    expect(Object.values(await statuses()).sort()).toEqual(["ACTIVE", "APPROVED"]);
    const waiting = Object.entries(await statuses()).find(([, s]) => s === "APPROVED")![0];
    const waitingId = waiting === "cancel_v1" ? first.body!.data.id : second.body!.data.id;
    expect((await call(activateRoute, { method: "POST", params: { id: waitingId } })).body!.data.status).toBe("ACTIVE");
    expect(Object.values(await statuses()).sort()).toEqual(["ACTIVE", "APPROVED"]);
    expect(await t.prisma.auditLog.count({ where: { action: { startsWith: "whatsapp_template." }, actorId: admin.adminId } })).toBeGreaterThanOrEqual(5);

    // Meta rejects one later: it is out of use, with the reason.
    remote.splice(0, remote.length, { id: "r1", name: waiting, language: "en", status: "REJECTED", category: "UTILITY", rejectedReason: "INVALID_FORMAT" });
    await call(syncRoute, { method: "POST" });
    expect((await t.prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id: waitingId } })).status).toBe("REJECTED");
    remote.splice(0);
  });
});

describe("status and deliveries", () => {
  it("reports health without secrets, and lists deliveries with masked numbers", async () => {
    asStaff(await createStaff(t.prisma, "SUPPORT"));
    expect((await call(statusRoute)).status).toBe(403);
    asStaff(await createStaff(t.prisma, "ADMIN"));
    const status = await call(statusRoute);
    expect(status.status).toBe(200);
    expect(whatsappStatusView.safeParse(status.body!.data).success).toBe(true);
    expect(status.body!.data.config).toMatchObject({ enabled: true, ready: true, problems: [] });
    const raw = JSON.stringify(status.body);
    for (const secret of ["test-access-token-not-real", SECRET, "test-verify-token-123456"]) expect(raw).not.toContain(secret);

    const deliveries = await call(deliveriesRoute, { path: "/api/v1/admin/whatsapp/messages?pageSize=100" });
    expect(deliveries.status).toBe(200);
    expect(deliveries.body!.data.length).toBeGreaterThan(0);
    for (const item of deliveries.body!.data) {
      expect(deliveryView.safeParse(item).success).toBe(true);
      expect(item.to).toContain("•••");
    }
  });

  it("customers can message from the portal as before, whatever WhatsApp does", async () => {
    const app = await connected();
    asCustomer(app.user.id);
    const result = await call(customerMessagesPost, { method: "POST", params: { id: app.id }, json: { body: "Portal question" } });
    expect(result.status).toBe(201);
    expect(result.body!.data.channel).toBe("PORTAL");
  });
});

describe("test message", () => {
  it("sends a customer template in use with example values, and hello_world only before any is in use", async () => {
    const admin = await createStaff(t.prisma);
    asStaff(admin);
    const phone = `+${randomPhone()}`;
    await t.prisma.whatsAppTemplate.updateMany({ where: { status: "ACTIVE" }, data: { status: "DRAFT" } });

    const before = await call(testRoute, { method: "POST", json: { phone } });
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body!.data.template).toBe("hello_world");
    expect(sent.at(-1)).toMatchObject({ kind: "template", template: "hello_world", params: [] });

    await activateDefaults();
    const after = await call(testRoute, { method: "POST", json: { phone } });
    expect(after.status).toBe(200);
    expect(after.body!.data.template).toBe("smegear_application_received");
    expect(sent.at(-1)).toMatchObject({ kind: "template", template: "smegear_application_received" });
    expect(sent.at(-1)!.params!.length).toBeGreaterThan(0);
    expect(sent.at(-1)!.params!.every((value) => value.length > 0)).toBe(true);
  });

  it("explains Meta's refusal to send hello_world from a real business number", async () => {
    const admin = await createStaff(t.prisma);
    asStaff(admin);
    await t.prisma.whatsAppTemplate.updateMany({ where: { status: "ACTIVE" }, data: { status: "DRAFT" } });
    nextFailure = new WhatsAppProviderError("rejected_131058", false);
    const result = await call(testRoute, { method: "POST", json: { phone: `+${randomPhone()}` } });
    expect(result).toMatchObject({ status: 502, body: { code: "PROVIDER_ERROR" } });
    expect(result.body!.message).toMatch(/only sends its sample hello_world message from test numbers/);
  });
});

describe("subscribing to the WhatsApp account's webhooks", () => {
  it("calls Meta's subscribed_apps, reports the apps now receiving, and is audited", async () => {
    const admin = await createStaff(t.prisma);
    asStaff(admin);
    setWhatsAppProvider(undefined); // the real Meta adapter, from the environment
    const requests: { url: string; method: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url: String(url), method: init.method ?? "GET" });
      const body = init.method === "POST" ? { success: true } : { data: [{ whatsapp_business_api_data: { id: "1", name: "SME GEAR" } }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });

    const result = await call(subscribeRoute, { method: "POST" });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body!.data).toEqual({ apps: ["SME GEAR"] });
    expect(requests.map((r) => r.method)).toEqual(["POST", "GET"]);
    expect(requests.every((r) => /\/subscribed_apps$/.test(r.url))).toBe(true);
    expect(await t.prisma.auditLog.count({ where: { action: "whatsapp.webhooks_subscribed", actorId: admin.adminId } })).toBe(1);
  });

  it("explains a refusal from Meta, and needs the settings permission", async () => {
    asStaff(await createStaff(t.prisma));
    setWhatsAppProvider(undefined);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code: 200, message: "Permissions error" } }), { status: 403, headers: { "content-type": "application/json" } }));
    const refused = await call(subscribeRoute, { method: "POST" });
    expect(refused).toMatchObject({ status: 502, body: { code: "PROVIDER_ERROR" } });
    expect(refused.body!.message).toMatch(/whatsapp_business_management/);

    asStaff(await createStaff(t.prisma, "REGISTRATION_OFFICER"));
    expect((await call(subscribeRoute, { method: "POST" })).status).toBe(403);
  });
});
