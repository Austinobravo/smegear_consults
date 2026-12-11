import { Suspense } from "react";

import { RouteTransition } from "@/components/motion/route-transition";
import { SiteLoader } from "@/components/motion/site-loader";
import { SiteFooter } from "@/components/shared/site-footer";
import { SiteHeader } from "@/components/shared/site-header";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteLoader />
      {/* It reads the pathname, which pages with request-time params (an application id) only know at request time. */}
      <Suspense fallback={null}>
        <RouteTransition />
      </Suspense>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
