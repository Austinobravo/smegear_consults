import { ArrowLeft, BellOff } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { SettingsForm } from "@/components/notifications/settings-form";
import { WhatsAppConnect } from "@/components/notifications/whatsapp-connect";
import { MarkAllNoticesRead } from "@/components/portal/mark-notices-read";
import { PortalHeader } from "@/components/portal/portal-header";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { imagery } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { listCustomerNotices } from "@/modules/notifications/customer-notices";
import { getPreferences } from "@/modules/notifications/settings.service";
import { customerWhatsApp } from "@/modules/whatsapp/contacts.service";

export const metadata: Metadata = { title: "Notifications", robots: { index: false, follow: false } };

const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const noticeHref = (notice: { applicationId: string | null; type: string }) =>
  notice.applicationId ? `/account/applications/${notice.applicationId}${notice.type === "message.received" ? "/messages" : ""}` : "/account";

async function NotificationsContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [customer, query] = await Promise.all([requireCustomer("/account/notifications"), searchParams]);
  const page = Math.max(1, Math.min(10_000, Number.parseInt(String(query.page ?? "1"), 10) || 1));
  const [{ notices, unread, meta }, preferences, whatsapp] = await Promise.all([
    listCustomerNotices(customer.userId, { page, pageSize: 20 }),
    getPreferences({ userId: customer.userId }),
    customerWhatsApp(customer.userId),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <Link href="/account" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Your account
      </Link>
      <PortalHeader
        eyebrow="Your account"
        title="Notifications"
        description={<p>Every update about your applications, and the emails you get from us.</p>}
        photo={imagery.account}
      />
      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="updates-title" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="updates-title" className="text-lg font-bold">
              Updates {unread > 0 ? <span className="text-sm font-medium text-slate-600">({unread} new)</span> : null}
            </h2>
            {unread > 0 ? <MarkAllNoticesRead /> : null}
          </div>
          {notices.length === 0 ? (
            <EmptyState icon={BellOff} title="No updates yet" description="News about your applications will appear here and in your email." />
          ) : (
            <Reveal as="ul" stagger y={12} className="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
              {notices.map((notice) => (
                <li key={notice.id} className={cn(!notice.readAt && "bg-brand-50/50")}>
                  <Link href={noticeHref(notice)} className="flex flex-col gap-0.5 p-4 hover:bg-slate-50">
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      {notice.readAt ? null : <span aria-hidden="true" className="size-2 rounded-full bg-accent-500" />}
                      {notice.title}
                      {notice.readAt ? null : <span className="sr-only"> (new)</span>}
                    </span>
                    <span className="text-sm text-slate-600">{notice.body}</span>
                    <time className="text-xs text-slate-500" dateTime={notice.createdAt.toISOString()}>
                      {dateTime.format(notice.createdAt)}
                    </time>
                  </Link>
                </li>
              ))}
            </Reveal>
          )}
          <Pagination meta={meta} path="/account/notifications" query={query} noun="updates" />
        </section>
        <section aria-labelledby="emails-title" className="flex flex-col gap-3">
          <h2 id="emails-title" className="text-lg font-bold">
            Emails you get
          </h2>
          <p className="text-sm text-slate-600">
            We always email you when your application is received, needs something from you, or is decided. You can turn off the rest.
          </p>
          <SettingsForm
            key={preferences.map((p) => Number(p.enabled)).join("")}
            items={preferences.map((p) => ({ key: p.topic, label: p.label, description: p.description, enabled: p.enabled, change: { topic: p.topic } }))}
            endpoint="/api/v1/me/notification-preferences"
            legend="Optional emails"
          />
          {whatsapp.available || whatsapp.connected ? (
            <section aria-labelledby="whatsapp-title" className="mt-4 flex flex-col gap-3 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
              <h2 id="whatsapp-title" className="text-lg font-bold">
                WhatsApp
              </h2>
              <WhatsAppConnect connected={whatsapp.connected} phone={whatsapp.phone} />
            </section>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export default function CustomerNotificationsPage({ searchParams }: PageProps<"/account/notifications">) {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <NotificationsContent searchParams={searchParams as Promise<SearchParams>} />
        </Suspense>
      </Container>
    </div>
  );
}
