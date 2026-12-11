import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminSetPasswordForm } from "@/components/auth/admin-forms";
import { AuthCard } from "@/components/auth/form-parts";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";
import { passwordLinkValid } from "@/modules/administration/staff-management.service";

// The token is in the URL: never leak it to other sites through the Referer header.
export const metadata: Metadata = { title: "Set your password", referrer: "no-referrer" };

async function Content({ searchParams }: { searchParams: PageProps<"/admin/set-password">["searchParams"] }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || token.length < 20 || !(await passwordLinkValid(token))) {
    return (
      <Alert variant="error" title="This link cannot be used">
        It has expired, was already used, or is incomplete. Ask a staff manager to send you a new one, then{" "}
        <Link href="/admin/login" className="font-semibold underline">
          sign in
        </Link>
        .
      </Alert>
    );
  }
  return <AdminSetPasswordForm token={token} />;
}

export default function AdminSetPasswordPage({ searchParams }: PageProps<"/admin/set-password">) {
  return (
    <AuthCard title="Set your password" description="Choose the password you will use to sign in to the staff portal. Any open sessions will be signed out.">
      <Suspense fallback={<Skeleton className="h-56" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}
