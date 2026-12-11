import { MailCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { AuthCard } from "@/components/auth/form-parts";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Check your email" };

export default function CheckEmailPage() {
  return (
    <AuthCard title="Check your email">
      <div className="flex flex-col gap-4 text-sm leading-relaxed text-slate-700">
        <MailCheck aria-hidden="true" className="size-10 text-brand-600" />
        <p>
          We have sent a message to the address you entered. Open the link in it to confirm your email address. The
          link expires in 24 hours.
        </p>
        <p>Nothing there after a few minutes? Check your spam or promotions folder.</p>
        <Button asChild className="w-fit">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </div>
    </AuthCard>
  );
}
