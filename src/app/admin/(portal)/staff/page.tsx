import { Search, UsersRound } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { InviteStaffDialog, ManageStaffDialog } from "@/components/admin/staff-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { ALL_PERMISSIONS, PERMISSIONS } from "@/lib/rbac/permissions";
import { staffQuery } from "@/modules/administration/contracts";
import { listRoles, listStaff } from "@/modules/administration/staff-management.service";

export const metadata: Metadata = { title: "Staff" };

async function Staff({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("staff.manage")) return <NoAccess what="staff management" />;
  const parsed = staffQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : staffQuery.parse({});
  const [result, roles] = await Promise.all([listStaff(filters), listRoles()]);
  const permissions = ALL_PERMISSIONS.map((key) => ({ key, label: PERMISSIONS[key] }));

  return (
    <>
      <AdminPageHeader
        title="Staff"
        description="Who can sign in to the staff portal and what they can do. Every change is recorded in the audit log."
        actions={<InviteStaffDialog roles={roles} />}
      />
      <form method="get" role="search" aria-label="Search staff" className="mb-5 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-end">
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
        <EmptyState icon={UsersRound} title="No staff found" description="Try a different name or email." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead>Sessions</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((member) => {
              const self = member.id === admin.adminId;
              return (
                <TableRow key={member.id}>
                  <TableCell>
                    <span className="block font-medium text-slate-900">
                      {member.fullName}
                      {self ? <span className="ml-2 text-xs font-normal text-slate-500">(you)</span> : null}
                    </span>
                    <span className="text-sm text-slate-600">{member.email}</span>
                  </TableCell>
                  <TableCell>
                    {member.role.name}
                    {member.overrides.length ? (
                      <span className="block text-xs text-slate-500">
                        {member.overrides.length} override{member.overrides.length === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      {!member.isActive ? (
                        <Badge tone="danger">Deactivated</Badge>
                      ) : member.invitePending ? (
                        <Badge tone="warning">Invited</Badge>
                      ) : (
                        <Badge tone="success">Active</Badge>
                      )}
                      {member.locked ? <Badge tone="warning">Locked</Badge> : null}
                    </span>
                  </TableCell>
                  <TableCell>{formatDateTime(member.lastLoginAt)}</TableCell>
                  <TableCell>{member.sessions}</TableCell>
                  <TableCell className="text-right">
                    {self ? (
                      <span className="text-xs text-slate-500">Ask another manager</span>
                    ) : (
                      <ManageStaffDialog member={member} roles={roles} permissions={permissions} />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pagination meta={result.meta} path="/admin/staff" query={query} noun="staff" />
    </>
  );
}

export default function StaffPage(props: PageProps<"/admin/staff">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Staff searchParams={props.searchParams} />
    </Suspense>
  );
}
