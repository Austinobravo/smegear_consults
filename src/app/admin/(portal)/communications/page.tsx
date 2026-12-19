import { Inbox, Lock, Paperclip, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { pageMeta } from "@/lib/api/pagination";
import { requireAdmin } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { inboxQuery } from "@/modules/conversations/contracts";
import { INBOX_VIEW_LABELS, INBOX_VIEWS, type InboxView } from "@/modules/conversations/inbox-views";
import { inboxCounts, listInbox } from "@/modules/conversations/messaging.service";
import { countUnmatched } from "@/modules/whatsapp/admin.service";

export const metadata: Metadata = { title: "Communications" };

const EMPTY: Record<InboxView, string> = {
  open: "No open conversations. Messages from applicants appear here.",
  needs_reply: "Nobody is waiting for a reply.",
  mine: "No open conversations on applications assigned to you.",
  unassigned: "No open conversations on unassigned applications.",
  unread: "You have read every message.",
  awaiting_customer: "No conversations are waiting on an applicant.",
  resolved: "No resolved conversations yet.",
};

const PRIORITY_TONE = { LOW: "neutral", NORMAL: "neutral", HIGH: "warning", URGENT: "danger" } as const;

async function Conversations({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="communications" />;
  const parsed = inboxQuery.safeParse({ ...query, pageSize: "25" });
  const filters = parsed.success ? parsed.data : inboxQuery.parse({ pageSize: "25" });
  const actor = { adminId: admin.adminId, permissions: admin.permissions };
  const seesAll = admin.permissions.has("conversations.read_all");
  const [result, counts, unmatched] = await Promise.all([listInbox(actor, filters), inboxCounts(actor), seesAll ? countUnmatched() : Promise.resolve(0)]);
  const views = seesAll ? INBOX_VIEWS : INBOX_VIEWS.filter((v) => v !== "unassigned" && v !== "mine");
  const badge: Partial<Record<InboxView, number>> = { needs_reply: counts.needsReply, unread: counts.unread, mine: counts.mineNeedsReply };

  return (
    <>
      <AdminPageHeader
        title="Communications"
        description={
          seesAll
            ? "Every conversation with applicants. Internal notes are never shown to them."
            : "Conversations on applications assigned to you. Internal notes are never shown to applicants."
        }
        actions={
          seesAll && unmatched > 0 ? (
            <Link href="/admin/communications/whatsapp" className="rounded-full bg-accent-100 px-3 py-1.5 text-sm font-semibold text-accent-900 ring-1 ring-accent-300 hover:bg-accent-200">
              {unmatched} WhatsApp {unmatched === 1 ? "message" : "messages"} to file
            </Link>
          ) : null
        }
      />

      <nav aria-label="Conversations" className="mb-4 flex gap-2 overflow-x-auto pb-1 text-sm">
        {views.map((view) => (
          <Link
            key={view}
            href={withQuery("/admin/communications", query, { view: view === "open" ? undefined : view, page: undefined })}
            aria-current={filters.view === view ? "page" : undefined}
            className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
          >
            {INBOX_VIEW_LABELS[view]}
            {badge[view] ? (
              <span className="rounded-full bg-accent-500 px-1.5 text-xs font-bold text-brand-950">
                {badge[view]}
                <span className="sr-only"> conversations</span>
              </span>
            ) : null}
          </Link>
        ))}
      </nav>

      <form method="get" role="search" aria-label="Search conversations" className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        {filters.view !== "open" ? <input type="hidden" name="view" value={filters.view} /> : null}
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium text-slate-700">
          Search
          <Input name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Reference, applicant name or email" />
        </label>
        <Button type="submit" variant="outline">
          <Search aria-hidden="true" />
          Search
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={Inbox} title={filters.q ? "No matches" : "Nothing here"} description={filters.q ? "Try another reference, name or email." : EMPTY[filters.view]} />
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
          {result.items.map((item) => (
            <li key={item.id} className={cn("relative transition-colors hover:bg-slate-50", item.unread > 0 && "bg-brand-50/40")}>
              <Link href={`/admin/communications/${item.id}`} className="flex flex-col gap-1.5 p-4 focus-visible:outline-2 focus-visible:-outline-offset-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={cn("truncate text-slate-900", item.unread > 0 ? "font-bold" : "font-semibold")}>{item.application.applicant.name}</span>
                    <span className="font-mono text-xs text-slate-500">{item.application.reference}</span>
                    {item.unread > 0 ? <Badge tone="info">{item.unread} new</Badge> : null}
                    {item.status === "OPEN" && item.awaiting === "STAFF" ? <Badge tone="warning">Needs reply</Badge> : null}
                    {item.status === "RESOLVED" ? <Badge tone="success">Resolved</Badge> : null}
                    {item.priority !== "NORMAL" ? <Badge tone={PRIORITY_TONE[item.priority]}>{item.priority === "LOW" ? "Low priority" : item.priority === "HIGH" ? "High priority" : "Urgent"}</Badge> : null}
                  </p>
                  <time className="shrink-0 text-xs text-slate-500" dateTime={item.lastMessageAt?.toISOString()}>
                    {formatDateTime(item.lastMessageAt?.toISOString())}
                  </time>
                </div>
                {item.preview ? (
                  <p className="flex items-start gap-1.5 text-sm text-slate-700">
                    {item.preview.internal ? <Lock aria-label="Internal note" className="mt-0.5 size-3.5 shrink-0 text-accent-700" /> : null}
                    {item.preview.text === "Sent a file" ? <Paperclip aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> : null}
                    <span className="line-clamp-2">
                      {item.preview.authorType === "STAFF" ? (item.preview.internal ? "Note: " : "Reply: ") : null}
                      {item.preview.text}
                    </span>
                  </p>
                ) : null}
                <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <StatusBadge status={item.application.status as Parameters<typeof StatusBadge>[0]["status"]} />
                  <span>{item.application.serviceName}</span>
                  <span>·</span>
                  <span>{item.assignee ? (item.assignee.id === admin.adminId ? "Assigned to you" : `Assigned to ${item.assignee.fullName}`) : "Unassigned"}</span>
                  {!item.canMessageCustomer ? <span>· Notes only</span> : null}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pagination meta={pageMeta(filters.page, filters.pageSize, result.total)} path="/admin/communications" query={query} noun="conversations" />
    </>
  );
}

export default function CommunicationsPage({ searchParams }: PageProps<"/admin/communications">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <Conversations searchParams={searchParams as Promise<SearchParams>} />
    </Suspense>
  );
}
