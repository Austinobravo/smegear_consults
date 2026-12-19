import { describe, expect, it } from "vitest";

import {
  appendMessage,
  decodeCursor,
  encodeCursor,
  ensureConversation,
  listMessages,
  markRead,
  MessageEmpty,
  MessageTooLong,
  unreadCount,
} from "@/modules/conversations/conversations.service";
import { createDraft } from "@/modules/registrations/applications.service";

import { createStaff } from "../../support/api";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();

async function thread() {
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("chat"), passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: new Date() } });
  const draft = await createDraft({ type: "USER", id: user.id }, { serviceSlug: "cac-business-name" });
  if (!draft.ok) throw new Error(draft.reason);
  const staff = await createStaff(t.prisma, "SUPPORT");
  await t.prisma.adminUser.update({ where: { id: staff.adminId }, data: { fullName: "Chidi Okeke" } });
  const conversation = await ensureConversation(t.prisma, draft.applicationId);
  return { userId: user.id, adminId: staff.adminId, applicationId: draft.applicationId, conversationId: conversation.id };
}

describe("conversations", () => {
  it("keeps one thread per application and stores bodies encrypted", async () => {
    const c = await thread();
    expect(await ensureConversation(t.prisma, c.applicationId)).toEqual({ id: c.conversationId });
    expect(await t.prisma.conversation.count({ where: { applicationId: c.applicationId } })).toBe(1);

    const sent = await appendMessage(t.prisma, {
      conversationId: c.conversationId,
      channel: "PORTAL",
      author: { type: "CUSTOMER", userId: c.userId },
      body: "  I have uploaded my CAC certificate.\r\n\u0007",
    });
    const raw = await t.prisma.conversationMessage.findUniqueOrThrow({ where: { id: sent.id } });
    expect(raw.body).not.toContain("CAC certificate");
    const { messages } = await listMessages(c.conversationId, { audience: "staff" });
    expect(messages).toMatchObject([{ id: sent.id, body: "I have uploaded my CAC certificate.", authorType: "CUSTOMER", authorName: "Amina Bello", channel: "PORTAL", internal: false }]);

    const conversation = await t.prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect(conversation.lastCustomerMessageAt).toEqual(sent.createdAt);
    expect(conversation.lastStaffMessageAt).toBeNull();

    await expect(appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "CUSTOMER", userId: c.userId }, body: " \n " })).rejects.toBeInstanceOf(MessageEmpty);
    await expect(
      appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "CUSTOMER", userId: c.userId }, body: "x".repeat(4001) }),
    ).rejects.toBeInstanceOf(MessageTooLong);
  });

  it("stores a retried send once, per client key", async () => {
    const c = await thread();
    const input = { conversationId: c.conversationId, channel: "PORTAL" as const, author: { type: "CUSTOMER" as const, userId: c.userId }, body: "Hello", clientKey: "k-1" };
    const first = await appendMessage(t.prisma, input);
    const again = await appendMessage(t.prisma, { ...input, body: "Hello (retried)" });
    expect(again).toEqual({ id: first.id, createdAt: first.createdAt, duplicate: true });
    expect(await t.prisma.conversationMessage.count({ where: { conversationId: c.conversationId } })).toBe(1);
  });

  it("never shows internal notes to the customer, and shows customers staff first names only", async () => {
    const c = await thread();
    const reply = await appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "STAFF", adminId: c.adminId }, body: "Thank you, we will review it." });
    const note = await appendMessage(t.prisma, {
      conversationId: c.conversationId,
      channel: "PORTAL",
      author: { type: "STAFF", adminId: c.adminId },
      visibility: "INTERNAL",
      body: "The uploaded document needs verification.",
    });
    const customer = await listMessages(c.conversationId, { audience: "customer" });
    expect(customer.messages.map((m) => m.body)).toEqual(["Thank you, we will review it."]);
    expect(customer.messages[0]).toMatchObject({ authorName: "Chidi", internal: false });
    const staff = await listMessages(c.conversationId, { audience: "staff" });
    expect(staff.messages.map((m) => [m.body, m.internal, m.authorName])).toEqual([
      ["The uploaded document needs verification.", true, "Chidi Okeke"],
      ["Thank you, we will review it.", false, "Chidi Okeke"],
    ]);
    // A note does not count as a staff reply to the customer.
    const conversation = await t.prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect(conversation.lastStaffMessageAt).toEqual(reply.createdAt);
    expect(conversation.lastMessageAt).toEqual(note.createdAt);
  });

  it("pages newest first by cursor without skipping messages that share a timestamp", async () => {
    const c = await thread();
    const at = new Date("2026-12-01T10:00:00.000Z");
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const m = await appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "CUSTOMER", userId: c.userId }, body: `Message ${i}` });
      ids.push(m.id);
    }
    // Five of them at exactly the same moment.
    await t.prisma.conversationMessage.updateMany({ where: { id: { in: ids.slice(1, 6) } }, data: { createdAt: at } });

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listMessages(c.conversationId, { audience: "customer", limit: 3, before: cursor });
      seen.push(...page.messages.map((m) => m.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);

    expect(decodeCursor(encodeCursor({ createdAt: at, id: ids[0]! }))).toEqual({ createdAt: at, id: ids[0] });
    expect(decodeCursor("not a cursor")).toBeNull();
    expect(decodeCursor(Buffer.from("2026-01-01T00:00:00Z|x|y").toString("base64url"))).toBeNull();
  });

  it("counts unread messages from the other side and never moves a read marker backwards", async () => {
    const c = await thread();
    const customer = { userId: c.userId };
    const staff = { adminId: c.adminId };
    await appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "CUSTOMER", userId: c.userId }, body: "Any update?" });
    await appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "STAFF", adminId: c.adminId }, visibility: "INTERNAL", body: "Chasing CAC." });
    expect(await unreadCount(c.conversationId, staff)).toBe(1);
    expect(await unreadCount(c.conversationId, customer)).toBe(0);

    const reply = await appendMessage(t.prisma, { conversationId: c.conversationId, channel: "PORTAL", author: { type: "STAFF", adminId: c.adminId }, body: "Yes, it is under review." });
    expect(await unreadCount(c.conversationId, customer)).toBe(1);
    await markRead(c.conversationId, customer, reply.createdAt);
    expect(await unreadCount(c.conversationId, customer)).toBe(0);
    await markRead(c.conversationId, customer, new Date(0));
    expect((await t.prisma.conversationReadState.findFirstOrThrow({ where: { conversationId: c.conversationId, userId: c.userId } })).lastReadAt).toEqual(reply.createdAt);
  });

  it("the database refuses customer-written notes, delivered notes and ambiguous participants", async () => {
    const c = await thread();
    await expect(
      t.prisma.conversationMessage.create({
        data: { conversationId: c.conversationId, channel: "PORTAL", authorType: "CUSTOMER", authorUserId: c.userId, visibility: "INTERNAL", body: "x" },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.conversationMessage.create({
        data: { conversationId: c.conversationId, channel: "WHATSAPP", authorType: "STAFF", authorAdminId: c.adminId, visibility: "INTERNAL", body: "x", deliveryStatus: "SENT" },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.conversationMessage.create({
        data: { conversationId: c.conversationId, channel: "PORTAL", authorType: "STAFF", authorUserId: c.userId, body: "x" },
      }),
    ).rejects.toThrow();
    await expect(t.prisma.conversationReadState.create({ data: { conversationId: c.conversationId, userId: c.userId, adminId: c.adminId, lastReadAt: new Date() } })).rejects.toThrow();
    await expect(t.prisma.notification.create({ data: { type: "x", title: "x", body: "x" } })).rejects.toThrow();
    await expect(t.prisma.notification.create({ data: { userId: c.userId, adminId: c.adminId, type: "x", title: "x", body: "x" } })).rejects.toThrow();
  });
});
