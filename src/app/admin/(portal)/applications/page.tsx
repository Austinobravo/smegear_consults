import { Download, FilePlus2, Inbox, Search, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { CHANNEL_LABELS, formatDate } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { getApiClientName } from "@/modules/administration/admin-api.service";
import { listAssignableStaff } from "@/modules/assignments/assignment.service";
import { WAITING_ON_LABELS } from "@/modules/events/waiting-on";
import { APPLICATION_CHANNELS, assigneeFilter, staffListQuery } from "@/modules/registrations/contracts";
import { listStaffApplications } from "@/modules/registrations/queries";
import { serviceCatalogue } from "@/registration-engine/catalogue";
import { APPLICATION_STATUSES, STATUS_META } from "@/registration-engine/status";

export const metadata: Metadata = { title: "Applications" };

const SORTS = [
  ["-createdAt", "Newest first"],
  ["createdAt", "Oldest first"],
  ["-submittedAt", "Recently submitted"],
  ["-updatedAt", "Recently updated"],
  ["reference", "Reference A–Z"],
] as const;

async function Applications({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="applications" />;
  const parsed = staffListQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : staffListQuery.parse({});
  const [result, staff] = await Promise.all([
    listStaffApplications({
      ...filters,
      createdFrom: filters.createdFrom ? new Date(`${filters.createdFrom}T00:00:00Z`) : undefined,
      createdTo: filters.createdTo ? new Date(`${filters.createdTo}T00:00:00Z`) : undefined,
      assignedAdminId: assigneeFilter(filters.assignee, admin.adminId),
    }),
    listAssignableStaff(),
  ]);
  const selectedStatuses = filters.status ?? [];
  const partnerName = filters.partner ? ((await getApiClientName(filters.partner)) ?? "Unknown partner") : null;
  const exportHref = withQuery("/api/v1/admin/registrations/export", query, { page: undefined, pageSize: undefined });

  return (
    <>
      <AdminPageHeader
        title="Applications"
        description="Search by reference, applicant name or email, or business name."
        actions={
          <>
            {admin.permissions.has("registrations.export") ? (
              <Button asChild variant="outline">
                <a href={exportHref} download>
                  <Download aria-hidden="true" />
                  Export CSV
                </a>
              </Button>
            ) : null}
            {admin.permissions.has("registrations.create_on_behalf") ? (
              <Button asChild>
                <Link href="/admin/applications/new">
                  <FilePlus2 aria-hidden="true" />
                  New application
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <form method="get" role="search" aria-label="Filter applications" className="mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 sm:col-span-2">
          Search
          <Input name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Reference, name, email or business" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Status
          <Select name="status" defaultValue={selectedStatuses.length === 1 ? selectedStatuses[0] : ""}>
            <option value="">{selectedStatuses.length > 1 ? `${selectedStatuses.length} statuses` : "Any status"}</option>
            {APPLICATION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_META[status].label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Service
          <Select name="service" defaultValue={filters.service ?? ""}>
            <option value="">Any service</option>
            {serviceCatalogue.map((service) => (
              <option key={service.slug} value={service.slug}>
                {service.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Created from
          <Input name="createdFrom" type="date" defaultValue={filters.createdFrom ?? ""} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Created before
          <Input name="createdTo" type="date" defaultValue={filters.createdTo ?? ""} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Channel
          <Select name="channel" defaultValue={filters.channel ?? ""}>
            <option value="">Any channel</option>
            {APPLICATION_CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {CHANNEL_LABELS[channel]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Assigned to
          <Select name="assignee" defaultValue={filters.assignee ?? ""}>
            <option value="">Anyone</option>
            <option value="me">Me</option>
            <option value="unassigned">Unassigned</option>
            {staff
              .filter((member) => member.id !== admin.adminId)
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.fullName}
                </option>
              ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Waiting on
          <Select name="waitingOn" defaultValue={filters.waitingOn ?? ""}>
            <option value="">Anyone</option>
            {(["STAFF", "CUSTOMER", "AUTHORITY", "NONE"] as const).map((value) => (
              <option key={value} value={value}>
                {WAITING_ON_LABELS[value]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Sort
          <Select name="sort" defaultValue={filters.sort}>
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        {filters.partner ? <input type="hidden" name="partner" value={filters.partner} /> : null}
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-2 lg:justify-end">
          {partnerName ? (
            <Link
              href={withQuery("/admin/applications", query, { partner: undefined, page: undefined })}
              className="mr-auto inline-flex items-center gap-1.5 self-center rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100"
              aria-label={`Remove the partner filter (${partnerName})`}
            >
              Partner: {partnerName}
              <X aria-hidden="true" className="size-3.5" />
            </Link>
          ) : null}
          <Button type="submit">
            <Search aria-hidden="true" />
            Apply filters
          </Button>
          <Button asChild variant="ghost">
            <Link href="/admin/applications">Clear</Link>
          </Button>
        </div>
        {!parsed.success ? <p className="text-sm text-red-700 sm:col-span-2 lg:col-span-6">Some filters were not valid and were ignored.</p> : null}
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={Inbox} title="No applications match" description="Try fewer filters or a different search." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference</TableHead>
              <TableHead>Applicant</TableHead>
              <TableHead>Service</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Assigned to</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Submitted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((app) => (
              <TableRow key={app.id}>
                <TableCell>
                  <Link href={`/admin/applications/${app.id}`} className="font-mono font-semibold whitespace-nowrap text-brand-800 hover:underline">
                    {app.reference}
                  </Link>
                </TableCell>
                <TableCell>
                  <p className="font-medium text-slate-900">{app.applicant?.fullName ?? "—"}</p>
                  {app.businessName ? <p className="text-xs text-slate-500">{app.businessName}</p> : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">{app.service.name}</TableCell>
                <TableCell>
                  <StatusBadge status={app.status} />
                  {app.waitingOn !== "NONE" ? <p className="mt-1 text-xs whitespace-nowrap text-slate-500">Waiting on {WAITING_ON_LABELS[app.waitingOn].toLowerCase()}</p> : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {app.assignee ? (app.assignee.id === admin.adminId ? "You" : app.assignee.fullName) : <Badge tone="warning">Unassigned</Badge>}
                </TableCell>
                <TableCell>{CHANNEL_LABELS[app.channel]}</TableCell>
                <TableCell className="whitespace-nowrap">{app.submittedAt ? formatDate(app.submittedAt) : <span className="text-slate-400">Not yet</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination meta={result.meta} path="/admin/applications" query={query} noun="applications" />
    </>
  );
}

export default function ApplicationsPage({ searchParams }: PageProps<"/admin/applications">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <Applications searchParams={searchParams} />
    </Suspense>
  );
}
