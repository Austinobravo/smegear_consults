"use client";

import { BellRing, CalendarClock, FileLock2, FilePlus2, FileStack, Gauge, KeyRound, LayoutDashboard, MailCheck, ListChecks, Megaphone, MessageCircle, MessagesSquare, ScrollText, UserCog, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

import type { AdminNavItem } from "./nav-items";

const ICONS = {
  dashboard: LayoutDashboard,
  applications: FileStack,
  messages: MessagesSquare,
  new: FilePlus2,
  customers: Users,
  staff: UserCog,
  keys: KeyRound,
  audit: ScrollText,
  privacy: FileLock2,
  deliveries: MailCheck,
  settings: BellRing,
  whatsapp: MessageCircle,
  followups: ListChecks,
  calendar: CalendarClock,
  operations: Gauge,
  management: Megaphone,
} as const;

/** The most specific item matching the path is the current one. */
function currentHref(pathname: string, items: readonly AdminNavItem[]) {
  return items
    .filter((item) => pathname === item.href || (item.href !== "/admin" && pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

export function AdminNav({ items }: { items: readonly AdminNavItem[] }) {
  const pathname = usePathname();
  const current = currentHref(pathname, items);
  return <NavList items={items} current={current} />;
}

/** Shown while the pathname is not known yet (and identical apart from the highlight). */
export function StaticAdminNav({ items }: { items: readonly AdminNavItem[] }) {
  return <NavList items={items} current={undefined} />;
}

function NavList({ items, current }: { items: readonly AdminNavItem[]; current: string | undefined }) {
  return (
    <nav aria-label="Staff portal">
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = item.href === current;
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                  active ? "bg-brand-700 text-white shadow-sm" : "text-slate-700 hover:bg-white hover:text-brand-800",
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
