import { Clock, FileCheck2, ListChecks } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { PortalHeader } from "@/components/portal/portal-header";
import { StartApplicationForm } from "@/components/portal/start-application-form";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { servicePhotos } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { openDraftFor } from "@/modules/registrations/portal";
import { getServiceBySlug, type ServiceSlug } from "@/registration-engine/catalogue";
import { topLevelFields, walkFields } from "@/registration-engine/conditions";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { describeKinds } from "@/registration-engine/uploads";

export const metadata: Metadata = { title: "Start an application", robots: { index: false, follow: false } };

/** The documents a service asks for, for the checklist shown before starting. */
function documentChecklist(slug: ServiceSlug) {
  const items: { label: string; required: boolean; conditional: boolean; formats: string; perPerson: boolean }[] = [];
  const seen = new Set<string>();
  walkFields(topLevelFields(getServiceDefinition(slug)), (field, path) => {
    if (field.type !== "file" || seen.has(field.documentType)) return;
    seen.add(field.documentType);
    items.push({
      label: field.label,
      required: Boolean(field.required),
      conditional: Boolean(field.visibleWhen),
      formats: describeKinds(field.kinds),
      perPerson: path.includes("."),
    });
  });
  return items;
}

async function StartContent({ params }: { params: PageProps<"/account/apply/[slug]">["params"] }) {
  const { slug } = await params;
  const service = getServiceBySlug(slug);
  if (!service) notFound();
  const customer = await requireCustomer(`/account/apply/${slug}`);
  const draft = await openDraftFor(customer.userId, slug);
  const definition = getServiceDefinition(service.slug);
  const checklist = documentChecklist(service.slug);

  return (
    <div className="flex flex-col gap-8">
      <PortalHeader eyebrow={service.agency} title={service.name} description={<p>{definition.intro}</p>} photo={servicePhotos[service.slug]} />
      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <Reveal stagger className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <FileCheck2 aria-hidden="true" className="size-5 text-brand-600" />
                Documents to have ready
              </h2>
              <p className="text-sm text-slate-600">Scans or clear photos are fine. Each file can be up to 8 MB.</p>
              <ul className="flex flex-col divide-y divide-slate-100">
                {checklist.map((item) => (
                  <li key={item.label} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                    <span className="font-medium text-slate-900">
                      {item.label}
                      {item.perPerson ? <span className="font-normal text-slate-500"> (for each person)</span> : null}
                    </span>
                    <span className="text-xs text-slate-500">
                      {item.conditional ? "If it applies · " : item.required ? "Required · " : "Optional · "}
                      {item.formats}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <ListChecks aria-hidden="true" className="size-5 text-brand-600" />
                What we will ask
              </h2>
              <ol className="flex flex-col gap-3">
                {definition.steps.map((step, index) => (
                  <li key={step.key} className="flex gap-3 text-sm">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 font-semibold text-brand-700">{index + 1}</span>
                    <span>
                      <span className="font-semibold text-slate-900">{step.title}</span>
                      {step.description ? <span className="block text-slate-600">{step.description}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </Reveal>
        <aside aria-label="Start" className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="text-lg font-bold">{draft ? "You have a draft for this service" : "Ready to begin?"}</h2>
              <p className="flex items-start gap-2 text-sm text-slate-600">
                <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-600" />
                {draft
                  ? `Draft ${draft.reference} is saved. Pick up where you left off.`
                  : "Your answers save automatically, so you can stop and come back at any time before you submit."}
              </p>
              <StartApplicationForm serviceSlug={service.slug} resume={Boolean(draft)} />
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function StartApplicationPage({ params }: PageProps<"/account/apply/[slug]">) {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <StartContent params={params} />
        </Suspense>
      </Container>
    </div>
  );
}
