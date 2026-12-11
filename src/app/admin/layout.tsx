import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { default: "Staff portal", template: "%s | SME GEAR staff" },
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="flex min-h-screen flex-1 flex-col bg-slate-100 focus:outline-none">
      {children}
    </main>
  );
}
