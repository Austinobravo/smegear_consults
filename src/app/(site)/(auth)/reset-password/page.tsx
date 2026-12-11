import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ResetPasswordForm } from "@/components/auth/customer-forms";
import { AuthCard } from "@/components/auth/form-parts";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";

// The token is in the URL: never leak it to other sites through the Referer header.
export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

async function ResetContent({ searchParams }: { searchParams: PageProps<"/reset-password">["searchParams"] }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || token.length < 20) {
    return (
      <Alert variant="error">
        This reset link is not complete. Open the link from your email again, or{" "}
        <Link href="/forgot-password" className="font-semibold underline">
          request a new one
        </Link>
        .
      </Alert>
    );
  }
  return <ResetPasswordForm token={token} />;
}

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <AuthCard title="Choose a new password" description="You will be signed out on all devices once it is changed.">
      <Suspense fallback={<Skeleton className="h-56" />}>
        <ResetContent searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}
