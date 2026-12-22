import "server-only";

import { getDb } from "@/lib/db/client";
import { listAssignableStaff } from "@/modules/assignments/assignment.service";
import { raiseAlert } from "@/modules/management/alerts.service";
import { reassessForEvent } from "@/modules/follow-ups/engine";
import { enqueueEmails } from "@/modules/notifications/outbox";
import { customerWantsEmail, loadRules, staffOptedIn } from "@/modules/notifications/settings.service";
import { type Notice, notifyStaff } from "@/modules/notifications/staff-notify";
import { notifyApplicantOnWhatsApp } from "@/modules/whatsapp/notify";
import { STATUS_META } from "@/registration-engine/status";

import { type EventSummary, type HandlerRegistry, processEvents, type StoredEvent } from "./events.service";

/**
 * Who hears about each event inside the staff portal. Notices go to whoever is responsible
 * when the event is handled (not when it happened), and never to the person who acted.
 * Each notice has a dedupe key, so handling an event twice never notifies twice.
 */

async function applicationLabel(applicationId: string) {
  return getDb().registrationApplication.findUnique({
    where: { id: applicationId },
    select: { reference: true, assignedAdminId: true, service: { select: { name: true } } },
  });
}

/** Tells the assignee, unless they caused the event themselves. */
async function tellAssignee(event: StoredEvent, notice: (where: string) => { type: string; title: string; body: string }): Promise<void> {
  if (!event.applicationId) return;
  const app = await applicationLabel(event.applicationId);
  if (!app?.assignedAdminId) return;
  if (event.actorType === "ADMIN" && event.actorId === app.assignedAdminId) return;
  await notifyStaff([
    { adminId: app.assignedAdminId, applicationId: event.applicationId, dedupeKey: `${event.id}:assignee`, ...notice(`${app.service.name}, ${app.reference}`) },
  ]);
}

/** True when the person already has an unread notice of this kind for the application: one is enough. */
async function hasUnreadNotice(recipient: { userId: string } | { adminId: string }, applicationId: string, type: string): Promise<boolean> {
  const count = await getDb().notification.count({ where: { ...recipient, applicationId, type, readAt: null } });
  return count > 0;
}

/**
 * A new message. Customer messages: the assignee hears about it in the staff portal
 * (unassigned conversations wait in the inbox's queue). Staff replies: the applicant gets
 * a dashboard notice and, for the first message they have not read, an email without the
 * text. Internal notes tell nobody.
 */
async function messageCreated(event: StoredEvent<"conversation.message_created">): Promise<void> {
  const { messageId, author, internal } = event.payload;
  if (internal || !event.applicationId) return;
  const db = getDb();
  const message = await db.conversationMessage.findUnique({ where: { id: messageId }, select: { createdAt: true, conversationId: true, channel: true } });
  if (!message) return;
  const app = await db.registrationApplication.findUnique({
    where: { id: event.applicationId },
    select: {
      id: true,
      reference: true,
      assignedAdminId: true,
      service: { select: { name: true } },
      applicant: { select: { id: true, email: true, fullName: true, deletedAt: true } },
    },
  });
  if (!app) return;
  const where = `${app.service.name}, ${app.reference}`;

  if (author === "CUSTOMER") {
    const adminId = app.assignedAdminId;
    if (!adminId || (await hasUnreadNotice({ adminId }, app.id, "staff.customer_message"))) return;
    await notifyStaff([{ adminId, applicationId: app.id, dedupeKey: `${event.id}:assignee`, type: "staff.customer_message", title: "New message from the applicant", body: where }]);
    return;
  }

  const customer = app.applicant;
  if (!customer || customer.deletedAt) return;
  const read = await db.conversationReadState.findUnique({
    where: { conversationId_userId: { conversationId: message.conversationId, userId: customer.id } },
    select: { lastReadAt: true },
  });
  // Already read (they had the conversation open): nothing to announce.
  if (read && read.lastReadAt >= message.createdAt) return;

  if (!(await hasUnreadNotice({ userId: customer.id }, app.id, "message.received"))) {
    await db.notification.createMany({
      data: [{ userId: customer.id, applicationId: app.id, dedupeKey: `${event.id}:customer`, type: "message.received", title: "New message from our team", body: where }],
      skipDuplicates: true,
    });
  }
  // One email per unread stretch: none if an earlier staff message is still unread.
  const earlierUnread = await db.conversationMessage.count({
    where: {
      conversationId: message.conversationId,
      id: { not: messageId },
      visibility: "CUSTOMER",
      authorType: { in: ["STAFF", "SYSTEM"] },
      createdAt: { lte: message.createdAt, ...(read ? { gt: read.lastReadAt } : {}) },
    },
  });
  if (earlierUnread > 0) return;
  // The reply itself went to their WhatsApp: no separate alert.
  if (message.channel === "WHATSAPP") return;
  // The organisation's rule, then the applicant's own choice.
  if ((await loadRules(db)).allows("conversation.staff_replied", "APPLICANT") && (await customerWantsEmail(customer.id, "message_replies", db))) {
    await enqueueEmails(db, [
      {
        template: "conversation.staff_replied",
        to: customer.email,
        dedupeKey: `${event.id}:email`,
        payload: { name: customer.fullName || "there", reference: app.reference, serviceName: app.service.name, applicationId: app.id },
      },
    ]);
  }
  await notifyApplicantOnWhatsApp(event, "conversation.staff_replied");
}

const CHANNEL_WORDS = { customer: "from a customer", partner: "from an API partner", staff: "by staff" } as const;

