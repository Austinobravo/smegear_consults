import { ScrollText, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { actorLabel, actorNames, describeAction } from "@/modules/administration/activity";
import { listAuditLogs } from "@/modules/administration/admin-api.service";
import { auditQuery } from "@/modules/administration/contracts";

export const metadata: Metadata = { title: "Audit log" };

const ACTOR_TYPES = [
  ["USER", "Customer"],
  ["ADMIN", "Staff"],
  ["API_CLIENT", "API partner"],
  ["SYSTEM", "System"],
] as const;

/** Metadata was redacted when it was written; it is shown compactly, never expanded into personal data. */
function MetadataSummary({ metadata }: { metadata: Record<string, unknown> | null }) {
  if (!metadata || Object.keys(metadata).length === 0) return <span className="text-slate-400">—</span>;
  const text = Object.entries(metadata)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" · ");
  return (
    <span className="line-clamp-2 max-w-md break-all font-mono text-xs text-slate-600" title={text}>
      {text}
    </span>
  );
}

async function AuditLog({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("audit.read")) return <NoAccess what="the audit log" />;
  const parsed = auditQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : auditQuery.parse({});
  const result = await listAuditLogs({
    ...filters,
    from: filters.from ? new Date(`${filters.from}T00:00:00Z`) : undefined,
    to: filters.to ? new Date(`${filters.to}T00:00:00Z`) : undefined,
  });
  const names = await actorNames(result.items);
  const applicationLink = (entry: (typeof result.items)[number]) =>
    entry.entityType === "RegistrationApplication" && entry.entityId ? `/admin/applications/${entry.entityId}` : null;

  return (
    <>
      <AdminPageHeader title="Audit log" description="Every sensitive action, newest first. Entries cannot be edited or deleted." />
      <form method="get" role="search" aria-label="Filter the audit log" className="mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Action starts with
          <Input name="action" defaultValue={filters.action ?? ""} placeholder="e.g. registration" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Who
          <Select name="actorType" defaultValue={filters.actorType ?? ""}>
            <option value="">Anyone</option>
            {ACTOR_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          From
          <Input name="from" type="date" defaultValue={filters.from ?? ""} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Before
          <Input name="to" type="date" defaultValue={filters.to ?? ""} />
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit">
            <Search aria-hidden="true" />
            Filter
          </Button>
          <Button asChild variant="ghost">
            <Link href="/admin/audit">Clear</Link>
          </Button>
        </div>
        {filters.entityId ? (
          <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-5">
            Showing entries for one record. <input type="hidden" name="entityId" value={filters.entityId} />
          </p>
        ) : null}
        {!parsed.success ? <p className="text-sm text-red-700 sm:col-span-2 lg:col-span-5">Some filters were not valid and were ignored.</p> : null}
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={ScrollText} title="No entries match" description="Try a wider date range or fewer filters." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Record</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((entry) => {
              const href = applicationLink(entry);
              return (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(entry.createdAt)}</TableCell>
                  <TableCell>{actorLabel(entry, names)}</TableCell>
                  <TableCell>
                    <span className="block font-medium text-slate-900">{describeAction(entry.action)}</span>
                    <span className="font-mono text-xs text-slate-500">{entry.action}</span>
                  </TableCell>
                  <TableCell>
                    {href ? (
                      <Link className="font-medium text-brand-700 underline-offset-2 hover:underline" href={href}>
                        Application
                      </Link>
                    ) : (
                      (entry.entityType ?? "—")
                    )}
                  </TableCell>
                  <TableCell>
                    <MetadataSummary metadata={entry.metadata} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pagination meta={result.meta} path="/admin/audit" query={query} noun="entries" />
    </>
  );
}

export default function AuditPage(props: PageProps<"/admin/audit">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AuditLog searchParams={props.searchParams} />
    </Suspense>
  );
}
