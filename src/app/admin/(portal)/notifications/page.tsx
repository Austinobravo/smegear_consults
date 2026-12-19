import { BellOff, Settings } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { MarkNoticesRead } from "@/components/admin/notice-actions";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { listStaffNotices } from "@/modules/notifications/staff-notices";

export const metadata: Metadata = { title: "Notifications" };

async function Notices({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  const page = Math.max(1, Math.min(10_000, Number.parseInt(String(query.page ?? "1"), 10) || 1));
  const unread = query.show === "unread";
  const { notices, meta } = await listStaffNotices(admin.adminId, { page, pageSize: 20, unread });
  const anyUnread = notices.some((n) => !n.readAt);

  return (
    <>
      <AdminPageHeader
        title="Notifications"
        description="Applications assigned to you, messages from applicants, corrections received and status changes on your applications."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/admin/notifications/preferences">
                <Settings aria-hidden="true" />
                Email me about…
              </Link>
            </Button>
            {anyUnread || unread ? <MarkNoticesRead label="Mark all read" /> : null}
          </>
        }
      />
      <nav aria-label="Show" className="mb-4 flex gap-2 text-sm">
        <Link href="/admin/notifications" aria-current={!unread ? "page" : undefined} className="rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 aria-[current=page]:bg-brand-900 aria-[current=page]:text-white">
          All
        </Link>
        <Link href="/admin/notifications?show=unread" aria-current={unread ? "page" : undefined} className="rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 aria-[current=page]:bg-brand-900 aria-[current=page]:text-white">
          Unread
        </Link>
      </nav>
      {notices.length === 0 ? (
        <EmptyState icon={BellOff} title={unread ? "Nothing unread" : "No notifications yet"} description="You will be told here when an application is assigned to you or needs your attention." />
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 rounded-2xl bg-white ring-1 ring-slate-200">
          {notices.map((notice) => (
            <li key={notice.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                  {notice.title}
                  {!notice.readAt ? <Badge tone="info">New</Badge> : null}
                </p>
                <p className="text-sm text-slate-700">{notice.body}</p>
                <p className="mt-1 text-xs text-slate-500">{formatDateTime(notice.createdAt.toISOString())}</p>
              </div>
              <div className="flex items-center gap-2">
                {notice.applicationId ? (
                  <Link
                    href={notice.type === "staff.customer_message" ? `/admin/applications/${notice.applicationId}/messages` : `/admin/applications/${notice.applicationId}`}
                    className="text-sm font-medium text-brand-700 hover:underline"
                  >
                    {notice.type === "staff.customer_message" ? "Open conversation" : "Open application"}
                  </Link>
                ) : null}
                {!notice.readAt ? <MarkNoticesRead id={notice.id} label="Mark read" /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination meta={meta} path="/admin/notifications" query={query} noun="notifications" />
    </>
  );
}

export default function NotificationsPage({ searchParams }: PageProps<"/admin/notifications">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Notices searchParams={searchParams} />
    </Suspense>
  );
}
