import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { SettingsForm } from "@/components/notifications/settings-form";
import { Skeleton } from "@/components/ui/states";
import { siteConfig } from "@/config/site";
import { requireAdmin } from "@/lib/auth/session";
import { listRules } from "@/modules/notifications/settings.service";

export const metadata: Metadata = { title: "Notification settings" };

async function Rules() {
  const admin = await requireAdmin();
  if (!admin.permissions.has("notifications.settings")) return <NoAccess what="notification settings" />;
  const rules = await listRules();
  const toItems = (audience: "APPLICANT" | "TEAM_MAILBOX") =>
    rules
      .filter((r) => r.audience === audience)
      .map((r) => ({
        key: `${r.event}|${r.audience}`,
        label: r.label,
        description: r.description,
        enabled: r.enabled,
        locked: r.locked,
        note: r.changedAt ? `Changed by ${r.changedBy ?? "a former staff member"} on ${formatDateTime(r.changedAt.toISOString())}` : null,
        change: { event: r.event, audience: r.audience, channel: r.channel },
      }));
  const version = rules.map((r) => Number(r.enabled)).join("");

  return (
    <>
      <AdminPageHeader
        title="Notification settings"
        description="Which events send an email. Applicants always see updates on their dashboard, and staff always get notices in the portal; each staff member chooses their own email copies."
      />
      <div className="flex flex-col gap-8">
        <section aria-labelledby="applicant-emails" className="flex flex-col gap-3">
          <div>
            <h2 id="applicant-emails" className="text-lg font-bold">
              Emails to applicants
            </h2>
            <p className="text-sm text-slate-600">Essential emails are always sent. Emails never include identity numbers, bank details or message text.</p>
          </div>
          <SettingsForm key={`a-${version}`} items={toItems("APPLICANT")} endpoint="/api/v1/admin/notification-rules" legend="Emails to applicants" />
        </section>
        <section aria-labelledby="team-emails" className="flex flex-col gap-3">
          <div>
            <h2 id="team-emails" className="text-lg font-bold">
              Emails to the team mailbox
            </h2>
            <p className="text-sm text-slate-600">
              Sent to {siteConfig.contact.email || "the team mailbox"}. Staff can also choose to get every new application by email themselves.
            </p>
          </div>
          <SettingsForm key={`t-${version}`} items={toItems("TEAM_MAILBOX")} endpoint="/api/v1/admin/notification-rules" legend="Emails to the team mailbox" />
        </section>
      </div>
    </>
  );
}

export default function NotificationSettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <Rules />
    </Suspense>
  );
}
