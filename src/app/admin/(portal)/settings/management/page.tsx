import { BellRing } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { NewCode, RecipientForm, RemoveRecipient } from "@/components/admin/management";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { ALERT_LABELS } from "@/modules/management/alert-types";
import { listRecipients, type RecipientView } from "@/modules/management/recipients.service";

export const metadata: Metadata = { title: "Management alerts" };

const WHATSAPP_STATE: Record<RecipientView["whatsapp"], { label: string; tone: "neutral" | "warning" | "success" | "danger" }> = {
  none: { label: "No WhatsApp", tone: "neutral" },
  waiting_for_code: { label: "Waiting for the code", tone: "warning" },
  code_expired: { label: "Code expired", tone: "danger" },
  confirmed: { label: "WhatsApp confirmed", tone: "success" },
  stopped: { label: "Stopped (sent STOP)", tone: "danger" },
};

async function Management() {
  const admin = await requireAdmin();
  if (!admin.permissions.has("management.alerts")) return <NoAccess what="management alert settings" />;
  const recipients = await listRecipients();
  const whatsappReady = checkWhatsAppConfig(getEnv()).ready;

  return (
    <>
      <AdminPageHeader
        title="Management alerts"
        description="Who hears about overdue work, the unassigned queue, failing messages and escalations from staff, and who gets a daily or weekly summary."
        actions={<RecipientForm />}
      />
      {!whatsappReady ? (
        <p className="mb-5 rounded-xl bg-accent-50 p-4 text-sm text-accent-900 ring-1 ring-accent-200">
          WhatsApp is not set up yet, so alerts go by email only. Numbers can still be added and confirmed once it is (see{" "}
          <Link href="/admin/settings/whatsapp" className="font-medium underline">
            WhatsApp settings
          </Link>
          ). The management templates must be approved by Meta first.
        </p>
      ) : null}
      {recipients.length === 0 ? (
        <EmptyState icon={BellRing} title="Nobody receives management alerts yet" description="Add a recipient with a WhatsApp number, an email address, or both." />
      ) : (
        <ul className="flex flex-col gap-3">
          {recipients.map((r) => {
            const state = WHATSAPP_STATE[r.whatsapp];
            return (
              <li key={r.id} className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    {!r.active ? <Badge tone="neutral">Paused</Badge> : null}
                    {r.phone ? <Badge tone={state.tone}>{state.label}</Badge> : null}
                  </p>
                  <p className="text-sm text-slate-600">{[r.phone, r.email].filter(Boolean).join(" · ")}</p>
                  <p className="text-sm text-slate-600">
                    {r.immediate && r.alerts.length > 0 ? `Alerts: ${r.alerts.map((a) => ALERT_LABELS[a]).join(", ")}` : "No alerts as they happen"}
                    {" · "}
                    {r.summary === "NONE" ? "No summary" : `${r.summary === "DAILY" ? "Daily summary" : "Weekly summary, Mondays"} at ${String(r.summaryHour).padStart(2, "0")}:00`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  {r.phone && r.whatsapp !== "confirmed" ? <NewCode id={r.id} name={r.name} /> : null}
                  <RecipientForm recipient={{ ...r }} />
                  <RemoveRecipient id={r.id} name={r.name} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-6 text-sm text-slate-600">
        Messages carry the service, reference, status, the assigned officer and the reason: never identity documents, NIN, BVN, passwords, codes or bank details. A recipient can reply STOP on WhatsApp at any time. Escalations staff write wait for approval on the{" "}
        <Link href="/admin/operations?tab=alerts" className="font-medium text-brand-700 hover:underline">
          operations page
        </Link>
        .
      </p>
    </>
  );
}

export default function ManagementSettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[24rem]" />}>
      <Management />
    </Suspense>
  );
}
