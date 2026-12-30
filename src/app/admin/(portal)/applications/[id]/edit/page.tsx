import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { NoAccess } from "@/components/admin/admin-page";
import { RegistrationForm } from "@/components/registration/registration-form";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { recordAudit } from "@/modules/audit/audit.service";
import { isAmendable, loadDraft, staffAnswers } from "@/modules/registrations/applications.service";
import { fileInfoFor, getApplication, staffContext, uploadIdsInAnswers } from "@/modules/registrations/queries";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";

export const metadata: Metadata = { title: "Edit application" };

/**
 * Three jobs, one form:
 * - a draft this staff member started for someone: fill it in and submit it;
 * - corrections requested on an application staff filed: enter what the applicant sent
 *   and resubmit it, so it goes back for review;
 * - submitted answers: amend them (registrations.update).
 * The last two show full identity numbers, which is why opening them is audited.
 */
async function EditContent({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, admin] = await Promise.all([params, requireAdmin()]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [application, context] = await Promise.all([getApplication({ kind: "staff" }, id), staffContext(id)]);
  if (!application || !context) notFound();
  const definition = getServiceDefinition(application.service.slug as ServiceSlug);
  const back = `/admin/applications/${id}`;
  const maxFileBytes = getEnv().UPLOAD_MAX_FILE_BYTES;

  const header = (eyebrow: string, intro: string) => (
    <>
      <Link href={back} className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to {application.reference}
      </Link>
      <div>
        <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">{eyebrow}</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{definition.title}</h1>
        <p className="mt-1 text-slate-600">
          <span className="font-mono font-semibold text-slate-900">{application.reference}</span> for {application.applicant?.fullName ?? "the applicant"}. {intro}
        </p>
      </div>
    </>
  );

  if (application.status === "DRAFT") {
    if (!admin.permissions.has("registrations.create_on_behalf")) return <NoAccess what="this draft" />;
    if (context.createdByAdminId !== admin.adminId) {
      return (
        <Alert variant="info" title="Another staff member's draft">
          Only the staff member who started this application can fill it in until it is submitted.
        </Alert>
      );
    }
    const draft = await loadDraft({ type: "ADMIN", id: admin.adminId }, id);
    if (!draft.ok) notFound();
    return (
      <div className="flex flex-col gap-6">
        {header("Applying on their behalf", "Answers save automatically. Validation is the same as for applicants.")}
        {/* Keyed: Next keeps a visited page mounted, and a form left mid-submit must not be reused. */}
        <RegistrationForm
          key={`staff:${draft.status}`}
          mode="staff"
          returnTo={back}
          applicationId={id}
          reference={draft.reference}
          definition={definition}
          status={draft.status}
          initialValues={draft.values}
          initialVersion={draft.version}
          savedAt={draft.savedAt?.toISOString() ?? null}
          files={await fileInfoFor(uploadIdsInAnswers(draft.values))}
          maxFileBytes={maxFileBytes}
          emailVerified
          correction={null}
        />
      </div>
    );
  }

  if (application.status === "ACTION_REQUIRED") {
    if (!context.createdByAdminId) {
      return (
        <Alert variant="info" title="The applicant makes these corrections">
          This application was not filed by our staff, so the applicant (or the partner who applied for them) sends the corrections.
        </Alert>
      );
    }
    // Submitting uses the on-behalf permission; the form holds full identity numbers.
    if (!admin.permissions.has("registrations.create_on_behalf") || !admin.permissions.has("registrations.reveal_sensitive")) {
      return <NoAccess what="entering corrections" />;
    }
    const draft = await loadDraft({ type: "ADMIN", id: admin.adminId }, id);
    if (!draft.ok) notFound();
    await recordAudit({ actorType: "ADMIN", actorId: admin.adminId, action: "registration.answers_opened", entityType: "RegistrationApplication", entityId: id, metadata: { reference: application.reference, purpose: "corrections" } });
    const open = application.corrections.find((c) => c.status === "OPEN");
    return (
      <div className="flex flex-col gap-6">
        {header("Enter corrections", "Change what the applicant sent you, then submit: the application goes back for review. Answers save automatically.")}
        <RegistrationForm
          key={`correct:${draft.status}`}
          mode="staff"
          returnTo={back}
          applicationId={id}
          reference={draft.reference}
          definition={definition}
          status={draft.status}
          initialValues={draft.values}
          initialVersion={draft.version}
          savedAt={draft.savedAt?.toISOString() ?? null}
          files={await fileInfoFor(uploadIdsInAnswers(draft.values))}
          maxFileBytes={maxFileBytes}
          emailVerified
          correction={open ? { message: open.message, items: open.items } : null}
        />
      </div>
    );
  }

  // The form holds the answers in full (identity and bank numbers included), so it needs both permissions.
  if (!admin.permissions.has("registrations.update") || !admin.permissions.has("registrations.reveal_sensitive")) {
    return <NoAccess what="editing answers" />;
  }
  if (!isAmendable(application.status)) redirect(back);
  const answers = await staffAnswers(id, { reveal: true });
  if (!answers || answers.source !== "submitted") redirect(back);
  // Full identity numbers are shown here, so opening the screen is recorded.
  await recordAudit({ actorType: "ADMIN", actorId: admin.adminId, action: "registration.answers_opened", entityType: "RegistrationApplication", entityId: id, metadata: { reference: application.reference } });
  return (
    <div className="flex flex-col gap-6">
      {header("Amend submitted answers", "Nothing changes until you save. To change a file, choose Replace and upload the new one: the old file is kept in the history.")}
      <RegistrationForm
        key={`amend:${answers.version}`}
        mode="amend"
        returnTo={back}
        applicationId={id}
        reference={application.reference}
        definition={definition}
        status={application.status}
        initialValues={answers.values}
        initialVersion={answers.version}
        savedAt={null}
        files={await fileInfoFor(uploadIdsInAnswers(answers.values))}
        maxFileBytes={maxFileBytes}
        emailVerified
        correction={null}
      />
    </div>
  );
}

export default function AdminEditApplicationPage({ params }: PageProps<"/admin/applications/[id]/edit">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem]" />}>
      <EditContent params={params} />
    </Suspense>
  );
}