/** Staff who asked to hear about every new application (and can open applications). */
async function newSubmission(event: StoredEvent<"application.submitted">): Promise<void> {
  if (!event.applicationId) return;
  const opted = new Set(await staffOptedIn("new_submission"));
  if (opted.size === 0) return;
  const recipients = (await listAssignableStaff()).filter((s) => opted.has(s.id) && !(event.actorType === "ADMIN" && event.actorId === s.id));
  if (recipients.length === 0) return;
  const app = await applicationLabel(event.applicationId);
  if (!app) return;
  await notifyStaff(
    recipients.map((staff) => ({
      adminId: staff.id,
      applicationId: event.applicationId!,
      dedupeKey: `${event.id}:new:${staff.id}`,
      type: "staff.new_submission",
      title: "New application",
      body: `${app.service.name}, ${app.reference}, ${CHANNEL_WORDS[event.payload.channel]}.`,
    })),
  );
}

const dateOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });

/** Filed with an agency: the applicant sees it on their dashboard, with the expected date when staff gave one. */
async function withAuthority(event: StoredEvent<"application.waiting_changed">): Promise<void> {
  const { waitingOn, authority, expectedAt, changed } = event.payload;
  if (waitingOn !== "AUTHORITY" || !event.applicationId) return;
  const db = getDb();
  const app = await db.registrationApplication.findUnique({
    where: { id: event.applicationId },
    select: { reference: true, apiClientId: true, service: { select: { name: true } }, applicant: { select: { id: true, deletedAt: true } } },
  });
  if (!app?.applicant || app.applicant.deletedAt || app.apiClientId) return;
  const who = authority?.trim() || "the agency";
  const when = expectedAt ? ` We expect to hear back by ${dateOnly.format(new Date(expectedAt))}.` : " We will update you as soon as they respond.";
  await db.notification.createMany({
    data: [
      {
        userId: app.applicant.id,
        applicationId: event.applicationId,
        dedupeKey: `${event.id}:customer`,
        type: "application.with_authority",
        title: changed ? `Filed with ${who}` : `Update on your filing with ${who}`,
        body: `${app.service.name}, ${app.reference}: now with ${who}.${when}`,
      },
    ],
    skipDuplicates: true,
  });
}

/** Every application event can open or close follow-ups. */
const followUps = (event: StoredEvent) => reassessForEvent(event);

/** Management alerts for routine events, only when some recipient asked for them. */
async function managementAlert(event: StoredEvent<"application.submitted" | "application.status_changed">): Promise<void> {
  if (!event.applicationId) return;
  const completed = event.type === "application.status_changed" && (event as StoredEvent<"application.status_changed">).payload.to === "COMPLETED";
  if (event.type !== "application.submitted" && !completed) return;
  const app = await applicationLabel(event.applicationId);
  if (!app) return;
  await raiseAlert({
    type: completed ? "COMPLETED" : "NEW_APPLICATION",
    applicationId: event.applicationId,
    reason: completed ? `${app.service.name} completed.` : `New ${app.service.name} application.`,
    dedupeKey: `event:${event.id}:management`,
    onlyIfWanted: true,
  });
}

export const EVENT_HANDLERS: HandlerRegistry = {
  "application.submitted": [newSubmission, (event) => notifyApplicantOnWhatsApp(event).then(() => undefined), followUps, managementAlert],
  "application.assigned": [
    async (event) => {
      if (!event.applicationId) return;
      const app = await applicationLabel(event.applicationId);
      if (!app) return;
      const where = `${app.service.name}, ${app.reference}`;
      const { adminId, previousAdminId, reason } = event.payload;
      const notices: Notice[] = [];
      const byOther = (id: string) => !(event.actorType === "ADMIN" && event.actorId === id);
      // Only if it is still theirs: an assignment already undone is not news.
      if (adminId && byOther(adminId) && app.assignedAdminId === adminId) {
        notices.push({ adminId, applicationId: event.applicationId, dedupeKey: `${event.id}:assignee`, type: "staff.assigned", title: "Application assigned to you", body: where });
      }
      // Someone who lost access or was deactivated is not told; anyone else learns it moved.
      if (previousAdminId && previousAdminId !== adminId && byOther(previousAdminId) && (reason === "reassigned" || reason === "unassigned")) {
        notices.push({
          adminId: previousAdminId,
          applicationId: event.applicationId,
          dedupeKey: `${event.id}:previous`,
          type: "staff.unassigned",
          title: adminId ? "Application reassigned" : "Application moved to the unassigned queue",
          body: `${where} is no longer assigned to you.`,
        });
      }
      await notifyStaff(notices);
    },
    followUps,
  ],
  "conversation.message_created": [messageCreated, (event) => (event.payload.internal ? Promise.resolve() : followUps(event))],
  "application.waiting_changed": [withAuthority, followUps],
  "application.resubmitted": [
    (event) => notifyApplicantOnWhatsApp(event).then(() => undefined),
    (event) => tellAssignee(event, (where) => ({ type: "staff.resubmitted", title: "Corrections received", body: `${where}: the applicant sent their corrections.` })),
    followUps,
  ],
  "application.status_changed": [
    (event) => notifyApplicantOnWhatsApp(event).then(() => undefined),
    (event) =>
      tellAssignee(event, (where) => ({
        type: "staff.status_changed",
        title: event.actorType === "ADMIN" ? `Status changed to ${STATUS_META[event.payload.to].label}` : `The applicant ${event.payload.to === "CANCELLED" ? "cancelled" : "updated"} their application`,
        body: `${where}: ${STATUS_META[event.payload.from].label} → ${STATUS_META[event.payload.to].label}.`,
      })),
    followUps,
    managementAlert,
  ],
};

/** Runs due events through the handlers above (used by the cron job and after each request). */
export function processDueEvents(options?: { limit?: number; now?: Date; deadline?: number }): Promise<EventSummary> {
  return processEvents(EVENT_HANDLERS, options);
}
