import "server-only";

import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";

/** A customer's dashboard notices (application updates, new messages). Only ever their own. */

export async function listCustomerNotices(userId: string, { page, pageSize, unread }: { page: number; pageSize: number; unread?: boolean }) {
  const db = getDb();
  const where = { userId, ...(unread ? { readAt: null } : {}) };
  const [rows, total, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
      select: { id: true, applicationId: true, type: true, title: true, body: true, readAt: true, createdAt: true },
    }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { notices: rows, unread: unreadCount, meta: pageMeta(page, pageSize, total) };
}

/** Marks the given notices (or, without ids, all of them) read. */
export async function markCustomerNoticesRead(userId: string, ids?: readonly string[]): Promise<number> {
  const { count } = await getDb().notification.updateMany({
    where: { userId, readAt: null, ...(ids ? { id: { in: [...ids] } } : {}) },
    data: { readAt: new Date() },
  });
  return count;
}
