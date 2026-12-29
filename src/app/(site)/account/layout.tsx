import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { AccountNav, StaticAccountNav } from "@/components/portal/account-nav";

/** Every account page gets the same menu: dashboard, messages, notifications and privacy. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="border-b border-slate-200 bg-white">
        <Container>
          {/* The active link depends on the URL; the shell renders without it. */}
          <Suspense fallback={<StaticAccountNav />}>
            <AccountNav />
          </Suspense>
        </Container>
      </div>
      {children}
    </>
  );
}
