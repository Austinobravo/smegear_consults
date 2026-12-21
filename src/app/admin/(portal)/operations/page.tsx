import { Activity, BellRing } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { ServiceBars } from "@/components/admin/charts";
import { formatDateTime } from "@/components/admin/format";
import { DecideAlert } from "@/components/admin/management";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { cn } from "@/lib/utils";
import { listAssignableStaff } from "@/modules/assignments/assignment.service";
import { type AlertView, listAlerts } from "@/modules/management/alerts.service";
import { ALERT_STATUS_LABELS } from "@/modules/management/alert-types";
import { alertsQuery } from "@/modules/management/contracts";
import { operationsQuery, rangeFrom } from "@/modules/operations/contracts";
import { healthReport, operationsReport } from "@/modules/operations/metrics.service";
import { STATUS_META } from "@/registration-engine/status";

export const metadata: Metadata = { title: "Operations" };

const TABS = { overview: "Overview", alerts: "Alerts to management", health: "Health" } as const;
type Tab = keyof typeof TABS;

const count = (n: number) => n.toLocaleString("en-GB");
/** Working minutes as "45 min" or "3 h 20 min". */
function workTime(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
const hours = (h: number | null) => (h === null ? "—" : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);
const percent = (p: number | null) => (p === null ? "—" : `${p}%`);

function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: "warning" | "danger" }) {
  return (
    <div className="flex min-w-0 flex-col-reverse gap-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <dt className="text-sm text-slate-600">
        {label}
        {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      </dt>
      <dd className={cn("text-2xl font-bold tabular-nums text-slate-900", tone === "danger" && "text-red-700", tone === "warning" && "text-accent-800")}>{value}</dd>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={title.replace(/\W+/g, "-").toLowerCase()} className="flex flex-col gap-3">
      <div>
        <h2 id={title.replace(/\W+/g, "-").toLowerCase()} className="text-lg font-bold">
          {title}
        </h2>
        {description ? <p className="text-sm text-slate-600">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

const field = "flex min-w-0 flex-col gap-1 text-sm font-medium text-slate-700";

async function Overview({ query }: { query: SearchParams }) {
  const parsed = operationsQuery.safeParse(Object.fromEntries(Object.entries(query).filter(([k, v]) => k !== "tab" && k !== "page" && typeof v === "string" && v !== "")));
  const filters = parsed.success ? parsed.data : {};
  const range = rangeFrom(filters);
  const [report, services, staff] = await Promise.all([
    operationsReport({ ...range, serviceId: filters.serviceId, staffId: filters.staffId, status: filters.status, channel: filters.channel, priority: filters.priority }),
    getDb().registrationService.findMany({ select: { id: true, name: true }, orderBy: { displayOrder: "asc" } }),
    listAssignableStaff(),
  ]);
  const lagosDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
  const shownFrom = lagosDay(range.from);
  const shownTo = lagosDay(new Date(range.to.getTime() - 1));
  const { communication: c, applications: a, followUps: f } = report;

  return (
    <div className="flex flex-col gap-8">
      <form method="get" aria-label="Filters" className="grid gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-4">
        <label className={field}>
          From
          <Input type="date" name="from" defaultValue={shownFrom} />
        </label>
        <label className={field}>
          To
          <Input type="date" name="to" defaultValue={shownTo} />
        </label>
        <label className={field}>
          Service
          <Select name="serviceId" defaultValue={filters.serviceId ?? ""}>
            <option value="">All services</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          Staff member
          <Select name="staffId" defaultValue={filters.staffId ?? ""}>
            <option value="">Everyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          Status
          <Select name="status" defaultValue={filters.status ?? ""}>
            <option value="">Any status</option>
            {(Object.keys(STATUS_META) as (keyof typeof STATUS_META)[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          Channel
          <Select name="channel" defaultValue={filters.channel ?? ""}>
            <option value="">All channels</option>
            <option value="PORTAL">Portal</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="EMAIL">Email</option>
          </Select>
        </label>
        <label className={field}>
          Priority
          <Select name="priority" defaultValue={filters.priority ?? ""}>
            <option value="">Any priority</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="NORMAL">Normal</option>
            <option value="LOW">Low</option>
          </Select>
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit">Apply</Button>
          <Button asChild variant="ghost">
            <Link href="/admin/operations">Reset</Link>
          </Button>
        </div>
        {!parsed.success ? (
          <p role="alert" className="text-sm font-medium text-red-700 sm:col-span-full">
            Some filters were not valid and were ignored.
          </p>
        ) : null}
      </form>

      <Section title="Applications" description={`Submitted and completed between ${shownFrom} and ${shownTo}; the rest as they stand now.`}>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Stat label="Submitted" value={count(a.submitted)} />
          <Stat label="Completed" value={count(a.completed)} />
          <Stat label="Waiting on our team" value={count(a.awaitingStaff)} />
          <Stat label="Waiting on applicants" value={count(a.awaitingApplicants)} />
          <Stat label="Waiting on agencies" value={count(a.awaitingAgencies)} />
          <Stat label="Overdue" value={count(a.overdue)} tone={a.overdue ? "danger" : undefined} />
          <Stat label="Unassigned" value={count(a.unassigned)} tone={a.unassigned ? "warning" : undefined} />
        </dl>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Average time to complete" value={a.avgDaysToComplete === null ? "—" : `${a.avgDaysToComplete} days`} hint="Submission to completion, all parties" />
          <Stat label="Of which with our team" value={hours(a.avgStaffHoursToComplete)} hint="Working hours; applicant and agency waits excluded" />
        </dl>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <h3 className="font-semibold">Submitted by service</h3>
            {a.byService.length ? <ServiceBars data={a.byService} label="Applications submitted per service in the range" /> : <p className="text-sm text-slate-600">No submissions in this range.</p>}
          </CardContent>
        </Card>
      </Section>

      <Section title="Communication" description="First responses are measured in working hours, from an applicant's first message to our first reply.">
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
          <Stat label="Conversations started" value={count(c.conversations)} />
          <Stat label="Open" value={count(c.open)} />
          <Stat label="Waiting for our reply" value={count(c.awaitingReply)} tone={c.awaitingReply ? "warning" : undefined} />
          <Stat label="No one responsible" value={count(c.unassigned)} />
          <Stat label="Average first response" value={workTime(c.avgFirstResponseMinutes)} hint={c.unansweredFirstMessages ? `${c.unansweredFirstMessages} not answered yet` : undefined} />
          <Stat label="Average time to resolve" value={hours(c.avgResolutionHours)} />
          <Stat label="WhatsApp delivered" value={percent(c.whatsapp.deliveryRate)} hint={`${count(c.whatsapp.delivered)} of ${count(c.whatsapp.sent)} sent`} />
          <Stat label="Failed notifications" value={count(c.failedNotifications.email + c.failedNotifications.whatsapp)} hint={`${c.failedNotifications.email} email, ${c.failedNotifications.whatsapp} WhatsApp`} tone={c.failedNotifications.email + c.failedNotifications.whatsapp ? "danger" : undefined} />
          <Stat label="Applicants who responded" value={percent(c.applicantResponseRate)} hint="To action needed and questions" />
        </dl>
        {c.messagesByChannel.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead className="text-right">From applicants</TableHead>
                <TableHead className="text-right">From our team</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {c.messagesByChannel.map((m) => (
                <TableRow key={m.channel}>
                  <TableCell>{{ PORTAL: "Portal", WHATSAPP: "WhatsApp", EMAIL: "Email", SYSTEM: "System" }[m.channel]}</TableCell>
                  <TableCell className="text-right tabular-nums">{count(m.fromApplicants)}</TableCell>
                  <TableCell className="text-right tabular-nums">{count(m.fromStaff)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </Section>

      <Section title="Follow-ups">
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Open" value={count(f.open)} />
          <Stat label="Overdue" value={count(f.overdue)} tone={f.overdue ? "danger" : undefined} />
          <Stat label="Completed" value={count(f.completed)} />
          <Stat
            label="Escalations"
            value={count(f.escalated)}
            hint={f.escalationsByLevel.length ? f.escalationsByLevel.map((l) => `level ${l.level}: ${l.count}`).join(", ") : undefined}
          />
          <Stat label="Average time to complete" value={hours(f.avgHoursToComplete)} />
        </dl>
        <p className="text-sm text-slate-600">
          <Link href="/admin/follow-ups?view=overdue" className="font-medium text-brand-700 hover:underline">
            See overdue follow-ups
          </Link>
        </p>
      </Section>

      <Section
        title="Staff"
        description="Workload and responsiveness. Time with our team counts working hours only, so applicant and agency waits never count against anyone. Leave is not recorded here: read the figures with that in mind."
      >
        {report.staff.length ? (
          <>
            <Card>
              <CardContent className="flex flex-col gap-3">
                <h3 className="font-semibold">Open applications per person</h3>
                <ServiceBars data={report.staff.map((s) => ({ name: s.name, count: s.openAssigned }))} label="Open applications assigned to each staff member" />
              </CardContent>
            </Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff member</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                  <TableHead className="text-right">Completed</TableHead>
                  <TableHead className="text-right">Awaiting reply</TableHead>
                  <TableHead className="text-right">Overdue follow-ups</TableHead>
                  <TableHead className="text-right">First response</TableHead>
                  <TableHead className="text-right">Time per completion</TableHead>
                  <TableHead className="text-right">Handed on</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.staff.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <span className="font-medium text-slate-900">{s.name}</span>
                      <span className="block text-xs text-slate-500">{s.role}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{count(s.openAssigned)}</TableCell>
                    <TableCell className="text-right tabular-nums">{count(s.completed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{count(s.awaitingReply)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", s.overdueFollowUps && "font-semibold text-red-700")}>{count(s.overdueFollowUps)}</TableCell>
                    <TableCell className="text-right tabular-nums">{workTime(s.avgFirstResponseMinutes)}</TableCell>
                    <TableCell className="text-right tabular-nums">{hours(s.avgStaffHours)}</TableCell>
                    <TableCell className="text-right tabular-nums">{count(s.reassignedAway)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        ) : (
          <p className="text-sm text-slate-600">No staff match these filters.</p>
        )}
      </Section>
    </div>
  );
}

const ALERT_TONE = { PENDING_APPROVAL: "warning", REJECTED: "neutral", SENT: "success", NO_RECIPIENTS: "neutral" } as const;
const DELIVERY_LABEL: Record<string, string> = {
  QUEUED: "queued",
  PROCESSING: "sending",
  ACCEPTED: "sent",
  SENT: "sent",
  DELIVERED: "delivered",
  READ: "read",
  FAILED: "failed",
  REJECTED: "refused",
  CANCELLED: "cancelled",
  PENDING: "queued",
  SENDING: "sending",
  DEAD: "failed",
};
const deliverySummary = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([status, n]) => `${n} ${DELIVERY_LABEL[status] ?? status.toLowerCase()}`)
    .join(", ");

async function Alerts({ query, actor }: { query: SearchParams; actor: { adminId: string } }) {
  const parsed = alertsQuery.safeParse({ page: query.page, pageSize: "20", view: typeof query.view === "string" ? query.view : undefined });
  const q = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
  const view: AlertView = q.view ?? "all";
  const { items, total } = await listAlerts(actor, { ...q, view });
  const views: [AlertView, string][] = [
    ["all", "All"],
    ["pending", "Waiting for approval"],
    ["sent", "Sent"],
  ];
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Alerts" className="relative flex gap-2 overflow-x-auto pb-1 text-sm">
        {views.map(([v, label]) => (
          <Link
            key={v}
            href={withQuery("/admin/operations", { tab: "alerts" }, { view: v === "all" ? undefined : v })}
            aria-current={view === v ? "page" : undefined}
            className="shrink-0 rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
          >
            {label}
          </Link>
        ))}
      </nav>
      {items.length === 0 ? (
        <EmptyState icon={BellRing} title="No alerts" description={view === "pending" ? "No escalations are waiting for approval." : "Alerts to management appear here."} />
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 rounded-2xl bg-white ring-1 ring-slate-200">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{item.typeLabel}</span>
                  <Badge tone={ALERT_TONE[item.status]}>{ALERT_STATUS_LABELS[item.status]}</Badge>
                  {item.level ? <Badge tone="danger">Level {item.level}</Badge> : null}
                </p>
                <p className="text-sm whitespace-pre-wrap text-slate-700">{item.reason}</p>
                <p className="flex flex-wrap gap-x-2 text-xs text-slate-500">
                  {item.reference ? (
                    <Link href={`/admin/applications/${item.applicationId}`} className="font-mono font-semibold text-brand-700 hover:underline">
                      {item.reference}
                    </Link>
                  ) : null}
                  {item.serviceName ? <span>{item.serviceName}</span> : null}
                  <span>{item.createdBy ? `By ${item.createdBy}` : "Automatic"}</span>
                  <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt.toISOString())}</time>
                </p>
                {item.decidedBy ? (
                  <p className="text-xs text-slate-500">
                    {item.status === "REJECTED" ? "Rejected" : "Approved"} by {item.decidedBy}
                    {item.decisionNote ? `: ${item.decisionNote}` : ""}
                  </p>
                ) : null}
                {item.status === "SENT" || item.status === "NO_RECIPIENTS" ? (
                  <p className="text-xs text-slate-500">
                    {item.recipients ? `To ${item.recipients} recipient${item.recipients === 1 ? "" : "s"}` : "No recipient wanted this alert"}
                    {Object.keys(item.deliveries.whatsapp).length ? ` · WhatsApp: ${deliverySummary(item.deliveries.whatsapp)}` : ""}
                    {Object.keys(item.deliveries.email).length ? ` · Email: ${deliverySummary(item.deliveries.email)}` : ""}
                  </p>
                ) : null}
              </div>
              {item.status === "PENDING_APPROVAL" && !item.createdByMe ? <DecideAlert id={item.id} label={`${item.typeLabel}${item.reference ? `, ${item.reference}` : ""}`} /> : null}
              {item.status === "PENDING_APPROVAL" && item.createdByMe ? <p className="text-xs text-slate-500">Someone else must approve your escalation.</p> : null}
            </li>
          ))}
        </ul>
      )}
      <Pagination meta={{ page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) }} path="/admin/operations" query={query} noun="alerts" />
    </div>
  );
}

async function Health() {
  const h = await healthReport();
  const minutesAgo = (d: Date | null) => (d ? formatDateTime(d.toISOString()) : "Never");
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Emails waiting" value={count(h.email.pending)} hint={h.email.oldestPendingMinutes !== null ? `Oldest ${workTime(h.email.oldestPendingMinutes)}` : undefined} />
        <Stat label="Emails retrying" value={count(h.email.retrying)} tone={h.email.retrying ? "warning" : undefined} />
        <Stat label="Emails failed (24 h)" value={count(h.email.deadLastDay)} tone={h.email.deadLastDay ? "danger" : undefined} />
        <Stat label="WhatsApp queued" value={h.whatsapp.configured ? count(h.whatsapp.queued) : "Off"} hint={h.whatsapp.configured ? undefined : "Not configured"} />
        <Stat label="WhatsApp failed (24 h)" value={count(h.whatsapp.failedLastDay)} tone={h.whatsapp.failedLastDay ? "danger" : undefined} />
        <Stat label="Events failed" value={count(h.events.failed)} hint={`${h.events.pending} waiting`} tone={h.events.failed ? "danger" : undefined} />
      </dl>
      <Section title="Scheduled jobs" description="Run by the external scheduler with the cron secret. A job that has not run when expected is marked late.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Job</TableHead>
              <TableHead>Last started</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Took</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {h.jobs.map((j) => (
              <TableRow key={j.name}>
                <TableCell>
                  <span className="font-medium text-slate-900">{j.label}</span>
                  <span className="block font-mono text-xs text-slate-500">{j.name}</span>
                </TableCell>
                <TableCell>{minutesAgo(j.lastStartedAt)}</TableCell>
                <TableCell>
                  {j.stale ? <Badge tone="danger">Late</Badge> : j.ok === false ? <Badge tone="danger">Failed{j.error ? ` (${j.error})` : ""}</Badge> : <Badge tone="success">OK</Badge>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{j.durationMs === null ? "—" : `${(j.durationMs / 1000).toFixed(1)} s`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
      <p className="text-sm text-slate-600">
        {h.approvalsWaiting ? `${h.approvalsWaiting} escalation${h.approvalsWaiting === 1 ? "" : "s"} waiting for approval. ` : ""}
        Retry failed emails and events on{" "}
        <Link href="/admin/deliveries" className="font-medium text-brand-700 hover:underline">
          Deliveries
        </Link>
        .
      </p>
    </div>
  );
}

async function Operations({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  const canReport = admin.permissions.has("analytics.read");
  const canApprove = admin.permissions.has("management.approve");
  if (!canReport && !canApprove) return <NoAccess what="operations" />;
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => (t === "alerts" ? canApprove : canReport));
  const requested = typeof query.tab === "string" ? query.tab : tabs[0];
  const tab = (tabs as string[]).includes(requested!) ? (requested as Tab) : tabs[0]!;
  return (
    <>
      <AdminPageHeader
        title="Communications & operations"
        description="How applications, messages and follow-ups are going, who is carrying what, alerts to management, and whether the background jobs are running."
        actions={
          admin.permissions.has("management.alerts") ? (
            <Link href="/admin/settings/management" className="text-sm font-semibold text-brand-700 hover:underline">
              Management alert recipients
            </Link>
          ) : null
        }
      />
      <nav aria-label="Operations" className="relative mb-6 flex gap-2 overflow-x-auto pb-1 text-sm">
        {tabs.map((t) => (
          <Link
            key={t}
            href={t === "overview" ? withQuery("/admin/operations", query, { tab: undefined, view: undefined, page: undefined }) : `/admin/operations?tab=${t}`}
            aria-current={tab === t ? "page" : undefined}
            className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
          >
            {t === "health" ? <Activity aria-hidden="true" className="size-4" /> : null}
            {TABS[t]}
          </Link>
        ))}
      </nav>
      {tab === "overview" ? <Overview query={query} /> : tab === "alerts" ? <Alerts query={query} actor={{ adminId: admin.adminId }} /> : <Health />}
    </>
  );
}

export default function OperationsPage({ searchParams }: PageProps<"/admin/operations">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem]" />}>
      <Operations searchParams={searchParams as Promise<SearchParams>} />
    </Suspense>
  );
}
