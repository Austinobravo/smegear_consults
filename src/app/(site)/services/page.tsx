import type { Metadata } from "next";

import { CtaBand, ServiceCard } from "@/components/marketing/blocks";
import { PageHero, Section } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { imagery } from "@/config/imagery";
import { serviceCatalogue } from "@/registration-engine/catalogue";

export const metadata: Metadata = {
  title: "Registration services",
  description:
    "CAC business name and company registration, incorporated trustees, SCUML, NAFDAC, trademark and NEPC export registration.",
};

export default function ServicesPage() {
  return (
    <>
      <PageHero
        eyebrow="Services"
        title="Choose the registration you need"
        photo={imagery.services}
        description="Every service lists the information and documents required, so you can prepare before you start."
      />
      <Section aria-label="All services" className="bg-slate-50">
        <Reveal stagger className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {serviceCatalogue.map((service) => (
            <ServiceCard key={service.slug} service={service} headingLevel="h2" />
          ))}
        </Reveal>
      </Section>
      <CtaBand />
    </>
  );
}
