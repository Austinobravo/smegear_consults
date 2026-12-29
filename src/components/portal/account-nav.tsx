"use client";

import { Bell, LayoutDashboard, MessagesSquare, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

const ITEMS = [
  // Applications and new applications live under the dashboard.
  { label: "Dashboard", href: "/account", icon: LayoutDashboard, match: ["/account", "/account/applications", "/account/apply"] },
  { label: "Messages", href: "/account/messages", icon: MessagesSquare, match: ["/account/messages"] },
  { label: "Notifications & WhatsApp", href: "/account/notifications", icon: Bell, match: ["/account/notifications"] },
  { label: "Privacy", href: "/account/privacy", icon: ShieldCheck, match: ["/account/privacy"] },
] as const;

function isActive(pathname: string | null, match: readonly string[]) {
  if (!pathname) return false;
  return match.some((path) => (path === "/account" ? pathname === "/account" : pathname === path || pathname.startsWith(`${path}/`)));
}

const linkClass =
  "inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-100 hover:text-brand-800";

/** Links between the customer's account pages; the current one is marked. */
export function AccountNav() {
  return <AccountNavLinks pathname={usePathname()} />;
}

/** Without the active state, for the prerendered shell. */
export function StaticAccountNav() {
  return <AccountNavLinks pathname={null} />;
}

function AccountNavLinks({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Your account" className="-mx-1 flex gap-1 overflow-x-auto px-1 py-2">
      {ITEMS.map(({ label, href, icon: Icon, match }) => {
        const active = isActive(pathname, match);
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn(linkClass, active && "bg-brand-50 text-brand-800")}>
            <Icon aria-hidden="true" className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
