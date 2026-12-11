import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { LoginForm } from "@/components/auth/customer-forms";
import { AuthCard } from "@/components/auth/form-parts";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";
import { safeRedirectPath } from "@/lib/auth/shared";
import { getCustomer } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sign in" };

const notices: Record<string, { variant: "success" | "info"; text: string }> = {
  reset: { variant: "success", text: "Your password has been changed. Sign in with your new password." },
  verified: { variant: "success", text: "Your email address is confirmed. Sign in to continue." },
  signedOut: { variant: "info", text: "You have been signed out on all devices." },
};

async function LoginContent({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const next = safeRedirectPath(params.next, "/account");
  if (await getCustomer()) redirect(next);
  const notice = Object.keys(notices).find((key) => params[key]);
  return (
    <div className="flex flex-col gap-5">
      {notice ? <Alert variant={notices[notice]!.variant}>{notices[notice]!.text}</Alert> : null}
      <LoginForm next={next} />
    </div>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthCard
      title="Sign in to SME GEAR"
      description="Follow your applications and respond to requests from our consultants."
      footer={
        <>
          New to SME GEAR?{" "}
          <Link href="/register" className="font-semibold text-brand-700 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <Suspense fallback={<Skeleton className="h-72" />}>
        <LoginContent searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}
