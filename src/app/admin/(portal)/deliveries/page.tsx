import { CircleCheck, MailCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { MailServerCheck, RetryButton } from "@/components/admin/delivery-actions";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { listFailedEvents } from "@/modules/events/events.service";
import { emailsQuery } from "@/modules/notifications/contracts";
import { listOutbox } from "@/modules/notifications/outbox";
import { listWhatsAppDeliveries } from "@/modules/whatsapp/outbox.service";
import { TEMPLATE_PURPOSES } from "@/modules/whatsapp/template-rules";

export const metadata: Metadata = { title: "Deliveries" };

const STATUS_LABELS = { PENDING: "Waiting", SENDING: "Sending", SENT: "Sent", FAILED: "Retrying", DEAD: "Gave up" } as const;
const STATUS_TONE = { PENDING: "neutral", SENDING: "progress", SENT: "success", FAILED: "warning", DEAD: "danger" } as const;
const TABS = [undefined, "FAILED", "DEAD", "PENDING", "SENT"] as const;

const WA_LABELS = {
  QUEUED: "Waiting",
  PROCESSING: "Sending",
  ACCEPTED: "Accepted by WhatsApp",
  SENT: "Sent",
  DELIVERED: "Delivered",
  READ: "Read",
  FAILED: "Failed",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
} as const;
const WA_TONE = {
  QUEUED: "neutral",
  PROCESSING: "progress",
  ACCEPTED: "progress",
  SENT: "progress",
  DELIVERED: "success",
  READ: "success",
  FAILED: "danger",
  REJECTED: "danger",
  CANCELLED: "neutral",
} as const;
/** What each failure code means, in words staff can act on. */
const WA_FAILURES: Record<string, string> = {
  template_unavailable: "No approved template is in use for this message.",
  window_closed: "The applicant had not written in the last 24 hours.",
  opted_out: "The applicant turned WhatsApp off.",
  not_connected: "The applicant disconnected WhatsApp.",
  expired: "Waited more than two days; not sent late.",
  undeliverable: "WhatsApp could not deliver to this number.",
  rate_limited: "WhatsApp asked us to slow down; retrying.",
  auth_failed: "WhatsApp refused our access token; check WHATSAPP_ACCESS_TOKEN.",
  provider_unavailable: "WhatsApp was unavailable; retrying.",
  timeout: "WhatsApp did not answer in time; retrying.",
  interrupted: "Sending was interrupted; it may or may not have gone.",
};
const purposeLabel = (purpose: string | null) =>
  purpose ? (TEMPLATE_PURPOSES[purpose as keyof typeof TEMPLATE_PURPOSES] ?? (purpose.startsWith("system.") ? "Automatic reply" : purpose)) : "Staff reply";

async function Deliveries({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("notifications.manage")) return <NoAccess what="deliveries" />;
  const parsed = emailsQuery.safeParse({ ...query, pageSize: "25" });
  const filters = parsed.success ? parsed.data : emailsQuery.parse({ pageSize: "25" });
  const [emails, events, whatsapp] = await Promise.all([listOutbox(filters), listFailedEvents({ page: 1, pageSize: 50 }), listWhatsAppDeliveries({ page: 1, pageSize: 25 })]);

  return (
    <>
      <AdminPageHeader
        title="Deliveries"
        description="Emails waiting, sent and failed, and events whose notifications did not go out. Failures retry by themselves; use Retry after fixing the cause. Recipients are masked."
      />
      <div className="mb-6 flex flex-col gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(["PENDING", "SENDING", "SENT", "FAILED", "DEAD"] as const).map((status) => (
            <div key={status} className="flex flex-col-reverse">
              <dt className="text-sm text-slate-600">{STATUS_LABELS[status]}</dt>
              <dd className="text-2xl font-bold text-slate-900">{emails.counts[status].toLocaleString("en-GB")}</dd>
            </div>
          ))}
        </dl>
        <MailServerCheck />
      </div>

      <section aria-labelledby="failed-events" className="mb-8 flex flex-col gap-3">
        <h2 id="failed-events" className="text-lg font-bold">
          Events not delivered
        </h2>
        {events.items.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-slate-600">
            <CircleCheck aria-hidden="true" className="size-4 text-emerald-600" />
            Every event was handled.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Application</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Error</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.items.map((event) => (
                <TableRow key={event.id}>
                  <TableCell className="font-mono text-xs">{event.type}</TableCell>
                  <TableCell>
                    {event.application ? (
                      <Link href={`/admin/applications/${event.application.id}`} className="font-mono text-sm text-brand-700 hover:underline">
                        {event.application.reference}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge tone={event.status === "DEAD" ? "danger" : "warning"}>{event.status === "DEAD" ? "Gave up" : "Retrying"}</Badge>
                    <span className="mt-1 block text-xs text-slate-500">
                      {event.attempts} attempts{event.nextAttemptAt ? `, next ${formatDateTime(event.nextAttemptAt.toISOString())}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{event.lastError ?? "—"}</TableCell>
                  <TableCell>
                    <RetryButton url={`/api/v1/admin/events/${event.id}/retry`} label={event.type} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section aria-labelledby="whatsapp-deliveries" className="mb-8 flex flex-col gap-3">
        <div>
          <h2 id="whatsapp-deliveries" className="text-lg font-bold">
            WhatsApp messages
          </h2>
          <p className="text-sm text-slate-600">
            The latest 25. &ldquo;Accepted&rdquo; means WhatsApp took the message; delivered and read come only from WhatsApp itself.{" "}
            <Link href="/admin/settings/whatsapp" className="font-semibold text-brand-700 underline-offset-2 hover:underline">
              WhatsApp setup and templates
            </Link>
          </p>
        </div>
        {whatsapp.items.length === 0 ? (
          <p className="text-sm text-slate-600">No WhatsApp messages yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Message</TableHead>
                <TableHead>To</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Queued</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {whatsapp.items.map((message) => (
                <TableRow key={message.id}>
                  <TableCell className="text-sm">
                    {purposeLabel(message.purpose)}
                    {message.reference ? <span className="block font-mono text-xs text-slate-500">{message.reference}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm">{message.to}</TableCell>
                  <TableCell>
                    <Badge tone={WA_TONE[message.status]}>{WA_LABELS[message.status]}</Badge>
                    {message.failureCode ? <span className="mt-1 block text-xs text-slate-500">{WA_FAILURES[message.failureCode] ?? message.failureCode}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm">{formatDateTime(message.createdAt.toISOString())}</TableCell>
                  <TableCell>
                    {message.status === "FAILED" || message.status === "REJECTED" || message.status === "CANCELLED" ? (
                      <RetryButton url={`/api/v1/admin/whatsapp/messages/${message.id}/retry`} label={`WhatsApp to ${message.to}`} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section aria-labelledby="emails" className="flex flex-col gap-3">
        <h2 id="emails" className="text-lg font-bold">
          Emails
        </h2>
        <nav aria-label="Show emails" className="flex gap-2 overflow-x-auto pb-1 text-sm">
          {TABS.map((status) => (
            <Link
              key={status ?? "all"}
              href={withQuery("/admin/deliveries", query, { status, page: undefined })}
              aria-current={filters.status === status ? "page" : undefined}
              className="shrink-0 rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
            >
              {status ? STATUS_LABELS[status] : "All"}
            </Link>
          ))}
        </nav>
        {emails.items.length === 0 ? (
          <EmptyState icon={MailCheck} title="No emails here" description={filters.status ? "Nothing in this state." : "Emails appear here once something is sent."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>To</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Queued</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {emails.items.map((email) => (
                <TableRow key={email.id}>
                  <TableCell className="font-mono text-xs">{email.template}</TableCell>
                  <TableCell className="text-sm">{email.to}</TableCell>
                  <TableCell>
                    <Badge tone={STATUS_TONE[email.status]}>{STATUS_LABELS[email.status]}</Badge>
                    {email.lastError ? <span className="mt-1 block font-mono text-xs text-slate-500">{email.lastError}</span> : null}
                    {email.sentAt ? <span className="mt-1 block text-xs text-slate-500">Accepted by the mail server {formatDateTime(email.sentAt)}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm">{formatDateTime(email.createdAt)}</TableCell>
                  <TableCell>{email.status === "FAILED" || email.status === "DEAD" ? <RetryButton url={`/api/v1/admin/emails/${email.id}/retry`} label={`${email.template} to ${email.to}`} /> : null}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <Pagination meta={emails.meta} path="/admin/deliveries" query={query} noun="emails" />
      </section>
    </>
  );
}

export default function DeliveriesPage({ searchParams }: PageProps<"/admin/deliveries">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem]" />}>
      <Deliveries searchParams={searchParams as Promise<SearchParams>} />
    </Suspense>
  );
}
