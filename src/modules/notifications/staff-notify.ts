import "server-only";

import { getDb } from "@/lib/db/client";

import { enqueueEmails } from "./outbox";
import { STAFF_TOPIC_FOR_NOTICE } from "./rules";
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
  await emailCopies(data);
  return active;
}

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
        payload: { title: notice.title, body: notice.body, path: noticePath(notice) },
      });
    }
  }
  await enqueueEmails(db, emails);
}
