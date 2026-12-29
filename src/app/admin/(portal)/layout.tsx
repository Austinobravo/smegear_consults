import { Bell } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { adminSignOutAction } from "@/app/admin/actions";
import { AdminNav, StaticAdminNav } from "@/components/admin/admin-nav";
import { ADMIN_NAV } from "@/components/admin/nav-items";
import { ConfirmSignOut } from "@/components/auth/confirm-sign-out";
import { LogoMark } from "@/components/shared/logo";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { getAdminSummary } from "@/modules/administration/staff.service";
import { staffUnreadCount } from "@/modules/notifications/staff-notices";

async function StaffBadge() {
  const admin = await requireAdmin();
  const [summary, unread] = await Promise.all([getAdminSummary(admin.adminId), staffUnreadCount(admin.adminId)]);
  return (
    <div className="flex items-center gap-4">
      <Link
        href="/admin/notifications"
        className="relative inline-flex size-10 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 ? (
          <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-accent-500 px-1 text-center text-xs leading-5 font-bold text-brand-950">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Link>
      <div className="hidden text-right sm:block">
        <p className="text-sm font-semibold text-white">{summary?.fullName}</p>
        <p className="text-xs text-brand-200">{summary?.roleName}</p>
      </div>
      <ConfirmSignOut action={adminSignOutAction} variant="inverse" size="sm" description="You will need your password and an emailed code to sign in again.">
        Sign out
      </ConfirmSignOut>
    </div>
  );
}

/** Only the sections this staff member may open. The pages enforce the same permissions. */
async function Navigation() {
  const admin = await requireAdmin();
  const items = ADMIN_NAV.filter((item) => !item.permission || admin.permissions.has(item.permission));
  return (
    <Suspense fallback={<StaticAdminNav items={items} />}>
      <AdminNav items={items} />
    </Suspense>
  );
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="bg-brand-900">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <span className="flex items-center gap-2.5 font-bold text-white">
            <LogoMark className="size-8" />
            SME GEAR <span className="font-medium text-brand-200">Staff</span>
          </span>
          <Suspense fallback={<Skeleton className="h-8 w-40 bg-white/10" />}>
            <StaffBadge />
          </Suspense>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row lg:gap-8 lg:px-8 lg:py-10">
        <aside className="lg:w-52 lg:shrink-0">
          <div className="lg:sticky lg:top-6">
            <Suspense fallback={<Skeleton className="h-10 lg:h-72" />}>
              <Navigation />
            </Suspense>
          </div>
        </aside>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </>
  );
}
