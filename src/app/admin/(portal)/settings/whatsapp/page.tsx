import { CircleAlert, CircleCheck, MessageCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { SimulateForm, SubscribeWebhooksButton, SyncTemplatesButton, TemplateActions, TemplateEditor, TestMessageForm } from "@/components/admin/whatsapp-admin";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { whatsappOverview } from "@/modules/whatsapp/admin.service";
import { TEMPLATE_PURPOSES } from "@/modules/whatsapp/template-rules";
import { listTemplates } from "@/modules/whatsapp/templates.service";

export const metadata: Metadata = { title: "WhatsApp" };

const STATUS = {
  DRAFT: { label: "Draft", tone: "neutral" },
  SUBMITTED: { label: "In review at Meta", tone: "progress" },
  APPROVED: { label: "Approved, not in use", tone: "neutral" },
  REJECTED: { label: "Rejected", tone: "danger" },
  ACTIVE: { label: "In use", tone: "success" },
  ARCHIVED: { label: "Archived", tone: "neutral" },
} as const;

const PURPOSES = Object.entries(TEMPLATE_PURPOSES).map(([value, label]) => ({ value, label }));

async function WhatsApp() {
  const admin = await requireAdmin();
  if (!admin.permissions.has("notifications.settings")) return <NoAccess what="WhatsApp settings" />;
  const [overview, templates] = await Promise.all([whatsappOverview(), listTemplates()]);
  const { config } = overview;
  const covered = new Set(templates.filter((t) => t.status === "ACTIVE").map((t) => t.purpose));
  const missing = PURPOSES.filter((p) => !covered.has(p.value));

  return (
    <>
      <AdminPageHeader
        title="WhatsApp"
        description="Messages to applicants who connected WhatsApp to their SME GEAR account, through Meta's WhatsApp Business Cloud API. Partner applicants are never messaged."
        actions={config.ready ? <TemplateEditor purposes={PURPOSES} /> : null}
      />

      <section aria-labelledby="wa-status" className="mb-8 flex flex-col gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        <h2 id="wa-status" className="text-lg font-bold">
          Status
        </h2>
        {!config.enabled ? (
          <Alert variant="info" title="WhatsApp is off">
            Set WHATSAPP_ENABLED=true and the WhatsApp variables in the server environment (see .env.example). The site, emails and portal messages work the same without it.
          </Alert>
        ) : config.ready ? (
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-800">
            <CircleCheck aria-hidden="true" className="size-5" />
            {config.mode === "mock" ? "On, in mock mode: nothing is sent to Meta (development only)." : `On, using Meta's Graph API ${config.apiVersion}.`}
          </p>
        ) : (
          <Alert variant="error" title="WhatsApp is on but not fully configured">
            <ul className="list-disc pl-5">
              {config.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Alert>
        )}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Customers connected", overview.connectedCustomers],
            ["Templates in use", overview.activeTemplates],
            ["Waiting to be filed", overview.unmatched],
            ["Webhook failures", overview.webhookFailures],
          ].map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="text-2xl font-bold text-slate-900">{Number(value).toLocaleString("en-GB")}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-slate-600">
          {overview.lastWebhookAt ? `Last message from Meta: ${formatDateTime(overview.lastWebhookAt.toISOString())}.` : "Nothing received from Meta yet."}{" "}
          Webhook address for Meta: <span className="font-mono">/api/webhooks/whatsapp</span> on this site, with your WHATSAPP_VERIFY_TOKEN.{" "}
          {overview.unmatched > 0 ? (
            <Link href="/admin/communications/whatsapp" className="font-semibold text-brand-700 underline-offset-2 hover:underline">
              File the unmatched messages
            </Link>
          ) : null}
        </p>
        {config.ready ? (
          <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
            <p className="text-sm text-slate-700">
              Messages sent to the business number not showing up here? Meta can accept the webhook address and still send nothing until
              this app is subscribed to your WhatsApp Business Account. This switches it on; it is safe to press again.
            </p>
            <div>
              <SubscribeWebhooksButton />
            </div>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="wa-templates" className="mb-8 flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="wa-templates" className="text-lg font-bold">
              Templates
            </h2>
            <p className="text-sm text-slate-600">
              Outside 24 hours from the applicant&rsquo;s last WhatsApp message, only templates Meta approved can be sent. The first approved template for a purpose goes
              into use by itself.
            </p>
          </div>
          {config.ready ? <SyncTemplatesButton /> : null}
        </div>
        {missing.length > 0 ? (
          <Alert variant="warning" title="No template in use for">
            {missing.map((p) => p.label).join(", ")}. These WhatsApp messages are not sent (the emails still are).
          </Alert>
        ) : null}
        {templates.length === 0 ? (
          <EmptyState icon={MessageCircle} title="No templates yet" description="Create one for each message you want to send on WhatsApp." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Template</TableHead>
                <TableHead>Used for</TableHead>
                <TableHead>State</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((template) => (
                <TableRow key={template.id}>
                  <TableCell className="max-w-md">
                    <span className="font-mono text-xs">
                      {template.name} · {template.language}
                    </span>
                    <span className="mt-1 line-clamp-3 block text-sm whitespace-pre-wrap text-slate-700">{template.body}</span>
                  </TableCell>
                  <TableCell className="text-sm">{template.purposeLabel}</TableCell>
                  <TableCell>
                    <Badge tone={STATUS[template.status].tone}>{STATUS[template.status].label}</Badge>
                    {template.rejectionReason ? (
                      <span className="mt-1 flex items-start gap-1 text-xs text-red-700">
                        <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                        {template.rejectionReason}
                      </span>
                    ) : null}
                    {template.updatedBy ? <span className="mt-1 block text-xs text-slate-500">Last changed by {template.updatedBy}</span> : null}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-end gap-2">
                      {config.ready ? <TemplateActions template={template} /> : null}
                      {config.ready && (template.status === "DRAFT" || template.status === "REJECTED") ? <TemplateEditor purposes={PURPOSES} template={template} /> : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      {config.ready ? (
        <section aria-labelledby="wa-test" className="mb-8 flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <h2 id="wa-test" className="text-lg font-bold">
            Test the setup
          </h2>
          <TestMessageForm />
        </section>
      ) : null}

      {config.ready && config.mode === "mock" ? (
        <section aria-labelledby="wa-simulate" className="flex flex-col gap-3 rounded-2xl bg-accent-50 p-4 ring-1 ring-accent-200">
          <h2 id="wa-simulate" className="text-lg font-bold">
            Simulate an incoming message (mock mode)
          </h2>
          <SimulateForm />
        </section>
      ) : null}
    </>
  );
}

export default function WhatsAppSettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <WhatsApp />
    </Suspense>
  );
}
