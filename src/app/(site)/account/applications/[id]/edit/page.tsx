import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { RegistrationForm } from "@/components/registration/registration-form";
import { Skeleton } from "@/components/ui/states";
import { requireCustomer } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { loadDraft } from "@/modules/registrations/applications.service";
import { emailVerified, ownFileInfo } from "@/modules/registrations/portal";
import { getApplication } from "@/modules/registrations/queries";
import { getServiceDefinition } from "@/registration-engine/definitions";
import type { FormValues } from "@/registration-engine/types";

export const metadata: Metadata = { title: "Application form", robots: { index: false, follow: false } };

/** Every upload id in the answers, wherever it sits. */
function uploadIds(values: unknown, out: string[] = []): string[] {
  if (Array.isArray(values)) values.forEach((v) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? out.push(v) : uploadIds(v, out)));
  else if (values && typeof values === "object") Object.values(values).forEach((v) => uploadIds(v, out));
  return out;
}

async function EditContent({ params }: { params: PageProps<"/account/applications/[id]/edit">["params"] }) {
  const { id } = await params;
  const customer = await requireCustomer(`/account/applications/${id}/edit`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const actor = { type: "USER" as const, id: customer.userId };
  const draft = await loadDraft(actor, id);
  if (!draft.ok) notFound();
  if (draft.status !== "DRAFT" && draft.status !== "ACTION_REQUIRED") redirect(`/account/applications/${id}`);

  const definition = getServiceDefinition(draft.serviceSlug);
  const [files, verified, detail] = await Promise.all([
    ownFileInfo(customer.userId, uploadIds(draft.values)),
    emailVerified(customer.userId),
    draft.status === "ACTION_REQUIRED" ? getApplication({ kind: "owner", actor }, id) : null,
  ]);
  const open = detail?.corrections.find((c) => c.status === "OPEN");

  return (
    <div className="flex flex-col gap-6">
      <Link href={`/account/applications/${id}`} className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to application
      </Link>
      <div>
        <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">{draft.status === "ACTION_REQUIRED" ? "Corrections" : "Application"}</p>
        <h1 className="text-3xl font-bold tracking-tight">{definition.title}</h1>
        <p className="mt-1 text-slate-600">
          Reference <span className="font-mono font-semibold text-slate-900">{draft.reference}</span>. Your answers save automatically.
        </p>
      </div>
      {/* Keyed: Next keeps a visited page mounted; after a submission, corrections need a fresh form. */}
      <RegistrationForm
        key={draft.status}
        returnTo={`/account/applications/${id}`}
        applicationId={id}
        reference={draft.reference}
        definition={definition}
        status={draft.status}
        initialValues={draft.values as FormValues}
        initialVersion={draft.version}
        savedAt={draft.savedAt?.toISOString() ?? null}
        files={files}
        maxFileBytes={getEnv().UPLOAD_MAX_FILE_BYTES}
        emailVerified={verified}
        correction={open ? { message: open.message, items: open.items } : null}
      />
    </div>
  );
}

export default function EditApplicationPage({ params }: PageProps<"/account/applications/[id]/edit">) {
  return (
    <div className="bg-slate-50">
      <Container className="max-w-4xl py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-[32rem]" />}>
          <EditContent params={params} />
        </Suspense>
      </Container>
    </div>
  );
}
