import type { Metadata } from "next";
import Link from "next/link";

import { RegisterForm } from "@/components/auth/customer-forms";
import { AuthCard } from "@/components/auth/form-parts";

export const metadata: Metadata = { title: "Create an account" };

export default function RegisterPage() {
  return (
    <AuthCard
      title="Create your account"
      description="An account lets you save applications, upload documents securely and follow every stage."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-brand-700 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthCard>
  );
}
