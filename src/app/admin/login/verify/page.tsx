import type { Metadata } from "next";
import Link from "next/link";

import { AdminCodeForm, AdminResendForm } from "@/components/auth/admin-forms";
import { AuthCard } from "@/components/auth/form-parts";

export const metadata: Metadata = { title: "Enter your code" };

export default function AdminVerifyPage() {
  return (
    <AuthCard
      title="Check your email"
      description="We have emailed you a 6-digit code. It expires in 10 minutes. Never share it with anyone."
      footer={
        <div className="flex flex-col items-center gap-2">
          <AdminResendForm />
          <Link href="/admin/login" className="font-medium text-brand-700 hover:underline">
            Use a different account
          </Link>
        </div>
      }
    >
      <AdminCodeForm />
    </AuthCard>
  );
}
