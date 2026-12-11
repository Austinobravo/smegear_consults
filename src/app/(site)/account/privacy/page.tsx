import { ArrowLeft, Download, FileLock2, ScrollText, UserX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { DeleteAccountRequest } from "@/components/portal/delete-account-request";
import { PortalHeader } from "@/components/portal/portal-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { imagery } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { latestDeletionRequest } from "@/modules/privacy/privacy.service";

export const metadata: Metadata = { title: "Privacy and your data", robots: { index: false, follow: false } };

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
const formatDate = (iso: string | Date) => dateFormat.format(new Date(iso));

async function PrivacyContent() {
  const customer = await requireCustomer("/account/privacy");
  const [request, consents] = await Promise.all([
    latestDeletionRequest(customer.userId),
    getDb().consentRecord.findMany({
      where: { userId: customer.userId },
      orderBy: { grantedAt: "desc" },
      select: { id: true, purpose: true, policyVersion: true, grantedAt: true, withdrawnAt: true },
    }),
  ]);
  const open = request && (request.status === "OPEN" || request.status === "IN_PROGRESS");

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Reveal>
        <Card className="h-full">
          <CardContent className="flex h-full flex-col gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Download aria-hidden="true" className="size-5 text-brand-600" />
              Download your data
            </h2>
            <p className="text-sm text-slate-600">
              A file with your account details, consents, every application with your answers, its progress and your notifications. Keep it
              somewhere safe: it can include identity and bank numbers you gave us.
            </p>
            <Button asChild className="mt-auto w-fit">
              <a href="/api/v1/me/data-export" download>
                <Download aria-hidden="true" />
                Download my data (JSON)
              </a>
            </Button>
          </CardContent>
        </Card>
      </Reveal>

      <Reveal>
        <Card className="h-full">
          <CardContent className="flex h-full flex-col gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <UserX aria-hidden="true" className="size-5 text-brand-600" />
              Delete your account
            </h2>
            {open ? (
              <Alert variant="info" title={`Request ${request.reference} received`}>
                You asked on {formatDate(request.createdAt)}. We will email you the outcome within 30 days of that date.
              </Alert>
            ) : (
              <>
                {request?.status === "REJECTED" ? (
                  <Alert variant="warning" title={`We could not complete request ${request.reference}`}>
                    {request.notes ?? "Please contact us for details."}
                  </Alert>
                ) : null}
                <p className="text-sm text-slate-600">
                  We delete your sign-in, contact details, drafts and notifications. Applications filed with a government agency are kept only for as
                  long as the law requires.
                </p>
                <div className="mt-auto">
                  <DeleteAccountRequest />
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </Reveal>

      <Reveal className="lg:col-span-2">
        <Card>
          <CardContent className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <ScrollText aria-hidden="true" className="size-5 text-brand-600" />
              What you agreed to
            </h2>
            {consents.length === 0 ? (
              <p className="text-sm text-slate-600">No consents recorded yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-100 text-sm">
                {consents.map((consent) => (
                  <li key={consent.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="text-slate-800">
                      Privacy notice version {consent.policyVersion} <span className="text-slate-500">({consent.purpose.replace(/_/g, " ")})</span>
                    </span>
                    <span className="text-slate-600">
                      {consent.withdrawnAt ? `Withdrawn ${formatDate(consent.withdrawnAt)}` : `Agreed ${formatDate(consent.grantedAt)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-slate-600">
              Read the{" "}
              <Link href="/privacy" className="font-medium text-brand-700 underline-offset-2 hover:underline">
                privacy notice
              </Link>{" "}
              for how we use your data and how to reach us about it.
            </p>
          </CardContent>
        </Card>
      </Reveal>
    </div>
  );
}

export default function PrivacyPage() {
  return (
    <Container className="flex flex-col gap-6 py-8 sm:py-10">
      <Link href="/account" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        My account
      </Link>
      <PortalHeader
        eyebrow="Your rights"
        title={
          <span className="flex items-center gap-3">
            <FileLock2 aria-hidden="true" className="size-8 shrink-0 text-accent-300" />
            Privacy and your data
          </span>
        }
        description="Under the Nigeria Data Protection Act you can get a copy of your data and ask us to delete it."
        photo={imagery.privacy}
      />
      <Suspense fallback={<Skeleton className="h-72" />}>
        <PrivacyContent />
      </Suspense>
    </Container>
  );
}
