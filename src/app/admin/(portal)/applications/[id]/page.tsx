import { ArrowLeft, Award, Download, FileText, History, ListChecks, Mail, MessageSquare, MessagesSquare, Pencil, Phone, TriangleAlert, User, UserCog } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { NoAccess } from "@/components/admin/admin-page";
import { AddFollowUp, AuthorityPanel, FollowUpActions } from "@/components/admin/follow-ups";
import { EscalateToManagement } from "@/components/admin/management";
import { CHANNEL_LABELS, formatDate, formatDateTime } from "@/components/admin/format";
import { AssignmentPanel } from "@/components/admin/review/assignment-panel";
import { DeleteApplication } from "@/components/admin/review/delete-application";
import { DocumentReview } from "@/components/admin/review/document-review";
import { IssuedDocuments } from "@/components/admin/review/issued-documents";
import { AddNote } from "@/components/admin/review/notes-panel";
import { RevealableAnswers } from "@/components/admin/review/revealable-answers";
import { type CorrectionTargets, StatusPanel } from "@/components/admin/review/status-panel";
import { Reveal } from "@/components/motion/reveal";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { formatBytes } from "@/lib/utils";
import { assignmentHistory, type AssignmentHistoryEntry, listAssignableStaff } from "@/modules/assignments/assignment.service";
import { WAITING_ON_LABELS } from "@/modules/events/waiting-on";
import { LEVEL_LABELS, STATUS_LABELS } from "@/modules/follow-ups/kinds";
import { listFollowUps } from "@/modules/follow-ups/tasks.service";
import { applicationClocks } from "@/modules/follow-ups/waiting";
import { isAmendable, staffAnswers } from "@/modules/registrations/applications.service";
import { documentDownloadPath } from "@/modules/registrations/dto";
import { fileInfoFor, getApplication, listDocuments, listHistory, staffContext, uploadIdsInAnswers } from "@/modules/registrations/queries";
import { listNotes } from "@/modules/registrations/review.service";
import { STAFF_TARGET_STATUSES } from "@/modules/registrations/staff-statuses";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { topLevelFields, walkFields } from "@/registration-engine/conditions";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { documentTypesOf } from "@/registration-engine/documents";
import { ISSUED_OUTPUTS, ISSUING_STATUSES, issuedDocumentLabel } from "@/registration-engine/issued";
import { documentLabel, fieldLabel, stepOfPath } from "@/registration-engine/labels";
import { isTerminal, STATUS_META, STATUS_TRANSITIONS } from "@/registration-engine/status";
import type { ServiceDefinition } from "@/registration-engine/types";

export const metadata: Metadata = { title: "Application" };

const CHANGED_BY = { staff: "Staff", customer: "Applicant", api_client: "API partner", system: "System" } as const;

/** One line of assignment history, e.g. "Assigned to Ada Obi" or "Unassigned (staff member deactivated)". */
function assignmentSentence(entry: AssignmentHistoryEntry): string {
  const name = (value: string | null) => value ?? "a former staff member";
  switch (entry.reason) {
    case "staff_deactivated":
      return `Unassigned: ${name(entry.from)} was deactivated`;
    case "access_removed":
      return `Unassigned: ${name(entry.from)} lost access to applications`;
    case "unassigned":
      return "Moved to the unassigned queue";
    default:
      return `Assigned to ${name(entry.to)}`;
  }
}
const REVIEW_TONE = { PENDING: "neutral", ACCEPTED: "success", REJECTED: "danger" } as const;

/** Minutes as days and hours, for the waiting clocks. */
function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/** Every answer and document a correction request can point at. */
function correctionTargets(definition: ServiceDefinition): CorrectionTargets {
  const fields: CorrectionTargets["fields"] = [];
  walkFields(topLevelFields(definition), (field, path) => {
    if (field.type === "file" || field.type === "group") return;
    const step = definition.steps[stepOfPath(definition, path)]?.title ?? "";
    fields.push({ path, label: fieldLabel(definition, path), step });
  });
  const documents = [...documentTypesOf(definition).keys()].map((type) => ({ type, label: documentLabel(definition, type) }));
  return { fields, documents };
}

