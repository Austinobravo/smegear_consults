import { ArrowRight, Bell, CircleCheck, ClipboardList, FileLock2, FilePen, FolderOpen, Hourglass, LogOut, MailWarning, MessagesSquare, Plus, ShieldCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { signOutAction, signOutEverywhereAction } from "@/app/(site)/(auth)/actions";
import { ConfirmSignOut } from "@/components/auth/confirm-sign-out";
import { BreachedPasswordForm, ResendVerificationForm } from "@/components/auth/customer-forms";
import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { PortalHeader } from "@/components/portal/portal-header";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { imagery } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { getCustomerProfile } from "@/modules/authentication/customer-auth.service";
import { customerUnreadTotal } from "@/modules/conversations/messaging.service";
import { customerDashboard, type DashboardApplication } from "@/modules/registrations/portal";
import { serviceCatalogue } from "@/registration-engine/catalogue";

export const metadata: Metadata = { title: "My account", robots: { index: false, follow: false } };

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const formatDate = (iso: string) => dateFormat.format(new Date(iso));

function primaryAction(app: DashboardApplication): { label: string; href: string } {
  if (app.status === "DRAFT") return { label: "Continue", href: `/account/applications/${app.id}/edit` };
  if (app.status === "ACTION_REQUIRED") return { label: "Make corrections", href: `/account/applications/${app.id}/edit` };
  return { label: "View", href: `/account/applications/${app.id}` };
}

function ApplicationRow({ app }: { app: DashboardApplication }) {
  const action = primaryAction(app);
  const when = app.status === "DRAFT" ? `Saved ${formatDate(app.draftSavedAt ?? app.updatedAt)}` : `Updated ${formatDate(app.updatedAt)}`;
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-xs transition-shadow hover:shadow-md sm:flex-row sm:items-center sm:justify-between",
        app.status === "ACTION_REQUIRED" ? "border-accent-300" : "border-slate-200",
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/account/applications/${app.id}`} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline">
            {app.service.name}
          </Link>
          <StatusBadge status={app.status} />
        </div>
        <p className="text-sm text-slate-600">
          <span className="font-mono text-slate-800">{app.reference}</span> · {when}
        </p>
      </div>
      <Button asChild size="sm" variant={app.status === "ACTION_REQUIRED" ? "accent" : app.status === "DRAFT" ? "primary" : "outline"}>
        <Link href={action.href}>
          {action.label}
          <span className="sr-only">: {app.service.name} {app.reference}</span>
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </li>
  );
}

async function AccountContent({ searchParams }: { searchParams: PageProps<"/account">["searchParams"] }) {
  const customer = await requireCustomer("/account");
  const [profile, params, dashboard, unreadMessages] = await Promise.all([
    getCustomerProfile(customer.userId),
    searchParams,
    customerDashboard(customer.userId),
    customerUnreadTotal(customer.userId),
  ]);
  if (!profile) return <Alert variant="error">We could not load your account. Please sign in again.</Alert>;
  const { applications, counts, notifications, unread } = dashboard;
  const attention = applications.filter((a) => a.status === "ACTION_REQUIRED");

  const tiles = [
    { label: "Needs your action", value: counts.actionRequired, icon: TriangleAlert, tone: "text-accent-700 bg-accent-50" },
    { label: "Drafts", value: counts.drafts, icon: FilePen, tone: "text-slate-700 bg-slate-100" },
    { label: "In progress", value: counts.inProgress, icon: Hourglass, tone: "text-brand-700 bg-brand-50" },
    { label: "Finished", value: counts.done, icon: CircleCheck, tone: "text-emerald-700 bg-emerald-50" },
  ];

  return (
    <div className="flex flex-col gap-8">
      {params.verified ? <Alert variant="success">Your email address is confirmed.</Alert> : null}

      <PortalHeader
        eyebrow="Your account"
        title={`Welcome, ${profile.fullName.split(" ")[0]}`}
        description={
          <p>
            Start a registration, pick up a saved draft and follow every application from submission to certificate.
            <span className="mt-1 block text-sm text-brand-200">{profile.email}</span>
          </p>
        }
        photo={imagery.account}
      >
        <Button asChild variant="accent">
          <Link href="/services">
            <Plus aria-hidden="true" />
            Start a new application
          </Link>
        </Button>
      </PortalHeader>

      {profile.passwordBreached ? (
        <Alert variant="warning" title="Please change your password">
          <div className="flex flex-col gap-3">
            <p>
              Your password has appeared in a data breach on another website. Nobody got it from SME GEAR, but people who
              collect leaked passwords try them everywhere, so change it now. Use a password you do not use anywhere else.
            </p>
            <BreachedPasswordForm />
          </div>
        </Alert>
      ) : null}

      {profile.emailVerified ? null : (
        <Alert variant="warning" title="Please confirm your email address">
          <div className="flex flex-col gap-3">
            <p>You can fill in applications now, but we need a confirmed address before you submit. Confirming it also brings in any application our team started for you with this email. Check your inbox for our link.</p>
            <ResendVerificationForm />
          </div>
        </Alert>
      )}

      <Reveal as="dl" stagger y={20} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="flex flex-col-reverse gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <dt className="text-sm text-slate-600">{tile.label}</dt>
            <dd className="flex items-center gap-3 text-2xl font-bold text-slate-900">
              <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", tile.tone)}>
                <tile.icon aria-hidden="true" className="size-5" />
              </span>
              {tile.value}
            </dd>
          </div>
        ))}
      </Reveal>

      {attention.length > 0 ? (
        <section aria-labelledby="attention-title" className="rounded-2xl border-2 border-accent-300 bg-accent-50 p-5">
          <h2 id="attention-title" className="flex items-center gap-2 text-lg font-bold text-accent-900">
            <TriangleAlert aria-hidden="true" className="size-5" />
            {attention.length === 1 ? "One application needs your corrections" : `${attention.length} applications need your corrections`}
          </h2>
          <p className="mt-1 text-sm text-accent-950">Our team reviewed your submission and needs a few changes before it can continue.</p>
          <ul className="mt-4 flex flex-col gap-3">
            {attention.map((app) => (
              <ApplicationRow key={app.id} app={app} />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="applications-title" className="flex flex-col gap-4">
          <h2 id="applications-title" className="flex items-center gap-2 text-xl font-bold">
            <FolderOpen aria-hidden="true" className="size-5 text-brand-600" />
            Your applications
          </h2>
          {applications.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No applications yet"
              description="Choose a service to start. Your answers are saved as you go, so you can finish later."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {serviceCatalogue.slice(0, 3).map((service) => (
                    <Button key={service.slug} asChild variant="outline" size="sm">
                      <Link href={`/account/apply/${service.slug}`}>{service.name}</Link>
                    </Button>
                  ))}
                  <Button asChild size="sm">
                    <Link href="/services">All services</Link>
                  </Button>
                </div>
              }
            />
          ) : (
            <Reveal as="ul" stagger y={16} className="flex flex-col gap-3">
              {applications.map((app) => (
                <ApplicationRow key={app.id} app={app} />
              ))}
            </Reveal>
          )}
        </section>

        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <MessagesSquare aria-hidden="true" className="size-5 text-brand-600" />
                Messages
                {unreadMessages > 0 ? (
                  <span className="rounded-full bg-accent-500 px-2 py-0.5 text-xs font-bold text-brand-900">
                    {unreadMessages} new<span className="sr-only"> messages</span>
                  </span>
                ) : null}
              </h2>
              <p className="text-sm text-slate-600">Questions about an application? Message our team from the application, and read our replies here.</p>
              <Button asChild variant="outline" className="w-fit">
                <Link href="/account/messages">
                  Open messages
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <Bell aria-hidden="true" className="size-5 text-brand-600" />
                Updates
                {unread > 0 ? (
                  <span className="rounded-full bg-accent-500 px-2 py-0.5 text-xs font-bold text-brand-900">
                    {unread} new<span className="sr-only"> updates</span>
                  </span>
                ) : null}
              </h2>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-600">News about your applications will appear here and in your email.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-slate-100">
                  {notifications.map((notice) => (
                    <li key={notice.id} className="py-3 first:pt-0 last:pb-0">
                      <Link
                        href={
                          notice.applicationId
                            ? `/account/applications/${notice.applicationId}${notice.type === "message.received" ? "/messages" : ""}`
                            : "/account"
                        }
                        className="group flex flex-col gap-0.5"
                      >
                        <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 group-hover:text-brand-700">
                          {notice.readAt ? null : <span aria-hidden="true" className="size-2 rounded-full bg-accent-500" />}
                          {notice.title}
                          {notice.readAt ? null : <span className="sr-only"> (new)</span>}
                        </span>
                        <span className="text-sm text-slate-600">{notice.body}</span>
                        <span className="text-xs text-slate-500">{formatDate(notice.createdAt.toISOString())}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/account/notifications" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
                All updates and email settings
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <ShieldCheck aria-hidden="true" className="size-5 text-brand-600" />
                Security
              </h2>
              <p className="text-sm text-slate-600">Lost a device or signed in on a shared computer? Sign out everywhere to end every session.</p>
              <div className="flex flex-wrap gap-3">
                <ConfirmSignOut action={signOutAction}>
                  <LogOut aria-hidden="true" />
                  Sign out
                </ConfirmSignOut>
                <ConfirmSignOut
                  action={signOutEverywhereAction}
                  variant="ghost"
                  title="Sign out everywhere?"
                  description="This ends your session on every phone and computer, including this one. You will need your email and password to sign in again."
                  confirmLabel="Sign out everywhere"
                >
                  <MailWarning aria-hidden="true" />
                  Sign out everywhere
                </ConfirmSignOut>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <FileLock2 aria-hidden="true" className="size-5 text-brand-600" />
                Privacy and your data
              </h2>
              <p className="text-sm text-slate-600">Download a copy of everything we hold about you, or ask us to delete your account.</p>
              <Button asChild variant="outline" className="w-fit">
                <Link href="/account/privacy">
                  Manage your data
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            </CardContent>
          </Card>

        </div>
      </div>
    </div>
  );
}

export default function AccountPage({ searchParams }: PageProps<"/account">) {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <AccountContent searchParams={searchParams} />
        </Suspense>
      </Container>
    </div>
  );
}
