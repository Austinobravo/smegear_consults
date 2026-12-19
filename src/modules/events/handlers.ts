import "server-only";

import { getDb } from "@/lib/db/client";
import { STATUS_META } from "@/registration-engine/status";

import { type EventSummary, type HandlerRegistry, processEvents, type StoredEvent } from "./events.service";

/**
 * Who hears about each event inside the staff portal. Notices go to whoever is responsible
 * when the event is handled (not when it happened), and never to the person who acted.
 * Each notice has a dedupe key, so handling an event twice never notifies twice.
 */

type Notice = { adminId: string; applicationId: string; type: string; title: string; body: string; dedupeKey: string };

async function notifyStaff(notices: Notice[]): Promise<void> {
  if (notices.length === 0) return;
  const db = getDb();
  // Deactivated or deleted staff are not notified.
  const active = new Set(
    (
      await db.adminUser.findMany({
        where: { id: { in: [...new Set(notices.map((n) => n.adminId))] }, isActive: true, deletedAt: null },
        select: { id: true },
      })
    ).map((a) => a.id),
  );
  const data = notices.filter((n) => active.has(n.adminId));
  if (data.length > 0) await db.notification.createMany({ data, skipDuplicates: true });
}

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

export const EVENT_HANDLERS: HandlerRegistry = {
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
  ],
  "application.resubmitted": [
    (event) => tellAssignee(event, (where) => ({ type: "staff.resubmitted", title: "Corrections received", body: `${where}: the applicant sent their corrections.` })),
  ],
  "application.status_changed": [
    (event) =>
      tellAssignee(event, (where) => ({
        type: "staff.status_changed",
        title: event.actorType === "ADMIN" ? `Status changed to ${STATUS_META[event.payload.to].label}` : `The applicant ${event.payload.to === "CANCELLED" ? "cancelled" : "updated"} their application`,
        body: `${where}: ${STATUS_META[event.payload.from].label} → ${STATUS_META[event.payload.to].label}.`,
      })),
  ],
};

/** Runs due events through the handlers above (used by the cron job and after each request). */
export function processDueEvents(options?: { limit?: number; now?: Date }): Promise<EventSummary> {
  return processEvents(EVENT_HANDLERS, options);
}
