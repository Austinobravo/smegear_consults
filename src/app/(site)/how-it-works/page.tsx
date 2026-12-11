import type { Metadata } from "next";

import { CtaBand, FaqList, ProcessSteps } from "@/components/marketing/blocks";
import { PageHero, Section, SectionHeading } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { StatusBadge } from "@/components/ui/badge";
import { faqs } from "@/config/content";
import { imagery } from "@/config/imagery";
import { APPLICATION_STATUSES, STATUS_META } from "@/registration-engine/status";

export const metadata: Metadata = {
  title: "How it works",
  description: "How an SME GEAR registration works, from choosing a service to receiving your certificate.",
};

export default function HowItWorksPage() {
  return (
    <>
      <PageHero
        eyebrow="How it works"
        title="A clear path from application to certificate"
        description="Know what to prepare, submit once, and follow every stage of your registration."
        photo={imagery.howItWorks}
      />
      <Section aria-label="Steps" className="bg-slate-50">
        <ProcessSteps />
      </Section>

      <Section aria-labelledby="statuses-heading">
        <SectionHeading
          id="statuses-heading"
          eyebrow="Application status"
          title="What each status means"
          description="Your dashboard and email updates use these statuses, so you always know what happens next."
        />
        <Reveal as="dl" stagger y={20} className="mx-auto mt-10 grid max-w-4xl gap-x-8 gap-y-5 sm:grid-cols-2">
          {APPLICATION_STATUSES.map((status) => (
            <div key={status} className="flex flex-col items-start gap-1.5 rounded-xl border border-slate-200 p-4">
              <dt>
                <StatusBadge status={status} />
              </dt>
              <dd className="text-sm text-slate-600">{STATUS_META[status].description}</dd>
            </div>
          ))}
        </Reveal>
      </Section>

      <Section aria-labelledby="hiw-faq-heading" className="bg-slate-50">
        <SectionHeading id="hiw-faq-heading" title="Frequently asked questions" />
        <div className="mx-auto mt-10 max-w-3xl">
          <FaqList items={faqs} />
        </div>
      </Section>
      <CtaBand />
    </>
  );
}
