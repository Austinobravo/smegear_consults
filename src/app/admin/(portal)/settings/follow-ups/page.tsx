import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { AddHoliday, CalendarForm, PolicyForm, RemoveHoliday } from "@/components/admin/follow-ups";
import type { SearchParams } from "@/components/admin/pagination";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { KIND } from "@/modules/follow-ups/kinds";
import { listHolidays, listPolicies, loadCalendar } from "@/modules/follow-ups/settings.service";

export const metadata: Metadata = { title: "Follow-up settings" };

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const dayWithYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

async function Settings({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("followups.settings")) return <NoAccess what="follow-up settings" />;
  const services = await getDb().registrationService.findMany({ select: { id: true, slug: true, name: true }, orderBy: { displayOrder: "asc" } });
  const service = services.find((s) => s.slug === query.service) ?? null;
  const [policies, calendar, holidays] = await Promise.all([listPolicies(service?.id ?? null), loadCalendar(), listHolidays()]);
  const rows = policies.map((p) => ({ ...p, label: KIND[p.kind].label, description: KIND[p.kind].description, party: KIND[p.kind].party, clock: KIND[p.kind].clock }));

  return (
    <>
      <AdminPageHeader
        title="Follow-up settings"
        description="When applicants are reminded and when overdue work goes to the owner, then admins, then super admins. Staff work counts working hours only; applicant reminders wait for the end of quiet hours."
      />

      <section aria-labelledby="timings" className="mb-10 flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="timings" className="text-lg font-bold">
              Timings {service ? `for ${service.name}` : "for all services"}
            </h2>
            <p className="text-sm text-slate-600">
              {service ? "Only what you save here differs from the all-services timings; Reset goes back to them." : "A service can have its own timings: choose it on the right."}
            </p>
          </div>
          <nav aria-label="Service" className="flex flex-wrap gap-2 text-sm">
            <Link href="/admin/settings/follow-ups" aria-current={service ? undefined : "page"} className="rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white">
              All services
            </Link>
            {services.map((s) => (
              <Link
                key={s.id}
                href={`/admin/settings/follow-ups?service=${s.slug}`}
                aria-current={service?.id === s.id ? "page" : undefined}
                className="rounded-full px-3 py-1 font-medium ring-1 ring-slate-200 hover:bg-white aria-[current=page]:bg-brand-900 aria-[current=page]:text-white"
              >
                {s.name}
              </Link>
            ))}
          </nav>
        </div>
        <PolicyForm key={`${service?.id ?? "all"}-${rows.map((r) => `${r.firstAfterMinutes}${r.enabled}${r.source}`).join()}`} rows={rows} serviceId={service?.id ?? null} />
        <p className="text-sm text-slate-600">
          Reminder emails and WhatsApp messages can also be switched off in{" "}
          <Link href="/admin/settings/notifications" className="font-medium text-brand-700 hover:underline">
            notification settings
          </Link>
          , and applicants can turn reminders off for themselves.
        </p>
      </section>

      <section aria-labelledby="calendar" className="mb-10 flex flex-col gap-4 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        <div>
          <h2 id="calendar" className="text-lg font-bold">
            Business calendar
          </h2>
          <p className="text-sm text-slate-600">Lagos time. A working day here is what a &ldquo;working hour&rdquo; in the timings above counts.</p>
        </div>
        <CalendarForm key={JSON.stringify(calendar.settings)} values={{ ...calendar.settings, workDays: [...calendar.settings.workDays] }} />
      </section>

      <section aria-labelledby="holidays" className="flex flex-col gap-4 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        <div>
          <h2 id="holidays" className="text-lg font-bold">
            Public holidays
          </h2>
          <p className="text-sm text-slate-600">
            Good Friday and Easter Monday are always observed. Eid-el-Fitr, Eid-el-Kabir and Eid-el-Maulud move each year: add them when the government declares the dates, along
            with any extra days off.
          </p>
        </div>
        <ul className="flex flex-col divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
          {holidays.length === 0 ? <li className="p-3 text-sm text-slate-600">No holidays yet.</li> : null}
          {holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                <span className="font-medium text-slate-900">{h.name}</span>
                <span className="text-slate-600"> · {h.recurring ? `${day.format(new Date(h.date))}, every year` : dayWithYear.format(new Date(h.date))}</span>
              </span>
              <RemoveHoliday id={h.id} name={h.name} />
            </li>
          ))}
        </ul>
        <AddHoliday />
      </section>
    </>
  );
}

export default function FollowUpSettingsPage({ searchParams }: PageProps<"/admin/settings/follow-ups">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem]" />}>
      <Settings searchParams={searchParams as Promise<SearchParams>} />
    </Suspense>
  );
}
