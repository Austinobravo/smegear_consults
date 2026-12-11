import type { Metadata } from "next";
import { Suspense } from "react";

import { VerifyEmailForm } from "@/components/auth/customer-forms";
import { AuthCard } from "@/components/auth/form-parts";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";

export const metadata: Metadata = { title: "Confirm your email address", referrer: "no-referrer" };

async function VerifyContent({ searchParams }: { searchParams: PageProps<"/verify-email">["searchParams"] }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || token.length < 20) {
    return <Alert variant="error">This confirmation link is not complete. Open the link from your email again.</Alert>;
  }
  return <VerifyEmailForm token={token} />;
}

export default function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  return (
    // A button, not an automatic check: email scanners that open links cannot use up the token.
    <AuthCard title="Confirm your email address" description="Press the button below to finish confirming your address.">
      <Suspense fallback={<Skeleton className="h-16" />}>
        <VerifyContent searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}
