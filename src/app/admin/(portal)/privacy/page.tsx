import { FileLock2, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDate, formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { PrivacyRequestActions } from "@/components/admin/privacy-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { privacyRequestsQuery } from "@/modules/privacy/contracts";
import { listPrivacyRequests } from "@/modules/privacy/privacy.service";

export const metadata: Metadata = { title: "Privacy requests" };

const STATUS = {
  OPEN: { label: "Open", tone: "warning" },
  IN_PROGRESS: { label: "In progress", tone: "progress" },
  COMPLETED: { label: "Completed", tone: "success" },
  REJECTED: { label: "Declined", tone: "neutral" },
} as const;

async function PrivacyRequests({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("privacy.manage")) return <NoAccess what="privacy requests" />;
  const parsed = privacyRequestsQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : privacyRequestsQuery.parse({});
  const result = await listPrivacyRequests(filters);

  return (
    <>
      <AdminPageHeader
        title="Privacy requests"
        description="Customers' requests to delete their account. Reply within 30 days. Customers download their own data from their account, so access requests do not appear here."
      />
      <form method="get" aria-label="Filter privacy requests" className="mb-5 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 sm:w-60">
          Status
          <Select name="status" defaultValue={filters.status ?? ""}>
            <option value="">Any status</option>
            {Object.entries(STATUS).map(([value, meta]) => (
              <option key={value} value={value}>
                {meta.label}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit">
          <Search aria-hidden="true" />
          Filter
        </Button>
        <Button asChild variant="ghost">
          <Link href="/admin/privacy">Clear</Link>
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={FileLock2} title="No requests" description="Deletion requests from customers appear here." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Request</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Applications</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((item) => {
              const open = item.status === "OPEN" || item.status === "IN_PROGRESS";
              const due = new Date(new Date(item.createdAt).getTime() + 30 * 86_400_000).toISOString();
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    <span className="block font-mono font-semibold text-slate-900">{item.reference}</span>
                    <span className="text-xs text-slate-500">
                      Received {formatDateTime(item.createdAt)}
                      {open ? ` · reply by ${formatDate(due)}` : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    {item.customerName ? (
                      <>
                        <span className="block font-medium text-slate-900">{item.customerName}</span>
                        <span className="text-sm text-slate-600">{item.email}</span>
                      </>
                    ) : (
                      <span className="text-slate-500">Erased</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {open ? (
                      <span className="flex flex-col text-sm">
                        {item.applications.active ? (
                          <Link
                            className="font-medium text-accent-800 underline-offset-2 hover:underline"
                            href={`/admin/applications?q=${encodeURIComponent(item.email)}`}
                          >
                            {item.applications.active} in progress (must finish first)
                          </Link>
                        ) : null}
                        <span className="text-slate-600">
                          {item.applications.drafts} draft{item.applications.drafts === 1 ? "" : "s"} · {item.applications.closed} closed
                        </span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                    {!open && item.handledBy ? <span className="mt-1 block text-xs text-slate-500">by {item.handledBy}</span> : null}
                    {!open && item.notes ? <span className="mt-1 block max-w-xs text-xs text-slate-600">{item.notes}</span> : null}
                  </TableCell>
                  <TableCell className="text-right">
                    {open ? <PrivacyRequestActions requestId={item.id} reference={item.reference} {...item.applications} /> : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pagination meta={result.meta} path="/admin/privacy" query={query} noun="requests" />
    </>
  );
}

export default function PrivacyRequestsPage(props: PageProps<"/admin/privacy">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <PrivacyRequests searchParams={props.searchParams} />
    </Suspense>
  );
}
