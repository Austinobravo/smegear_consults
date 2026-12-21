import { BellRing, ListChecks } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { AcknowledgeEscalation, FollowUpActions } from "@/components/admin/follow-ups";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac/permissions";
import { cn } from "@/lib/utils";
import { escalationsQuery, followUpsQuery } from "@/modules/follow-ups/contracts";
import { type FollowUpView, LEVEL_LABELS, MANAGER_VIEWS, STATUS_LABELS } from "@/modules/follow-ups/kinds";
import { countFollowUps, listEscalations, listFollowUps } from "@/modules/follow-ups/tasks.service";

export const metadata: Metadata = { title: "Follow-ups" };

const VIEW_LABELS: Record<FollowUpView | "escalations", string> = {
  mine: "Mine",
  overdue: "Overdue",
  escalations: "Escalations",
  all: "All open",
  unassigned: "Unassigned",
  customer: "Waiting on applicants",
  agency: "Waiting on agencies",
  closed: "Closed",
};

const EMPTY: Record<FollowUpView | "escalations", string> = {
  mine: "Nothing is due from you. Follow-ups appear here when applications need attention.",
  overdue: "Nothing is overdue.",
  escalations: "No open escalations.",
  all: "No open follow-ups.",
  unassigned: "Every open follow-up has an owner.",
  customer: "No applicant is being reminded.",
  agency: "No application is waiting on an agency.",
  closed: "No follow-ups closed in the last 90 days.",
};

const PRIORITY_TONE = { LOW: "neutral", NORMAL: "neutral", HIGH: "warning", URGENT: "danger" } as const;
const LEVEL_TONE = ["neutral", "warning", "danger", "danger"] as const;

