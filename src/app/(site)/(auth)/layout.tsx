import type { Metadata } from "next";

import { Container } from "@/components/marketing/section";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-slate-50">
      <Container className="py-12 sm:py-16">{children}</Container>
    </div>
  );
}
