import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { siteConfig } from "@/config/site";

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
          {siteConfig.features.accounts ? (
            <Button asChild variant="ghost" className="hidden sm:inline-flex">
              <Link href={siteConfig.account.href}>{siteConfig.account.label}</Link>
            </Button>
          ) : null}
          <Button asChild variant="accent" className="hidden sm:inline-flex">
            <Link href={siteConfig.cta.href}>
              {siteConfig.cta.label}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <MobileNav
            items={siteConfig.nav}
            cta={siteConfig.cta}
            account={siteConfig.features.accounts ? siteConfig.account : undefined}
          />
        </div>
      </div>
    </header>
  );
}
