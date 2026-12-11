import { Search, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDate, formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { listCustomers } from "@/modules/administration/admin-api.service";
import { customersQuery } from "@/modules/administration/contracts";

export const metadata: Metadata = { title: "Customers" };

async function Customers({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="customers" />;
  const parsed = customersQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : customersQuery.parse({});
  const result = await listCustomers(filters);

  return (
    <>
      <AdminPageHeader title="Customers" description="People with an SME GEAR account. Guests who applied without an account are not listed here." />
      <form method="get" role="search" aria-label="Search customers" className="mb-5 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-end">
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium text-slate-700">
          Search
          <Input name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Name or email" />
        </label>
        <Button type="submit">
          <Search aria-hidden="true" />
          Search
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={Users} title="No customers found" description={filters.q ? "Try a different name or email." : "Nobody has created an account yet."} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Applications</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Last sign-in</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((customer) => (
              <TableRow key={customer.id}>
                <TableCell className="font-medium text-slate-900">{customer.fullName}</TableCell>
                <TableCell>
                  <span className="flex flex-wrap items-center gap-2">
                    {customer.email}
                    {customer.emailVerified ? null : <Badge tone="warning">Unverified</Badge>}
                  </span>
                </TableCell>
                <TableCell>{customer.phone ?? "—"}</TableCell>
                <TableCell>
                  {customer.applications > 0 ? (
                    <Link className="font-medium text-brand-700 underline-offset-2 hover:underline" href={withQuery("/admin/applications", {}, { q: customer.email })}>
                      {customer.applications}
                    </Link>
                  ) : (
                    0
                  )}
                </TableCell>
                <TableCell>{formatDate(customer.createdAt)}</TableCell>
                <TableCell>{formatDateTime(customer.lastLoginAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination meta={result.meta} path="/admin/customers" query={query} noun="customers" />
    </>
  );
}

export default function CustomersPage(props: PageProps<"/admin/customers">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Customers searchParams={props.searchParams} />
    </Suspense>
  );
}
