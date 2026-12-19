import { ArrowLeft, Award, Download, FileText, History, MessagesSquare, Pencil, TriangleAlert, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { CancelApplication } from "@/components/portal/cancel-application";
import { PortalHeader } from "@/components/portal/portal-header";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { servicePhotos } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { formatBytes } from "@/lib/utils";
import { documentDownloadPath } from "@/modules/registrations/dto";
import { getApplication, listDocuments, listHistory } from "@/modules/registrations/queries";
import { markApplicationNoticesRead } from "@/modules/registrations/portal";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { ISSUED_OUTPUTS, issuedDocumentLabel } from "@/registration-engine/issued";
import { documentLabel } from "@/registration-engine/labels";
import { canTransition, STATUS_META } from "@/registration-engine/status";

export const metadata: Metadata = { title: "Application", robots: { index: false, follow: false } };

const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

const CHANGED_BY = { staff: "SME GEAR team", customer: "You", api_client: "Partner", system: "System" } as const;

async function ApplicationContent({
  params,
  searchParams,
}: {
  params: PageProps<"/account/applications/[id]">["params"];
  searchParams: PageProps<"/account/applications/[id]">["searchParams"];
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const customer = await requireCustomer(`/account/applications/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const scope = { kind: "owner" as const, actor: { type: "USER" as const, id: customer.userId } };
  const [application, history, allDocuments] = await Promise.all([getApplication(scope, id), listHistory(scope, id), listDocuments(scope, id)]);
  if (!application || !history || !allDocuments) notFound();
  const slug = application.service.slug as ServiceSlug;
  const documents = allDocuments.filter((d) => d.source === "applicant");
  const issued = allDocuments.filter((d) => d.source === "issued");
  await markApplicationNoticesRead(customer.userId, id);

  const definition = getServiceDefinition(slug);
  const openCorrection = application.corrections.find((c) => c.status === "OPEN");
  const editable = application.status === "DRAFT" || application.status === "ACTION_REQUIRED";
  const cancellable = canTransition(application.status, "CANCELLED");
  const people = application.persons;

  return (
    <div className="flex flex-col gap-8">
      <Link href="/account" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        All applications
      </Link>

      {query.submitted ? (
        <Alert variant="success" title="Application submitted">
          Thank you. We have emailed your reference, {application.reference}. We will let you know as soon as our review starts.
        </Alert>
      ) : null}
      {query.resubmitted ? (
        <Alert variant="success" title="Corrections submitted">
          Thank you. Our team will review your changes and get back to you.
        </Alert>
      ) : null}

      <PortalHeader
        eyebrow={application.service.name}
        title={<span className="font-mono">{application.reference}</span>}
        description={
          <div className="flex flex-col gap-2">
            <StatusBadge status={application.status} className="w-fit bg-white" />
            <p>{STATUS_META[application.status].description}</p>
          </div>
        }
        photo={servicePhotos[application.service.slug as ServiceSlug]}
      >
        {editable ? (
          <Button asChild variant="accent">
            <Link href={`/account/applications/${id}/edit`}>
              <Pencil aria-hidden="true" />
              {application.status === "DRAFT" ? "Continue application" : "Make corrections"}
            </Link>
          </Button>
        ) : null}
        {application.status !== "DRAFT" ? (
          <Button asChild variant={editable ? "inverse" : "accent"}>
            <Link href={`/account/applications/${id}/messages`}>
              <MessagesSquare aria-hidden="true" />
              Message our team
            </Link>
          </Button>
        ) : null}
      </PortalHeader>

      {openCorrection ? (
        <section aria-labelledby="correction-title" className="rounded-2xl border-2 border-accent-300 bg-accent-50 p-5">
          <h2 id="correction-title" className="flex items-center gap-2 text-lg font-bold text-accent-900">
            <TriangleAlert aria-hidden="true" className="size-5" />
            Corrections requested on {formatDateTime(openCorrection.createdAt)}
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-accent-950">{openCorrection.message}</p>
          {openCorrection.items.length > 0 ? (
            <ul className="mt-3 list-disc pl-6 text-sm text-accent-950">
              {openCorrection.items.map((item, index) => (
                <li key={index}>
                  <span className="font-semibold">{item.label}</span>
                  {item.note ? `: ${item.note}` : null}
                </li>
              ))}
            </ul>
          ) : null}
          <Button asChild variant="accent" className="mt-4">
            <Link href={`/account/applications/${id}/edit`}>
              <Pencil aria-hidden="true" />
              Make corrections
            </Link>
          </Button>
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-6">
          {application.registrationNumber || issued.length > 0 ? (
            <Reveal y={16}>
              <section aria-labelledby="registration-result" className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5">
                <h2 id="registration-result" className="flex items-center gap-2 text-lg font-bold text-emerald-900">
                  <Award aria-hidden="true" className="size-5" />
                  Your registration
                </h2>
                {application.registrationNumber ? (
                  <p className="mt-2 text-emerald-950">
                    {ISSUED_OUTPUTS[slug].numberLabel}: <span className="font-mono text-lg font-bold">{application.registrationNumber}</span>
                  </p>
                ) : null}
                {issued.length > 0 ? (
                  <ul className="mt-3 flex flex-col gap-2">
                    {issued.map((doc) => {
                      const label = issuedDocumentLabel(slug, doc.documentType);
                      return (
                        <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 ring-1 ring-emerald-200">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900">{label}</p>
                            <p className="truncate text-xs text-slate-500">
                              {doc.filename} · {formatBytes(doc.bytes)}
                            </p>
                          </div>
                          <Button asChild size="sm">
                            <a href={documentDownloadPath(doc.id)} rel="noopener">
                              <Download aria-hidden="true" />
                              Download<span className="sr-only"> {label}</span>
                            </a>
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-emerald-950">Your documents will appear here as soon as our team attaches them.</p>
                )}
              </section>
            </Reveal>
          ) : null}

          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <FileText aria-hidden="true" className="size-5 text-brand-600" />
                {issued.length > 0 ? "Documents you sent" : "Documents"}
              </h2>
              {documents.length === 0 ? (
                <p className="text-sm text-slate-600">
                  {application.status === "DRAFT" ? "Documents you upload appear here once you submit." : "No documents."}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-slate-100">
                  {documents.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{documentLabel(definition, doc.documentType)}</p>
                        <p className="truncate text-xs text-slate-500">
                          {doc.filename} · {formatBytes(doc.bytes)}
                        </p>
                      </div>
                      <Button asChild variant="outline" size="sm">
                        <a href={documentDownloadPath(doc.id)} rel="noopener">
                          <Download aria-hidden="true" />
                          Download<span className="sr-only"> {doc.filename}</span>
                        </a>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-500">Download links are private to you and expire after a few minutes.</p>
            </CardContent>
          </Card>

          {people.length > 0 || application.business ? (
            <Card>
              <CardContent className="flex flex-col gap-4">
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <Users aria-hidden="true" className="size-5 text-brand-600" />
                  Submitted details
                </h2>
                {application.business ? (
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
                    {[
                      ["Name", application.business.organizationName ?? application.business.trademarkName],
                      ["Proposed names", application.business.proposedNames.map((n) => n.name).join(", ")],
                      ["RC number", application.business.rcNumber],
                      ["TIN", application.business.tin],
                      ["Nature of business", application.business.natureOfBusiness],
                    ]
                      .filter(([, value]) => value)
                      .map(([label, value]) => (
                        <div key={label} className="contents">
                          <dt className="text-slate-600">{label}</dt>
                          <dd className="font-medium text-slate-900">{value}</dd>
                        </div>
                      ))}
                  </dl>
                ) : null}
                {people.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {people.map((person) => (
                      <li key={person.id} className="rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                        <p className="font-semibold text-slate-900">
                          {person.fullName ?? [person.firstName, person.otherName, person.surname].filter(Boolean).join(" ")}
                        </p>
                        <p className="text-slate-600">
                          {person.roles.map((r) => r.replace("trustee:", "").replace(/_/g, " ")).join(", ")}
                          {person.nin ? ` · NIN ${person.nin}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-xs text-slate-500">Identity and bank numbers are only ever shown partly.</p>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <History aria-hidden="true" className="size-5 text-brand-600" />
                Timeline
              </h2>
              <Reveal as="ol" stagger y={12} className="relative flex flex-col gap-5 border-l-2 border-brand-100 pl-5">
                {[...history].reverse().map((entry) => (
                  <li key={entry.id} className="relative">
                    <span aria-hidden="true" className="absolute top-1 -left-[1.6rem] size-3 rounded-full bg-brand-600 ring-4 ring-white" />
                    <p className="text-sm font-semibold text-slate-900">{STATUS_META[entry.toStatus].label}</p>
                    <p className="text-xs text-slate-500">
                      {formatDateTime(entry.createdAt)} · {CHANGED_BY[entry.changedBy]}
                    </p>
                    {entry.reason ? <p className="mt-1 text-sm whitespace-pre-wrap text-slate-700">{entry.reason}</p> : null}
                  </li>
                ))}
              </Reveal>
            </CardContent>
          </Card>
          {cancellable ? (
            <div className="flex justify-end">
              <CancelApplication applicationId={id} version={application.version} reference={application.reference} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function ApplicationPage({ params, searchParams }: PageProps<"/account/applications/[id]">) {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <ApplicationContent params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </div>
  );
}
