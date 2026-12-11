import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { SiteFooter } from "@/components/shared/site-footer";
import { SiteHeader } from "@/components/shared/site-header";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="flex flex-1 items-center justify-center px-4 py-24">
        <div className="flex max-w-md flex-col items-center gap-4 text-center">
          <p className="text-sm font-semibold tracking-wide text-accent-700 uppercase">Error 404</p>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Page not found</h1>
          <p className="text-slate-600">The page you are looking for does not exist or has moved.</p>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <Button asChild>
              <Link href="/">
                <ArrowLeft aria-hidden="true" />
                Back to home
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/services">View services</Link>
            </Button>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
