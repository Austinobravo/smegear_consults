import { Activity, ArrowRight, ChartColumn, CircleCheck, CircleX, Clock, FilePlus2, FileSearch, Inbox, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DailyColumns, ServiceBars } from "@/components/admin/charts";
import { CHANNEL_LABELS, formatDateTime } from "@/components/admin/format";
import { Reveal } from "@/components/motion/reveal";
import { PortalHeader } from "@/components/portal/portal-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { imagery } from "@/config/imagery";
import { requireAdmin } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { actorLabel, actorNames, describeAction } from "@/modules/administration/activity";
import { analyticsSummary, listAuditLogs } from "@/modules/administration/admin-api.service";
import { getAdminSummary } from "@/modules/administration/staff.service";
import { listStaffApplications } from "@/modules/registrations/queries";

export const metadata: Metadata = { title: "Dashboard" };

async function Overview() {
  const admin = await requireAdmin();
  const can = (permission: Parameters<typeof admin.permissions.has>[0]) => admin.permissions.has(permission);
  const [summary, analytics, recent, activity] = await Promise.all([
    getAdminSummary(admin.adminId),
    can("analytics.read") ? analyticsSummary() : null,
    can("registrations.read")
      ? listStaffApplications({ page: 1, pageSize: 6, sort: "-submittedAt", status: ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED"] })
      : null,
    can("audit.read") ? listAuditLogs({ page: 1, pageSize: 8, actorType: "ADMIN" }) : null,
  ]);
  const names = activity ? await actorNames(activity.items) : new Map<string, string>();

  const tiles = analytics
    ? [
        { label: "Total applications", value: analytics.total, icon: ChartColumn, tone: "bg-brand-50 text-brand-700" },
        { label: "Waiting for review", value: analytics.pending, icon: Inbox, tone: "bg-sky-50 text-sky-700", href: "/admin/applications?status=SUBMITTED&status=RESUBMITTED" },
        { label: "Under review", value: analytics.byStatus.UNDER_REVIEW, icon: FileSearch, tone: "bg-indigo-50 text-indigo-700", href: "/admin/applications?status=UNDER_REVIEW" },
        { label: "Waiting on applicant", value: analytics.byStatus.ACTION_REQUIRED, icon: TriangleAlert, tone: "bg-amber-50 text-amber-700", href: "/admin/applications?status=ACTION_REQUIRED" },
        { label: "Approved", value: analytics.byStatus.APPROVED + analytics.byStatus.COMPLETED, icon: CircleCheck, tone: "bg-emerald-50 text-emerald-700", href: "/admin/applications?status=APPROVED&status=COMPLETED" },
        { label: "Rejected", value: analytics.byStatus.REJECTED, icon: CircleX, tone: "bg-rose-50 text-rose-700", href: "/admin/applications?status=REJECTED" },
      ]
    : [];

  return (
    <div className="flex flex-col gap-8">
      <PortalHeader
        eyebrow={summary?.roleName}
        title={`Welcome, ${summary?.fullName.split(" ")[0] ?? "back"}`}
        description="Applications waiting for you, how the month is going, and what the team has been doing."
        photo={imagery.staff}
      >
        {can("registrations.read") ? (
          <Button asChild variant="accent">
            <Link href="/admin/applications?status=SUBMITTED&status=RESUBMITTED">
              <Clock aria-hidden="true" />
              Review queue
            </Link>
          </Button>
        ) : null}
        {can("registrations.create_on_behalf") ? (
          <Button asChild variant="inverse">
            <Link href="/admin/applications/new">
              <FilePlus2 aria-hidden="true" />
              New application
            </Link>
          </Button>
        ) : null}
      </PortalHeader>

      {analytics ? (
        <>
          <Reveal as="dl" stagger y={20} className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            {tiles.map((tile) => (
              <div key={tile.label} className="relative flex flex-col-reverse gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-shadow hover:shadow-md">
                <dt className="text-sm text-slate-600">
                  {tile.href ? (
                    // Stretched link: the whole tile is clickable, and the dl keeps only dt/dd children.
                    <Link href={tile.href} className="after:absolute after:inset-0 after:rounded-2xl hover:text-brand-700">
                      {tile.label}
                    </Link>
                  ) : (
                    tile.label
                  )}
                </dt>
                <dd className="flex items-center gap-3 text-2xl font-bold tabular-nums text-slate-900">
                  <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", tile.tone)}>
                    <tile.icon aria-hidden="true" className="size-5" />
                  </span>
                  {tile.value.toLocaleString("en-GB")}
                </dd>
              </div>
            ))}
          </Reveal>

          <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
            <Reveal>
              <Card className="h-full">
                <CardContent className="flex flex-col gap-4">
                  <div>
                    <h2 className="text-lg font-bold">Submissions, last 30 days</h2>
                    <p className="text-sm text-slate-600">
                      {analytics.submissionsLast30Days.reduce((sum, d) => sum + d.count, 0).toLocaleString("en-GB")} applications submitted.
                    </p>
                  </div>
                  <DailyColumns data={analytics.submissionsLast30Days} label="Applications submitted per day over the last 30 days" />
                </CardContent>
              </Card>
            </Reveal>
            <Reveal delay={0.1}>
              <Card className="h-full">
                <CardContent className="flex flex-col gap-4">
                  <div>
                    <h2 className="text-lg font-bold">By service</h2>
                    <p className="text-sm text-slate-600">All applications, including drafts.</p>
                  </div>
                  <ServiceBars data={analytics.byService} label="Applications per service" />
                </CardContent>
              </Card>
            </Reveal>
          </div>
        </>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        {recent ? (
          <Reveal>
            <Card className="h-full">
              <CardContent className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-bold">Recent submissions</h2>
                  <Link href="/admin/applications" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
                    All applications <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </div>
                {recent.items.length === 0 ? (
                  <EmptyState icon={Inbox} title="Nothing open" description="New submissions appear here." />
                ) : (
                  <ul className="flex flex-col divide-y divide-slate-100">
                    {recent.items.map((app) => (
                      <li key={app.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <Link href={`/admin/applications/${app.id}`} className="font-mono text-sm font-semibold text-brand-800 hover:underline">
                            {app.reference}
                          </Link>
                          <p className="truncate text-sm text-slate-600">
                            {app.service.name} · {app.applicant?.fullName ?? "Unknown applicant"} · {CHANNEL_LABELS[app.channel]}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <StatusBadge status={app.status} />
                          <span className="text-xs text-slate-500">{formatDateTime(app.submittedAt)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </Reveal>
        ) : null}

        {activity ? (
          <Reveal delay={0.1}>
            <Card className="h-full">
              <CardContent className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-lg font-bold">
                    <Activity aria-hidden="true" className="size-5 text-brand-600" />
                    Team activity
                  </h2>
                  <Link href="/admin/audit" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
                    Audit log <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </div>
                {activity.items.length === 0 ? (
                  <EmptyState icon={Activity} title="No staff activity yet" description="Staff actions are recorded here." />
                ) : (
                  <ul className="flex flex-col gap-3">
                    {activity.items.map((entry) => (
                      <li key={entry.id} className="text-sm">
                        <span className="font-semibold text-slate-900">{actorLabel(entry, names)}</span>{" "}
                        <span className="text-slate-700">{describeAction(entry.action)}</span>
                        {typeof entry.metadata?.reference === "string" ? (
                          <span className="font-mono text-xs text-slate-500"> · {entry.metadata.reference}</span>
                        ) : null}
                        <span className="block text-xs text-slate-500">{formatDateTime(entry.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </Reveal>
        ) : null}
      </div>
    </div>
  );
}

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Overview />
    </Suspense>
  );
}
