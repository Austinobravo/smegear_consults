import "server-only";

import { pageArgs, pageMeta } from "@/lib/api/pagination";
import { getDb } from "@/lib/db/client";

/** A staff member's in-app notices (assignments, corrections received, status changes). */

export type StaffNotice = { id: string; applicationId: string | null; type: string; title: string; body: string; readAt: Date | null; createdAt: Date };

export async function listStaffNotices(adminId: string, { page, pageSize, unread }: { page: number; pageSize: number; unread?: boolean }) {
  const db = getDb();
  const where = { adminId, ...(unread ? { readAt: null } : {}) };
  const [rows, total] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pageArgs(page, pageSize),
      select: { id: true, applicationId: true, type: true, title: true, body: true, readAt: true, createdAt: true },
    }),
    db.notification.count({ where }),
  ]);
  return { notices: rows satisfies StaffNotice[], meta: pageMeta(page, pageSize, total) };
}

export function staffUnreadCount(adminId: string): Promise<number> {
  return getDb().notification.count({ where: { adminId, readAt: null } });
}

/** Marks the given notices (or, without ids, all of them) read. Only the staff member's own. */
export async function markStaffNoticesRead(adminId: string, ids?: readonly string[]): Promise<number> {
  const { count } = await getDb().notification.updateMany({
    where: { adminId, readAt: null, ...(ids ? { id: { in: [...ids] } } : {}) },
    data: { readAt: new Date() },
  });
  return count;
}