async function ApplicationContent({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query, admin] = await Promise.all([params, searchParams, requireAdmin()]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="applications" />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const can = (permission: Parameters<typeof admin.permissions.has>[0]) => admin.permissions.has(permission);
  const scope = { kind: "staff" as const };
  const actor = { adminId: admin.adminId, permissions: admin.permissions };
  const [application, history, context, notes, answers, allDocuments, assignable, assignments, followUps, clocks] = await Promise.all([
    getApplication(scope, id),
    listHistory(scope, id),
    staffContext(id),
    listNotes(id),
    staffAnswers(id, { reveal: false }),
    can("documents.read") ? listDocuments(scope, id) : null,
    can("registrations.assign") ? listAssignableStaff() : null,
    assignmentHistory(id, 5),
    listFollowUps(actor, { applicationId: id, page: 1, pageSize: 20 }),
    applicationClocks(id),
  ]);
  if (!application || !history || !context || !notes || !answers) notFound();

  const slug = application.service.slug as ServiceSlug;
  const definition = getServiceDefinition(slug);
  const documents = allDocuments?.filter((d) => d.source === "applicant") ?? null;
  const issued = (allDocuments ?? [])
    .filter((d) => d.source === "issued")
    .map((d) => ({ ...d, label: issuedDocumentLabel(slug, d.documentType) }));
  const outputs = ISSUED_OUTPUTS[slug];
  const issuing = (ISSUING_STATUSES as readonly string[]).includes(application.status);
  const files = await fileInfoFor(uploadIdsInAnswers(answers.values));
  const next = STATUS_TRANSITIONS[application.status].filter((s) => (STAFF_TARGET_STATUSES as readonly string[]).includes(s));
  const openCorrection = application.corrections.find((c) => c.status === "OPEN");
  const ownDraft = application.status === "DRAFT" && context.createdByAdminId === admin.adminId;
  const applicant = application.applicant;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/applications" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        All applications
      </Link>

      {query.amended ? <Alert variant="success" title="Answers updated">The change is recorded in the audit log.</Alert> : null}
      {query.resubmitted ? (
        <Alert variant="success" title="Corrections submitted">
          The application is back as resubmitted: move it to under review to check the changes.
        </Alert>
      ) : null}
      {query.submitted ? <Alert variant="success" title="Application submitted">The applicant has been emailed that we applied for them.</Alert> : null}

      <Reveal y={16} className="flex flex-col gap-4 rounded-3xl bg-white p-5 shadow-xs ring-1 ring-slate-200 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">{application.service.name}</p>
            <h1 className="font-mono text-2xl font-bold tracking-tight sm:text-3xl">{application.reference}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <StatusBadge status={application.status} />
              <span>
                via {CHANNEL_LABELS[context.channel]}
                {context.createdBy ? ` (${context.createdBy})` : context.partner ? ` (${context.partner})` : ""}
              </span>
              {application.externalReference ? <span className="font-mono">· {application.externalReference}</span> : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {application.status !== "DRAFT" && (can("conversations.read_all") || context.assignee?.id === admin.adminId) ? (
              <Button asChild variant="outline">
                <Link href={`/admin/applications/${id}/messages`}>
                  <MessagesSquare aria-hidden="true" />
                  Messages
                </Link>
              </Button>
            ) : null}
            {ownDraft && can("registrations.create_on_behalf") ? (
              <Button asChild variant="accent">
                <Link href={`/admin/applications/${id}/edit`}>
                  <Pencil aria-hidden="true" />
                  Continue draft
                </Link>
              </Button>
            ) : null}
            {application.status === "ACTION_REQUIRED" && context.createdByAdminId && can("registrations.create_on_behalf") && can("registrations.reveal_sensitive") ? (
              <Button asChild variant="accent">
                <Link href={`/admin/applications/${id}/edit`}>
                  <Pencil aria-hidden="true" />
                  Enter corrections
                </Link>
              </Button>
            ) : null}
            {isAmendable(application.status) && can("registrations.update") && can("registrations.reveal_sensitive") ? (
              <Button asChild variant="outline">
                <Link href={`/admin/applications/${id}/edit`}>
                  <Pencil aria-hidden="true" />
                  Edit answers
                </Link>
              </Button>
            ) : null}
            {can("registrations.delete") ? <DeleteApplication applicationId={id} reference={application.reference} /> : null}
          </div>
        </div>
        <dl className="grid gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">Applicant</dt>
            <dd className="mt-0.5 flex flex-col gap-0.5 font-medium text-slate-900">
              <span className="flex items-center gap-1.5">
                <User aria-hidden="true" className="size-4 text-slate-400" />
                {applicant?.fullName ?? "Unknown"}
                {applicant?.kind === "customer" ? <Badge tone="info">Account</Badge> : null}
              </span>
              {applicant?.email ? (
                <a href={`mailto:${applicant.email}`} className="flex items-center gap-1.5 text-brand-700 hover:underline">
                  <Mail aria-hidden="true" className="size-4 text-slate-400" />
                  {applicant.email}
                </a>
              ) : null}
              {applicant?.phone ? (
                <span className="flex items-center gap-1.5">
                  <Phone aria-hidden="true" className="size-4 text-slate-400" />
                  {applicant.phone}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Created</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(application.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Submitted</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(application.submittedAt)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Decided</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(application.decidedAt)}</dd>
          </div>
        </dl>
      </Reveal>

      {openCorrection ? (
        <section aria-labelledby="open-correction" className="rounded-2xl border-2 border-accent-300 bg-accent-50 p-5">
          <h2 id="open-correction" className="flex items-center gap-2 font-bold text-accent-900">
            <TriangleAlert aria-hidden="true" className="size-5" />
            Waiting on the applicant since {formatDateTime(openCorrection.createdAt)}
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-accent-950">{openCorrection.message}</p>
          {openCorrection.items.length > 0 ? (
            <ul className="mt-2 list-disc pl-6 text-sm text-accent-950">
              {openCorrection.items.map((item, index) => (
                <li key={index}>
                  <span className="font-semibold">{item.label}</span>
                  {item.note ? `: ${item.note}` : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
          {allDocuments && (issuing || issued.length > 0 || application.registrationNumber) ? (
            <Card className="ring-2 ring-emerald-200">
              <CardContent className="flex flex-col gap-4">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold">
                    <Award aria-hidden="true" className="size-5 text-emerald-600" />
                    Issued documents
                  </h2>
                  <p className="text-sm text-slate-600">
                    {`What we deliver. The applicant${context.channel === "partner" ? " and the API partner" : ""} can download these as soon as they are attached.`}
                  </p>
                </div>
                <IssuedDocuments
                  applicationId={id}
                  documents={issued}
                  types={outputs.documents}
                  numberLabel={outputs.numberLabel}
                  numberExample={outputs.numberExample}
                  registrationNumber={application.registrationNumber}
                  canIssue={can("registrations.issue_documents")}
                  open={issuing}
                />
              </CardContent>
            </Card>
          ) : null}

          {documents ? (
            <Card>
              <CardContent className="flex flex-col gap-4">
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <FileText aria-hidden="true" className="size-5 text-brand-600" />
                  Applicant&apos;s documents
                </h2>
                {documents.length === 0 ? (
                  <p className="text-sm text-slate-600">No documents attached yet. Files are attached when the application is submitted.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-slate-100">
                    {documents.map((doc) => {
                      const label = documentLabel(definition, doc.documentType);
                      return (
                        <li key={doc.id} className="flex flex-col gap-2 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                                {label}
                                <Badge tone={REVIEW_TONE[doc.reviewStatus]}>{doc.reviewStatus === "PENDING" ? "Not reviewed" : doc.reviewStatus === "ACCEPTED" ? "Accepted" : "Rejected"}</Badge>
                              </p>
                              <p className="truncate text-xs text-slate-500">
                                {doc.filename} · {formatBytes(doc.bytes)}
                                {doc.reviewNote ? ` · Note: ${doc.reviewNote}` : ""}
                              </p>
                            </div>
                            <Button asChild variant="outline" size="sm">
                              <a href={documentDownloadPath(doc.id)} target="_blank" rel="noopener noreferrer">
                                <Download aria-hidden="true" />
                                Open<span className="sr-only"> {label}</span>
                              </a>
                            </Button>
                          </div>
                          {can("documents.review") ? <DocumentReview documentId={doc.id} status={doc.reviewStatus} label={label} /> : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="text-xs text-slate-500">Each opening is logged. Links expire after a few minutes.</p>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-bold">Answers</h2>
                <p className="text-sm text-slate-600">
                  {answers.source === "submitted"
                    ? "As last submitted. Identity and bank numbers show their last four characters until revealed."
                    : answers.source === "draft"
                      ? "The draft in progress; not submitted yet."
                      : "No answers yet."}
                </p>
              </div>
              {answers.source !== "none" ? (
                <RevealableAnswers
                  key={`${answers.source}:${answers.version}`}
                  applicationId={id}
                  definition={definition}
                  values={answers.values}
                  files={files}
                  canReveal={can("registrations.reveal_sensitive")}
                />
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <UserCog aria-hidden="true" className="size-5 text-brand-600" />
                Responsibility
              </h2>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Assigned to</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {context.assignee ? (
                      <>
                        {context.assignee.id === admin.adminId ? "You" : context.assignee.fullName}
                        {context.assignedAt ? <span className="block text-xs font-normal text-slate-500">since {formatDateTime(context.assignedAt.toISOString())}</span> : null}
                      </>
                    ) : (
                      <Badge tone="warning">Unassigned</Badge>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Waiting on</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {context.waitingOn === "AUTHORITY" && context.authorityName ? context.authorityName : WAITING_ON_LABELS[context.waitingOn]}
                    {context.waitingOnSince ? <span className="block text-xs font-normal text-slate-500">since {formatDateTime(context.waitingOnSince.toISOString())}</span> : null}
                    {context.authorityExpectedAt ? <span className="block text-xs font-normal text-slate-500">expected by {formatDate(context.authorityExpectedAt.toISOString())}</span> : null}
                  </dd>
                </div>
                <div className="sm:col-span-2 xl:col-span-1 2xl:col-span-2">
                  <dt className="text-slate-500">Time so far</dt>
                  <dd className="mt-0.5 text-slate-900">
                    Our team {duration(clocks.STAFF)} · Applicant {duration(clocks.CUSTOMER)}
                    {clocks.AUTHORITY > 0 || context.waitingOn === "AUTHORITY" ? ` · Agencies ${duration(clocks.AUTHORITY)}` : ""}
                  </dd>
                </div>
              </dl>
              {can("registrations.transition") && (context.waitingOn === "AUTHORITY" || application.status === "UNDER_REVIEW" || application.status === "APPROVED") ? (
                <div className="border-t border-slate-100 pt-3">
                  <h3 className="mb-2 text-sm font-semibold text-slate-700">Filed with an agency?</h3>
                  <AuthorityPanel
                    key={`${context.waitingOn}-${context.authorityName}-${context.authorityExpectedAt?.toISOString()}`}
                    applicationId={id}
                    waiting={context.waitingOn === "AUTHORITY"}
                    authorityName={context.authorityName}
                    expectedAt={context.authorityExpectedAt?.toISOString() ?? null}
                  />
                </div>
              ) : null}
              {assignable && !isTerminal(application.status) ? (
                <AssignmentPanel
                  // Remounts with the new assignee after a change, so the form starts from what is saved.
                  key={context.assignee?.id ?? "unassigned"}
                  applicationId={id}
                  assigneeId={context.assignee?.id ?? null}
                  staff={assignable}
                  viewerId={admin.adminId}
                />
              ) : null}
              {assignments.length > 0 ? (
                <div className="border-t border-slate-100 pt-3">
                  <h3 className="text-sm font-semibold text-slate-700">Assignment history</h3>
                  <ul className="mt-2 flex flex-col gap-2 text-sm">
                    {assignments.map((entry) => (
                      <li key={entry.id} className="text-slate-700">
                        <span className="font-medium text-slate-900">{assignmentSentence(entry)}</span>
                        <span className="block text-xs text-slate-500">
                          {entry.by ? `by ${entry.by}` : "automatically"} · {formatDateTime(entry.createdAt.toISOString())}
                          {entry.note ? ` · ${entry.note}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {application.status !== "DRAFT" && !isTerminal(application.status) ? (
                <div className="border-t border-slate-100 pt-3">
                  <EscalateToManagement applicationId={id} reference={application.reference} />
                </div>
              ) : null}
            </CardContent>
          </Card>

          {followUps.ok && (followUps.items.length > 0 || !isTerminal(application.status)) && application.status !== "DRAFT" ? (
            <Card>
              <CardContent className="flex flex-col gap-4">
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <ListChecks aria-hidden="true" className="size-5 text-brand-600" />
                  Follow-ups
                </h2>
                {followUps.items.length === 0 ? <p className="text-sm text-slate-600">Nothing is due on this application.</p> : null}
                <ul className="flex flex-col gap-3">
                  {followUps.items.map((item) => {
                    const late = item.dueAt < new Date();
                    return (
                      <li key={item.id} className="flex flex-col gap-2 rounded-xl p-3 ring-1 ring-slate-200">
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-semibold text-slate-900">{item.kindLabel}</span>
                          <Badge tone={late ? "danger" : item.status === "IN_PROGRESS" ? "progress" : "info"}>{STATUS_LABELS[item.status]}</Badge>
                          {item.escalationLevel > 0 ? <Badge tone={item.escalationLevel >= 2 ? "danger" : "warning"}>{LEVEL_LABELS[item.escalationLevel]}</Badge> : null}
                        </p>
                        <p className="text-sm text-slate-700">{item.reason}</p>
                        <p className="text-xs text-slate-500">
                          {late ? "Was due" : "Due"} {formatDateTime(item.dueAt.toISOString())}
                          {item.owner ? ` · ${item.owner.id === admin.adminId ? "yours" : item.owner.fullName}` : ""}
                          {item.reminders > 0 ? ` · applicant reminded ${item.reminders === 1 ? "once" : `${item.reminders} times`}` : ""}
                        </p>
                        {item.owner?.id === admin.adminId || can("followups.manage") ? (
                          <FollowUpActions id={item.id} label={item.kindLabel} acknowledged={Boolean(item.acknowledgedAt)} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                {!isTerminal(application.status) ? (
                  <AddFollowUp applicationId={id} viewerId={admin.adminId} staff={can("followups.manage") || can("registrations.assign") ? (assignable ?? (await listAssignableStaff())) : null} />
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {can("registrations.transition") ? (
            <Card>
              <CardContent className="flex flex-col gap-4">
                <h2 className="text-lg font-bold">Status</h2>
                <StatusPanel
                  applicationId={id}
                  version={application.version}
                  status={application.status}
                  next={next}
                  targets={correctionTargets(definition)}
                  completion={{ numberLabel: outputs.numberLabel, numberExample: outputs.numberExample, issuedCount: issued.length }}
                />
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <MessageSquare aria-hidden="true" className="size-5 text-brand-600" />
                Internal notes
              </h2>
              {can("notes.write") ? <AddNote applicationId={id} /> : null}
              {notes.length === 0 ? (
                <p className="text-sm text-slate-600">No notes yet.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {notes.map((note) => (
                    <li key={note.id} className="rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                      <p className="whitespace-pre-wrap text-slate-800">{note.body}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {note.author ?? "Former staff member"} · {formatDateTime(note.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <History aria-hidden="true" className="size-5 text-brand-600" />
                History
              </h2>
              <ol className="relative flex flex-col gap-5 border-l-2 border-brand-100 pl-5">
                {[...history].reverse().map((entry) => (
                  <li key={entry.id} className="relative">
                    <span aria-hidden="true" className="absolute top-1 -left-[1.6rem] size-3 rounded-full bg-brand-600 ring-4 ring-white" />
                    <p className="text-sm font-semibold text-slate-900">{STATUS_META[entry.toStatus].label}</p>
                    <p className="text-xs text-slate-500">
                      {formatDateTime(entry.createdAt)} · {CHANGED_BY[entry.changedBy]}
                    </p>
                    {entry.reason ? <p className="mt-1 text-sm whitespace-pre-wrap text-slate-700">To applicant: {entry.reason}</p> : null}
                    {"internalNote" in entry && entry.internalNote ? (
                      <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-sm whitespace-pre-wrap text-amber-900">Internal: {entry.internalNote}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
              {application.corrections.length > 0 ? (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium text-brand-700">All correction requests ({application.corrections.length})</summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {application.corrections.map((c) => (
                      <li key={c.id} className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200">
                        <p className="font-medium">
                          {formatDateTime(c.createdAt)} · {c.status.toLowerCase()}
                        </p>
                        <p className="whitespace-pre-wrap text-slate-700">{c.message}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function AdminApplicationPage({ params, searchParams }: PageProps<"/admin/applications/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem]" />}>
      <ApplicationContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