async function FollowUps({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="follow-ups" />;
  const manages = admin.permissions.has("followups.manage");
  const actor = { adminId: admin.adminId, permissions: admin.permissions };
  const requested = typeof query.view === "string" ? query.view : "mine";
  const views: (FollowUpView | "escalations")[] = manages ? ["mine", "overdue", "escalations", "all", "unassigned", "customer", "agency", "closed"] : ["mine", "closed"];
  const view = (views as string[]).includes(requested) ? (requested as FollowUpView | "escalations") : "mine";
  const now = new Date();
  const counts = await countFollowUps(actor, now);

  return (
    <>
      <AdminPageHeader
        title="Follow-ups"
        description={
          manages
            ? "Work that is due, applicants being reminded, and anything escalated. Follow-ups open and close by themselves as applications move."
            : "What is due from you. Follow-ups open and close by themselves as your applications move."
        }
        actions={
          admin.permissions.has("followups.settings") ? (
            <Link href="/admin/settings/follow-ups" className="text-sm font-semibold text-brand-700 hover:underline">
              Timings and calendar
            </Link>
          ) : null
        }
      />
      <nav aria-label="Follow-ups" className="relative mb-5 flex gap-2 overflow-x-auto pb-1 text-sm">
        {views.map((v) => (
          <Link
            key={v}
            href={withQuery("/admin/follow-ups", query, { view: v === "mine" ? undefined : v, page: undefined })}
            aria-current={view === v ? "page" : undefined}
            className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
          >
            {VIEW_LABELS[v]}
            {v !== "escalations" && v !== "closed" && counts[v] ? (
              <span className={cn("rounded-full px-1.5 text-xs font-bold", v === "overdue" ? "bg-red-600 text-white" : "bg-accent-500 text-brand-950")}>
                {counts[v]}
                <span className="sr-only"> follow-ups</span>
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      {view === "escalations" ? <Escalations query={query} /> : <TaskList view={view} query={query} actor={actor} manages={manages} now={now} />}
    </>
  );
}

async function TaskList({
  view,
  query,
  actor,
  manages,
  now,
}: {
  view: FollowUpView;
  query: SearchParams;
  actor: { adminId: string; permissions: ReadonlySet<Permission> };
  manages: boolean;
  now: Date;
}) {
  const parsed = followUpsQuery.safeParse({ page: query.page, pageSize: "25", view });
  const filters = parsed.success ? parsed.data : followUpsQuery.parse({ pageSize: "25", view });
  const result = await listFollowUps(actor, filters, now);
  if (!result.ok || (MANAGER_VIEWS.has(view) && !manages)) return <NoAccess what="these follow-ups" />;
  if (result.items.length === 0) return <EmptyState icon={ListChecks} title="Nothing here" description={EMPTY[view]} />;
  return (
    <>
      <ul className="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
        {result.items.map((item) => {
          const open = item.completedAt === null;
          const late = open && item.dueAt < now;
          const canAct = open && (item.owner?.id === actor.adminId || manages);
          return (
            <li key={item.id} className={cn("flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between", item.escalationLevel >= 2 && open && "bg-red-50/40")}>
              <div className="flex min-w-0 flex-col gap-1.5">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{item.kindLabel}</span>
                  <Badge tone={open ? (late ? "danger" : item.status === "IN_PROGRESS" ? "progress" : "info") : "success"}>{STATUS_LABELS[item.status]}</Badge>
                  {open && item.escalationLevel > 0 ? <Badge tone={LEVEL_TONE[item.escalationLevel]}>{LEVEL_LABELS[item.escalationLevel]}</Badge> : null}
                  {item.priority !== "NORMAL" ? <Badge tone={PRIORITY_TONE[item.priority]}>{item.priority === "LOW" ? "Low priority" : item.priority === "HIGH" ? "High priority" : "Urgent"}</Badge> : null}
                </p>
                <p className="text-sm text-slate-700">{item.reason}</p>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <Link href={`/admin/applications/${item.applicationId}`} className="font-mono font-semibold text-brand-700 hover:underline">
                    {item.reference}
                  </Link>
                  <span>
                    {item.serviceName}
                    {item.applicantName ? `, ${item.applicantName}` : ""}
                  </span>
                  <span>·</span>
                  <span>{item.owner ? (item.owner.id === actor.adminId ? "Yours" : item.owner.fullName) : item.kind === "DRAFT_INACTIVE" ? "Applicant only" : "No owner"}</span>
                  <span>·</span>
                  {open ? (
                    <span className={cn(late && "font-semibold text-red-700")}>
                      {late ? "Was due" : "Due"} <time dateTime={item.dueAt.toISOString()}>{formatDateTime(item.dueAt.toISOString())}</time>
                    </span>
                  ) : (
                    <span>
                      Closed <time dateTime={item.completedAt!.toISOString()}>{formatDateTime(item.completedAt!.toISOString())}</time>
                      {item.resolution ? `: ${item.resolution}` : ""}
                      {item.completedBy ? ` (${item.completedBy})` : ""}
                    </span>
                  )}
                  {item.reminders > 0 ? <span>· {item.reminders === 1 ? "1 reminder sent" : `${item.reminders} reminders sent`}</span> : null}
                </p>
              </div>
              {canAct ? <FollowUpActions id={item.id} label={`${item.kindLabel}, ${item.reference}`} acknowledged={Boolean(item.acknowledgedAt)} /> : null}
            </li>
          );
        })}
      </ul>
      <Pagination meta={result.meta} path="/admin/follow-ups" query={query} noun="follow-ups" />
    </>
  );
}

async function Escalations({ query }: { query: SearchParams }) {
  const parsed = escalationsQuery.safeParse({ page: query.page, pageSize: "25" });
  const result = await listEscalations(parsed.success ? parsed.data : escalationsQuery.parse({ pageSize: "25" }));
  if (result.items.length === 0) return <EmptyState icon={BellRing} title="Nothing escalated" description={EMPTY.escalations} />;
  return (
    <>
      <ul className="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
        {result.items.map((item) => (
          <li key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone={LEVEL_TONE[item.level]}>Level {item.level}</Badge>
                <span className="font-semibold text-slate-900">{item.kindLabel}</span>
              </p>
              <p className="text-sm text-slate-700">{item.reason}</p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <Link href={`/admin/applications/${item.applicationId}`} className="font-mono font-semibold text-brand-700 hover:underline">
                  {item.reference}
                </Link>
                <span>{item.serviceName}</span>
                <span>·</span>
                <span>{item.owner ? `Owner: ${item.owner.fullName}` : "No owner"}</span>
                <span>·</span>
                <span>
                  {item.trigger}, <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt.toISOString())}</time>
                </span>
              </p>
            </div>
            <AcknowledgeEscalation id={item.id} label={`${item.kindLabel}, ${item.reference}`} />
          </li>
        ))}
      </ul>
      <Pagination meta={result.meta} path="/admin/follow-ups" query={query} noun="escalations" />
    </>
  );
}

export default function FollowUpsPage({ searchParams }: PageProps<"/admin/follow-ups">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <FollowUps searchParams={searchParams as Promise<SearchParams>} />
    </Suspense>
  );
}
