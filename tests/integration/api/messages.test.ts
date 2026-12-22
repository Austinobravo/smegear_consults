import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as conversationGet, PATCH as conversationPatch } from "@/app/api/v1/admin/conversations/[id]/route";
import { GET as staffMessagesGet, POST as staffMessagesPost } from "@/app/api/v1/admin/conversations/[id]/messages/route";
import { POST as staffReadRoute } from "@/app/api/v1/admin/conversations/[id]/read/route";
import { GET as inboxRoute } from "@/app/api/v1/admin/conversations/route";
import { PUT as assigneeRoute } from "@/app/api/v1/admin/registrations/[id]/assignee/route";
import { POST as openConversationRoute } from "@/app/api/v1/admin/registrations/[id]/conversation/route";
import { GET as attachmentDownload } from "@/app/api/v1/message-attachments/[id]/download/route";
import { POST as customerReadRoute } from "@/app/api/v1/registrations/[id]/messages/read/route";
import { GET as customerMessagesGet, POST as customerMessagesPost } from "@/app/api/v1/registrations/[id]/messages/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { setDocumentStorage } from "@/lib/storage";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { inboxItem, messagePage, messageView, staffConversationDetail } from "@/modules/conversations/contracts";
import { customerUnreadTotal, inboxCounts } from "@/modules/conversations/messaging.service";
import { processDueEvents } from "@/modules/events/handlers";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, submitApplication } from "@/modules/registrations/applications.service";

import { call, createApiKey, createStaff, stageFixtureUploads } from "../../support/api";
import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();

beforeAll(() => setDocumentStorage(memory.storage));
afterAll(() => setDocumentStorage(undefined));

type Staff = NonNullable<SessionState["admin"]>;

function asStaff(admin: Staff) {
  session.customer = null;
  session.admin = admin;
}

function asCustomer(userId: string) {
  session.admin = null;
  session.customer = { kind: "customer", userId, sessionId: `s-${userId}` };
}

async function customer(name = "Amina Bello") {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("msg"), passwordHash: "x", fullName: name, emailVerifiedAt: new Date() } });
  return user;
}

/** A business-name application the customer has submitted (or left as a draft). */
async function application(userId: string, { draft = false } = {}) {
  const actor: RegistrationActor = { type: "USER", id: userId };
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { userId }, uploads);
  const created = await createDraft(actor, { serviceSlug: "cac-business-name" });
  if (!created.ok) throw new Error(created.reason);
  if (!draft) {
    const done = await submitApplication(actor, { applicationId: created.applicationId, version: created.version, values });
    if (!done.ok) throw new Error(done.reason);
  }
  return { id: created.applicationId, reference: created.reference };
}

const customerSend = (id: string, json: object) => call(customerMessagesPost, { method: "POST", params: { id }, json });
const staffSend = (id: string, json: object) => call(staffMessagesPost, { method: "POST", params: { id }, json });
const inbox = (query = "") => call(inboxRoute, { path: `/api/v1/admin/conversations?pageSize=100${query}` });
const customerThread = (id: string, query = "") => call(customerMessagesGet, { params: { id }, path: `/api/v1/registrations/${id}/messages${query ? `?${query}` : ""}` });
const staffThread = (id: string, query = "") => call(staffMessagesGet, { params: { id }, path: `/api/v1/admin/conversations/${id}/messages${query ? `?${query}` : ""}` });

async function assign(manager: Staff, applicationId: string, adminId: string | null) {
  asStaff(manager);
  const response = await call(assigneeRoute, { method: "PUT", params: { id: applicationId }, json: { adminId } });
  expect(response.status).toBe(200);
}

async function conversationId(applicationId: string) {
  return (await t.prisma.conversation.findUniqueOrThrow({ where: { applicationId } })).id;
}

const pdf = (name = "receipt.pdf") => new File([SAMPLE_FILES.pdf], name, { type: "application/pdf" });

