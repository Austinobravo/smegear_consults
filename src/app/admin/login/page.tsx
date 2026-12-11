import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AdminPasswordForm } from "@/components/auth/admin-forms";
import { AuthCard } from "@/components/auth/form-parts";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";
import { getAdmin } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Staff sign in" };

async function Content({ searchParams }: { searchParams: PageProps<"/admin/login">["searchParams"] }) {
  const [params, admin] = await Promise.all([searchParams, getAdmin()]);
  if (admin) redirect("/admin");
  return (
    <div className="flex flex-col gap-5">
      {params.expired ? (
        <Alert variant="warning">Your sign-in code expired or was used up. Please sign in again.</Alert>
      ) : null}
      {params.signedOut ? <Alert variant="info">You have been signed out.</Alert> : null}
      {params.passwordSet ? <Alert variant="success">Your password is set. Sign in with it now.</Alert> : null}
      <AdminPasswordForm />
    </div>
  );
}

export default function AdminLoginPage({ searchParams }: PageProps<"/admin/login">) {
  return (
    <AuthCard
      title="Staff sign in"
      description="After your password, we will email you a one-time code to finish signing in."
    >
      <Suspense fallback={<Skeleton className="h-60" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}
