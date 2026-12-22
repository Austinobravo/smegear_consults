import "server-only";

import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";

import { enqueueEmails } from "./outbox";
import { STAFF_TOPIC_FOR_NOTICE } from "./rules";
import { redactSensitive } from "./templates";
import { staffWantingEmail } from "./settings.service";

/**
 * In-app notices for staff, with email copies for those who asked for them. Each notice has
 * a dedupe key, so running the same step twice never notifies twice. Deactivated or deleted
 * staff are never notified.
 */

export type Notice = { adminId: string; applicationId: string; type: string; title: string; body: string; dedupeKey: string };

/** Sends the notices; returns the staff ids that were active and so received them. */
export async function notifyStaff(notices: Notice[]): Promise<Set<string>> {
  if (notices.length === 0) return new Set();
  const db = getDb();
  const active = new Set(
    (
      await db.adminUser.findMany({
        where: { id: { in: [...new Set(notices.map((n) => n.adminId))] }, isActive: true, deletedAt: null },
        select: { id: true },
      })
    ).map((a) => a.id),
  );
  const data = notices.filter((n) => active.has(n.adminId));
  if (data.length === 0) return active;
  await db.notification.createMany({ data, skipDuplicates: true });
  // The notices are saved; a copy that cannot be queued never undoes them or the work that sent them.
  try {
    await emailCopies(data);
  } catch (error) {
    log.warn("notifications.staff_email_copy_failed", { count: data.length, errorClass: error instanceof Error ? error.name : "unknown" });
  }
  return active;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Where a notice leads in the staff portal. */
const noticePath = (notice: Notice) => `/admin/applications/${notice.applicationId}${notice.type === "staff.customer_message" ? "/messages" : ""}`;

/**
 * Email copies for staff who asked for them (notification preferences). The copy carries
 * the notice's title and its service and reference only, and shares its dedupe key, so a
 * re-run never emails twice.
 */
async function emailCopies(notices: Notice[]): Promise<void> {
  const db = getDb();
  const emails = [];
  for (const [type, group] of Map.groupBy(notices, (n) => n.type)) {
    const topic = STAFF_TOPIC_FOR_NOTICE[type];
    if (!topic) continue;
    const wanting = await staffWantingEmail([...new Set(group.map((n) => n.adminId))], topic);
    if (wanting.size === 0) continue;
    const addresses = new Map(
      (await db.adminUser.findMany({ where: { id: { in: [...wanting] } }, select: { id: true, email: true } })).map((a) => [a.id, a.email]),
    );
    for (const notice of group) {
      const to = addresses.get(notice.adminId);
      if (!to) continue;
      emails.push({
        template: "staff.notice" as const,
        to,
        dedupeKey: `${notice.dedupeKey}:email`,
        // Bodies can quote staff-written reasons: long numbers are removed and the length kept to the email's limit.
        payload: { title: clip(notice.title, 160), body: clip(redactSensitive(notice.body), 300), path: noticePath(notice) },
      });
    }
  }
  await enqueueEmails(db, emails);
}