describe("messages between applicants and staff", () => {
  it("delivers a customer question to the assignee and a staff reply back, hiding internal notes from the customer", async () => {
    const user = await customer();
    const app = await application(user.id);
    const manager = await createStaff(t.prisma, "ADMIN");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    await assign(manager, app.id, officer.adminId);
    await processDueEvents();

    asCustomer(user.id);
    const sent = await customerSend(app.id, { body: "  Hello,\r\nhow long will this take?\u0007 ", clientKey: "client-key-0001" });
    expect(sent.status).toBe(201);
    expect(messageView.safeParse(sent.body!.data).success).toBe(true);
    expect(sent.body!.data).toMatchObject({ authorType: "CUSTOMER", authorName: "Amina Bello", body: "Hello,\nhow long will this take?", internal: false });
    const id = await conversationId(app.id);

    // Stored encrypted, never as plain text.
    const row = await t.prisma.conversationMessage.findFirstOrThrow({ where: { conversationId: id } });
    expect(row.body).not.toContain("how long");

    // The assignee hears about it once, however many messages follow before they look.
    await processDueEvents();
    await customerSend(app.id, { body: "Also, can I add a partner later?" });
    await processDueEvents();
    expect(await t.prisma.notification.findMany({ where: { adminId: officer.adminId, type: "staff.customer_message" } })).toMatchObject([
      { title: "New message from the applicant", body: `CAC Business Name Registration, ${app.reference}`, applicationId: app.id },
    ]);

    asStaff(officer);
    const listed = await inbox("&view=needs_reply");
    expect(listed.status).toBe(200);
    const item = listed.body!.data.find((c: { id: string }) => c.id === id);
    expect(inboxItem.safeParse(item).success).toBe(true);
    expect(item).toMatchObject({ awaiting: "STAFF", unread: 2, canMessageCustomer: true, preview: { authorType: "CUSTOMER", text: "Also, can I add a partner later?" } });
    expect(await inboxCounts({ adminId: officer.adminId, permissions: officer.permissions })).toMatchObject({ needsReply: 1, unread: 1, mineNeedsReply: 1 });
    const detail = await call(conversationGet, { params: { id } });
    expect(staffConversationDetail.safeParse(detail.body!.data).success).toBe(true);
    expect(JSON.stringify(detail.body!.data)).not.toMatch(/nin|bvn/i);

    // An internal note, then a reply.
    expect((await staffSend(id, { body: "Name check pending at CAC.", internal: true })).status).toBe(201);
    const reply = await staffSend(id, { body: "About five working days. Yes, you can." });
    expect(reply.status).toBe(201);
    expect(reply.body!.data).toMatchObject({ authorType: "STAFF", authorName: "Staff Tester" });
    expect((await t.prisma.conversation.findUniqueOrThrow({ where: { id } })).awaiting).toBe("CUSTOMER");
    expect(await t.prisma.auditLog.findFirst({ where: { action: "conversation.message_sent", entityId: app.id } })).toMatchObject({ actorId: officer.adminId });
    // The audit never holds the text.
    expect(JSON.stringify(await t.prisma.auditLog.findMany({ where: { entityId: app.id } }))).not.toContain("five working days");
    // Replying marks it read for the sender.
    expect((await inbox("&view=unread")).body!.data.map((c: { id: string }) => c.id)).not.toContain(id);

    await processDueEvents();
    // The applicant gets a notice and one email, which never contains the message.
    expect(await t.prisma.notification.findMany({ where: { userId: user.id, type: "message.received" } })).toHaveLength(1);
    const emails = await t.prisma.emailOutbox.findMany({ where: { template: "conversation.staff_replied", toEmail: user.email } });
    expect(emails).toHaveLength(1);
    expect(JSON.stringify(emails[0]!.payload)).not.toContain("five working days");
    expect(emails[0]!.payload).toEqual({ name: "Amina Bello", reference: app.reference, serviceName: "CAC Business Name Registration", applicationId: app.id });

    // A second reply while the first is unread: no second email.
    await staffSend(id, { body: "I will update you on Friday." });
    await processDueEvents();
    expect(await t.prisma.emailOutbox.count({ where: { template: "conversation.staff_replied", toEmail: user.email } })).toBe(1);

    asCustomer(user.id);
    expect(await customerUnreadTotal(user.id)).toBe(2);
    const thread = await customerThread(app.id);
    expect(thread.status).toBe(200);
    expect(messagePage.safeParse(thread.body!.data).success).toBe(true);
    const bodies = thread.body!.data.messages.map((m: { body: string }) => m.body);
    expect(bodies).toEqual(["I will update you on Friday.", "About five working days. Yes, you can.", "Also, can I add a partner later?", "Hello,\nhow long will this take?"]);
    expect(JSON.stringify(thread.body!.data)).not.toContain("Name check pending");
    // Customers see the staff member's first name only.
    expect(thread.body!.data.messages[0].authorName).toBe("Staff");

    expect((await call(customerReadRoute, { method: "POST", params: { id: app.id } })).status).toBe(200);
    expect(await customerUnreadTotal(user.id)).toBe(0);
    expect(await t.prisma.notification.count({ where: { userId: user.id, type: "message.received", readAt: null } })).toBe(0);

    // Once read, the next reply emails again.
    asStaff(officer);
    await staffSend(id, { body: "Your name was approved." });
    await processDueEvents();
    expect(await t.prisma.emailOutbox.count({ where: { template: "conversation.staff_replied", toEmail: user.email } })).toBe(2);
  });

  it("only lets the owner and permitted staff see a conversation", async () => {
    const owner = await customer();
    const stranger = await customer("Other Person");
    const app = await application(owner.id);
    const manager = await createStaff(t.prisma, "ADMIN");
    const assignee = await createStaff(t.prisma, "REVIEWER");
    const colleague = await createStaff(t.prisma, "REVIEWER");
    const support = await createStaff(t.prisma, "SUPPORT");
    await assign(manager, app.id, assignee.adminId);
    asCustomer(owner.id);
    await customerSend(app.id, { body: "Private question" });
    const id = await conversationId(app.id);

    // Another customer: as if it did not exist.
    asCustomer(stranger.id);
    expect((await customerThread(app.id)).status).toBe(404);
    expect((await customerSend(app.id, { body: "Let me in" })).status).toBe(404);
    expect((await call(customerReadRoute, { method: "POST", params: { id: app.id } })).status).toBe(404);

    // A colleague without conversations.read_all who is not the assignee.
    asStaff(colleague);
    expect((await inbox()).body!.data.map((c: { id: string }) => c.id)).not.toContain(id);
    expect((await call(conversationGet, { params: { id } })).status).toBe(404);
    expect((await staffThread(id)).status).toBe(404);
    expect((await staffSend(id, { body: "Hi" })).status).toBe(404);
    expect((await call(staffReadRoute, { method: "POST", params: { id } })).status).toBe(404);
    expect((await call(openConversationRoute, { method: "POST", params: { id: app.id } })).status).toBe(403);

    // The assignee and support (read_all) can.
    asStaff(assignee);
    expect((await staffThread(id)).status).toBe(200);
    expect((await call(openConversationRoute, { method: "POST", params: { id: app.id } })).body!.data).toEqual({ conversationId: id });
    asStaff(support);
    expect((await inbox()).body!.data.map((c: { id: string }) => c.id)).toContain(id);
    expect((await staffSend(id, { body: "Support here." })).status).toBe(201);

    // Customers and API keys never reach staff endpoints, and API keys cannot message.
    asCustomer(owner.id);
    expect((await staffThread(id)).status).toBe(401);
    session.customer = null;
    const partner = await createApiKey(t.prisma, ["REGISTRATIONS_READ", "REGISTRATIONS_WRITE"]);
    const viaKey = await call(customerMessagesGet, { params: { id: app.id }, key: partner.key, sameOrigin: false });
    expect(viaKey.status).toBe(403);
  });

  it("does not let a staff member without conversations.reply write, nor notes without notes.write", async () => {
    const user = await customer();
    const app = await application(user.id);
    const manager = await createStaff(t.prisma, "ADMIN");
    asCustomer(user.id);
    await customerSend(app.id, { body: "Question" });
    const id = await conversationId(app.id);

    const readOnly = { ...manager, permissions: new Set([...manager.permissions].filter((p) => p !== "conversations.reply")) as Staff["permissions"] };
    asStaff(readOnly);
    expect((await staffThread(id)).status).toBe(200);
    expect((await staffSend(id, { body: "Hi" })).status).toBe(403);
    expect((await call(conversationPatch, { method: "PATCH", params: { id }, json: { status: "RESOLVED" } })).status).toBe(403);

    const noNotes = { ...manager, permissions: new Set([...manager.permissions].filter((p) => p !== "notes.write")) as Staff["permissions"] };
    asStaff(noNotes);
    expect((await staffSend(id, { body: "Note", internal: true })).status).toBe(403);
    expect((await staffSend(id, { body: "Reply" })).status).toBe(201);
  });

  it("stores a retried send once, and refuses a key reused by someone else", async () => {
    const user = await customer();
    const app = await application(user.id);
    asCustomer(user.id);
    const first = await customerSend(app.id, { body: "Same message", clientKey: "retry-key-123" });
    const again = await customerSend(app.id, { body: "Same message", clientKey: "retry-key-123" });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body!.data.id).toBe(first.body!.data.id);
    const id = await conversationId(app.id);
    expect(await t.prisma.conversationMessage.count({ where: { conversationId: id } })).toBe(1);
    expect(await t.prisma.domainEvent.count({ where: { type: "conversation.message_created", applicationId: app.id } })).toBe(1);

    asStaff(await createStaff(t.prisma, "ADMIN"));
    expect((await staffSend(id, { body: "Mine", clientKey: "retry-key-123" })).status).toBe(409);
    expect((await staffSend(id, { body: "Bad key", clientKey: "no spaces allowed" })).status).toBe(422);
  });

  it("validates messages and refuses drafts", async () => {
    const user = await customer();
    const draft = await application(user.id, { draft: true });
    const app = await application(user.id);
    asCustomer(user.id);
    expect((await customerSend(draft.id, { body: "Before I submit" })).status).toBe(409);
    expect((await customerSend(app.id, { body: "   " })).status).toBe(422);
    expect((await customerSend(app.id, { body: "x".repeat(4001) })).status).toBe(422);
    expect((await customerSend(app.id, { body: "ok", extra: true })).status).toBe(422);
    expect((await customerThread(app.id, "before=not-a-cursor")).status).toBe(422);
  });

  it("sends files with messages and only lets the right people download them", async () => {
    const user = await customer();
    const stranger = await customer("Other Person");
    const app = await application(user.id);
    const manager = await createStaff(t.prisma, "ADMIN");
    asCustomer(user.id);

    const form = new FormData();
    form.set("body", "My receipt");
    form.set("clientKey", "with-file-0001");
    form.set("file", pdf());
    const sent = await call(customerMessagesPost, { method: "POST", params: { id: app.id }, body: form });
    expect(sent.status).toBe(201);
    expect(sent.body!.data.attachments).toMatchObject([{ filename: "receipt.pdf", mime: "application/pdf" }]);
    const attachmentId = sent.body!.data.attachments[0].id as string;
    const upload = await t.prisma.upload.findFirstOrThrow({ where: { messageAttachment: { id: attachmentId } } });
    expect(upload).toMatchObject({ status: "ATTACHED", expiresAt: null, ownerUserId: user.id, documentType: "message_attachment" });
    expect(upload.cloudinaryPublicId).toContain(`/applications/${app.reference}/messages/`);
    expect(memory.files.has(upload.cloudinaryPublicId)).toBe(true);

    // A file alone, without text, is fine.
    const fileOnly = new FormData();
    fileOnly.set("file", pdf("second.pdf"));
    expect((await call(customerMessagesPost, { method: "POST", params: { id: app.id }, body: fileOnly })).status).toBe(201);

    // A file that is not what it claims is refused.
    const fake = new FormData();
    fake.set("body", "x");
    fake.set("file", new File(["not a pdf"], "x.pdf", { type: "application/pdf" }));
    expect((await call(customerMessagesPost, { method: "POST", params: { id: app.id }, body: fake })).status).toBe(422);

    const download = await call(attachmentDownload, { params: { id: attachmentId } });
    expect(download.status).toBe(303);
    expect(download.headers.get("location")).toContain("https://storage.test/");
    expect(await t.prisma.auditLog.count({ where: { action: "message_attachment.link_issued", entityId: attachmentId } })).toBe(1);

    asCustomer(stranger.id);
    expect((await call(attachmentDownload, { params: { id: attachmentId } })).status).toBe(404);

    // A file on an internal note stays with staff.
    asStaff(manager);
    const id = await conversationId(app.id);
    const note = new FormData();
    note.set("body", "Internal scan");
    note.set("internal", "true");
    note.set("file", pdf("internal.pdf"));
    const noted = await call(staffMessagesPost, { method: "POST", params: { id }, body: note });
    expect(noted.status).toBe(201);
    expect(noted.body!.data.internal).toBe(true);
    const noteAttachment = noted.body!.data.attachments[0].id as string;
    expect((await call(attachmentDownload, { params: { id: noteAttachment } })).status).toBe(303);
    asCustomer(user.id);
    expect((await call(attachmentDownload, { params: { id: noteAttachment } })).status).toBe(404);

    // Support reads every conversation but cannot open identity documents, in chat or uploaded.
    asStaff(await createStaff(t.prisma, "SUPPORT"));
    expect((await call(attachmentDownload, { params: { id: attachmentId } })).status).toBe(403);
  });

  it("keeps partner and guest applicants to internal notes", async () => {
    session.customer = null;
    session.admin = null;
    const partner = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE", "REGISTRATIONS_READ"]);
    const { values, uploads } = registrationFixture("cac-business-name");
    await stageFixtureUploads(t.prisma, { apiClientId: partner.clientId }, uploads);
    const created = await call(createRoute, {
      method: "POST",
      json: {
        serviceSlug: "cac-business-name",
        submit: true,
        applicant: { fullName: "Partner Customer", email: "partner.customer@example.com" },
        consent: { accepted: true, policyVersion: PRIVACY_POLICY_VERSION },
        data: values,
      },
      headers: { "idempotency-key": `messages-${partner.clientId}` },
      key: partner.key,
      sameOrigin: false,
    });
    expect(created.status).toBe(201);
    const applicationId = created.body!.data.id as string;

    asStaff(await createStaff(t.prisma, "ADMIN"));
    const opened = await call(openConversationRoute, { method: "POST", params: { id: applicationId } });
    const id = opened.body!.data.conversationId as string;
    const detail = await call(conversationGet, { params: { id } });
    expect(detail.body!.data).toMatchObject({ canMessageCustomer: false, application: { applicant: { hasAccount: false } } });
    expect(detail.body!.data.channelNote).toContain("partner");
    const reply = await staffSend(id, { body: "Hello" });
    expect(reply.status).toBe(409);
    expect(reply.body!.code).toBe("NO_CUSTOMER_CHANNEL");
    expect((await staffSend(id, { body: "Called the partner.", internal: true })).status).toBe(201);
    await processDueEvents();
    expect(await t.prisma.emailOutbox.count({ where: { template: "conversation.staff_replied", toEmail: "partner.customer@example.com" } })).toBe(0);
  });

  it("resolves and reopens, and a new customer message reopens it by itself", async () => {
    const user = await customer();
    const app = await application(user.id);
    const manager = await createStaff(t.prisma, "ADMIN");
    asCustomer(user.id);
    await customerSend(app.id, { body: "Thanks!" });
    const id = await conversationId(app.id);

    asStaff(manager);
    const resolved = await call(conversationPatch, { method: "PATCH", params: { id }, json: { status: "RESOLVED", priority: "LOW" } });
    expect(resolved.status).toBe(200);
    expect(resolved.body!.data).toMatchObject({ status: "RESOLVED", awaiting: "NONE", priority: "LOW" });
    expect((await inbox("&view=resolved")).body!.data.map((c: { id: string }) => c.id)).toContain(id);
    expect((await inbox()).body!.data.map((c: { id: string }) => c.id)).not.toContain(id);
    expect(await t.prisma.auditLog.findFirst({ where: { action: "conversation.updated", entityId: app.id } })).toMatchObject({
      metadata: { status: "RESOLVED", priority: "LOW", conversationId: id },
    });
    expect((await call(conversationPatch, { method: "PATCH", params: { id }, json: {} })).status).toBe(422);

    const reopened = await call(conversationPatch, { method: "PATCH", params: { id }, json: { status: "OPEN" } });
    expect(reopened.body!.data).toMatchObject({ status: "OPEN", awaiting: "STAFF" });
    await call(conversationPatch, { method: "PATCH", params: { id }, json: { status: "RESOLVED" } });

    asCustomer(user.id);
    await customerSend(app.id, { body: "One more thing" });
    expect(await t.prisma.conversation.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "OPEN", awaiting: "STAFF", resolvedAt: null });
  });

  it("pages backwards and polls forwards with cursors", async () => {
    const user = await customer();
    const app = await application(user.id);
    asCustomer(user.id);
    for (let i = 1; i <= 5; i += 1) await customerSend(app.id, { body: `Message ${i}` });

    const first = await customerThread(app.id, "limit=2");
    expect(first.body!.data.messages.map((m: { body: string }) => m.body)).toEqual(["Message 5", "Message 4"]);
    const second = await customerThread(app.id, `limit=2&before=${first.body!.data.nextCursor}`);
    expect(second.body!.data.messages.map((m: { body: string }) => m.body)).toEqual(["Message 3", "Message 2"]);
    const third = await customerThread(app.id, `limit=2&before=${second.body!.data.nextCursor}`);
    expect(third.body!.data.messages.map((m: { body: string }) => m.body)).toEqual(["Message 1"]);
    expect(third.body!.data.nextCursor).toBeNull();

    const latest = first.body!.data.latestCursor as string;
    expect((await customerThread(app.id, `after=${latest}`)).body!.data.messages).toEqual([]);
    await customerSend(app.id, { body: "Message 6" });
    await customerSend(app.id, { body: "Message 7" });
    const polled = await customerThread(app.id, `after=${latest}`);
    expect(polled.body!.data.messages.map((m: { body: string }) => m.body)).toEqual(["Message 7", "Message 6"]);
    expect(polled.body!.data.latestCursor).not.toBe(latest);
    expect((await customerThread(app.id, `after=${latest}&before=${latest}`)).status).toBe(422);
  });
});
