import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader } from "@/components/admin/admin-page";
import { SettingsForm } from "@/components/notifications/settings-form";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { getPreferences } from "@/modules/notifications/settings.service";

export const metadata: Metadata = { title: "Email me about" };

async function Preferences() {
  const admin = await requireAdmin();
  const preferences = await getPreferences({ adminId: admin.adminId });
  // "Every new application" only makes sense for staff who can open applications.
  const visible = preferences.filter((p) => admin.permissions.has("registrations.read") || p.topic !== "new_submission");
  return (
    <>
      <Link href="/admin/notifications" className="mb-4 flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Notifications
      </Link>
      <AdminPageHeader title="Email me about" description="You always see these in the portal. Choose which you also want by email. Emails carry the reference only, never applicant details." />
      <SettingsForm
        key={visible.map((p) => Number(p.enabled)).join("")}
        items={visible.map((p) => ({ key: p.topic, label: p.label, description: p.description, enabled: p.enabled, change: { topic: p.topic } }))}
        endpoint="/api/v1/admin/me/notification-preferences"
        legend="Email me about"
      />
    </>
  );
}

export default function StaffPreferencesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-80" />}>
      <Preferences />
    </Suspense>
  );
}
