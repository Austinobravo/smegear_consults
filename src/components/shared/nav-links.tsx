"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { NavItem } from "@/config/site";
import { cn } from "@/lib/utils";

export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const linkClass =
  "rounded-md px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-brand-800";

/** Prerendered fallback (no active state); replaced at runtime by `NavLinks`. */
export function StaticNavLinks({ items }: { items: readonly NavItem[] }) {
  return items.map((item) => (
    <Link key={item.href} href={item.href} className={linkClass}>
      {item.label}
    </Link>
  ));
}

/** Desktop navigation with the current page marked for sighted and screen-reader users. */
export function NavLinks({ items }: { items: readonly NavItem[] }) {
  const pathname = usePathname();
  return items.map((item) => {
    const active = isActivePath(pathname, item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(linkClass, active && "bg-brand-50 text-brand-800")}
      >
        {item.label}
      </Link>
    );
  });
}
