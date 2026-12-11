import type { Metadata } from "next";

import { CtaBand, TrustSection } from "@/components/marketing/blocks";
import { PhotoSlot } from "@/components/marketing/photo-slot";
import { PageHero, Section, SectionHeading } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { imagery } from "@/config/imagery";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = {
  title: "About us",
  description: `About ${siteConfig.name}, a Nigerian business registration and regulatory consultancy.`,
};

const values = [
  {
    title: "Clarity",
    body: "Regulatory processes are confusing. We explain what is needed in plain language, before you start.",
  },
  {
    title: "Care",
    body: "Your business is personal. We treat every application, and every document you share, with care.",
  },
  {
    title: "Accountability",
    body: "Every step of your application is recorded and visible, so you always know where things stand.",
  },
];

export default function AboutPage() {
  return (
    <>
      <PageHero
        eyebrow="About SME GEAR"
        title="We help Nigerian businesses get registered properly"
        photo={imagery.about}
        description="SME GEAR is a business registration and regulatory consultancy for entrepreneurs, SMEs, companies, NGOs, faith organisations, manufacturers and exporters."
      />
      <Section aria-labelledby="mission-heading">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal className="flex flex-col gap-5">
            <h2 id="mission-heading" className="text-3xl font-bold tracking-tight">
              Our mission
            </h2>
            <p className="text-base leading-relaxed text-slate-700 sm:text-lg">
              Formal registration opens doors: bank accounts, contracts, funding, export markets and customer trust. But
              the process can be slow and confusing, and it is easy to get wrong.
            </p>
            <p className="text-base leading-relaxed text-slate-700 sm:text-lg">
              We combine regulatory expertise with a secure online platform. You know exactly what to prepare, submit it
              once, and follow your application until it is complete.
            </p>
          </Reveal>
          <Reveal>
            <PhotoSlot photo={imagery.about} sizes="(min-width: 1024px) 45vw, 100vw" className="aspect-[4/3]" />
          </Reveal>
        </div>
      </Section>
      <Section aria-labelledby="values-heading" className="bg-slate-50">
        <SectionHeading id="values-heading" eyebrow="What we stand for" title="Our values" />
        <Reveal as="ul" stagger className="mt-12 grid gap-5 md:grid-cols-3">
          {values.map((value, index) => (
            <li key={value.title} className="rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
              <span className="text-sm font-extrabold text-accent-700">0{index + 1}</span>
              <h3 className="mt-2 text-lg font-bold text-brand-800">{value.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{value.body}</p>
            </li>
          ))}
        </Reveal>
      </Section>
      <TrustSection />
      <CtaBand />
    </>
  );
}
