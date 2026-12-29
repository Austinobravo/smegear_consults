import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { type NavItem, siteConfig } from "@/config/site";
import { getCustomer } from "@/lib/auth/session";

import { Logo } from "./logo";
import { MobileNav } from "./mobile-nav";
import { NavLinks, StaticNavLinks } from "./nav-links";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:h-18 lg:px-8">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex">
          <Suspense fallback={<StaticNavLinks items={siteConfig.nav} />}>
            <NavLinks items={siteConfig.nav} />
          </Suspense>
        </nav>
        <div className="flex items-center gap-2">
          {siteConfig.features.accounts ? <AccountSlot /> : null}
          <Button asChild variant="accent" className="hidden sm:inline-flex">
            <Link href={siteConfig.cta.href}>
              {siteConfig.cta.label}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          {/* Rendered once: only the account link inside it waits for the session, so an open menu is never replaced. */}
          <MobileNav items={siteConfig.nav} cta={siteConfig.cta} account={siteConfig.features.accounts ? <AccountSlot mobile /> : undefined} />
        </div>
      </div>
    </header>
  );
}

/**
 * "Sign in" for visitors, "Dashboard" for a signed-in customer. The page shell stays static;
 * only this link waits for the session cookie (looked up once per request, however many slots).
 */
function AccountSlot({ mobile = false }: { mobile?: boolean }) {
  return (
    <Suspense fallback={<AccountLink item={siteConfig.account} mobile={mobile} />}>
      <SessionAccountLink mobile={mobile} />
    </Suspense>
  );
}

async function SessionAccountLink({ mobile }: { mobile: boolean }) {
  const customer = await getCustomer();
  return <AccountLink item={customer ? siteConfig.dashboard : siteConfig.account} mobile={mobile} />;
}

function AccountLink({ item, mobile }: { item: NavItem; mobile: boolean }) {
  return mobile ? (
    <Button asChild variant="outline" size="lg">
      <Link href={item.href}>{item.label}</Link>
    </Button>
  ) : (
    <Button asChild variant="ghost" className="hidden sm:inline-flex">
      <Link href={item.href}>{item.label}</Link>
    </Button>
  );
}
