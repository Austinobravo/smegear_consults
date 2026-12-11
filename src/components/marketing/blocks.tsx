import {
  Activity,
  ArrowRight,
  ChevronDown,
  CircleCheck,
  Headset,
  Layers,
  ListChecks,
  Lock,
  type LucideIcon,
  RefreshCw,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { HoverCard } from "@/components/motion/hover-card";
import { Reveal } from "@/components/motion/reveal";
import { ServiceIcon } from "@/components/shared/service-icon";
import { Button } from "@/components/ui/button";
import { benefits, type BenefitIcon, faqs, processSteps, trustPoints } from "@/config/content";
import { imagery, servicePhotos } from "@/config/imagery";
import { siteConfig } from "@/config/site";
import { cn } from "@/lib/utils";
import { serviceCatalogue, type ServiceCatalogueEntry } from "@/registration-engine/catalogue";

import { PhotoSlot } from "./photo-slot";
import { Container, Section, SectionHeading } from "./section";

export function ServiceCard({
  service,
  headingLevel = "h3",
}: {
  service: ServiceCatalogueEntry;
  headingLevel?: "h2" | "h3";
}) {
  const Heading = headingLevel;
  const photo = servicePhotos[service.slug];
  return (
    <HoverCard className="group relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-colors duration-300 hover:border-brand-200 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-brand-500 has-[a:focus-visible]:ring-offset-2">
      <div className="relative aspect-[16/10] overflow-hidden bg-slate-100">
        {/* Decorative: the card's heading and summary carry the meaning. */}
        <Image
          data-hover-media=""
          src={photo.src}
          alt=""
          width={photo.width}
          height={photo.height}
          sizes="(min-width: 1280px) 22vw, (min-width: 1024px) 30vw, (min-width: 640px) 45vw, 100vw"
          style={photo.position ? { objectPosition: photo.position } : undefined}
          className="h-full w-full object-cover"
        />
        <div
          aria-hidden="true"
          data-hover-shade=""
          className="absolute inset-0 bg-gradient-to-t from-brand-950/60 via-brand-950/10 to-transparent opacity-80"
        />
      </div>
      <div className="relative flex flex-1 flex-col px-6 pb-6">
        <span
          data-hover-icon=""
          className="-mt-6 flex size-12 items-center justify-center rounded-xl bg-brand-700 text-white shadow-lg ring-4 ring-white transition-colors group-hover:bg-accent-500 group-hover:text-brand-950"
        >
          <ServiceIcon name={service.icon} className="size-6" />
        </span>
        <Heading className="mt-4 text-lg font-bold leading-snug">
          <Link
            href={`/services/${service.slug}`}
            className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none"
          >
            {service.name}
          </Link>
        </Heading>
        <p className="mt-1 text-xs font-medium text-slate-500">{service.agency}</p>
        <p className="mt-3 flex-1 text-sm leading-relaxed text-slate-600">{service.summary}</p>
        <span className="relative mt-5 inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-brand-700">
          View requirements
          <ArrowRight data-hover-arrow="" aria-hidden="true" className="size-4" />
          <span
            aria-hidden="true"
            data-hover-line=""
            className="absolute inset-x-0 -bottom-1 h-0.5 origin-left scale-x-0 rounded-full bg-accent-500"
          />
        </span>
      </div>
    </HoverCard>
  );
}

export function ServicesSection() {
  return (
    <Section id="services" aria-labelledby="services-heading" className="bg-slate-50">
      <SectionHeading
        id="services-heading"
        eyebrow="Our services"
        title="Registrations for every stage of your business"
        description="From your first business name to exporting your products, we prepare and manage the filing with the right agency."
      />
      <Reveal stagger className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {serviceCatalogue.map((service) => (
          <ServiceCard key={service.slug} service={service} />
        ))}
      </Reveal>
    </Section>
  );
}

export function ProcessSteps({ className }: { className?: string }) {
  return (
    <Reveal as="ol" stagger className={cn("grid gap-6 sm:grid-cols-2 lg:grid-cols-4", className)}>
      {processSteps.map((step, index) => (
        <li
          key={step.title}
          className="relative flex flex-col gap-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-accent-500 text-base font-extrabold text-brand-900">
            {index + 1}
          </span>
          <h3 className="text-base font-bold">{step.title}</h3>
          <p className="text-sm leading-relaxed text-slate-600">{step.body}</p>
        </li>
      ))}
    </Reveal>
  );
}

export function HowItWorksSection() {
  return (
    <Section id="how-it-works" aria-labelledby="how-heading">
      <SectionHeading
        id="how-heading"
        eyebrow="How it works"
        title="Four clear steps from application to certificate"
        description="No queues and no guesswork. Know what is needed, submit once and follow your progress."
      />
      <div className="mt-12 grid items-center gap-8 lg:grid-cols-[0.9fr_1.4fr]">
        <Reveal>
          <PhotoSlot
            photo={imagery.howItWorks}
            sizes="(min-width: 1024px) 35vw, 100vw"
            className="aspect-[4/3] lg:aspect-[4/5]"
          />
        </Reveal>
        <ProcessSteps className="lg:grid-cols-2" />
      </div>
    </Section>
  );
}

const benefitIcons: Record<BenefitIcon, LucideIcon> = {
  layers: Layers,
  "list-checks": ListChecks,
  lock: Lock,
  activity: Activity,
  refresh: RefreshCw,
  headset: Headset,
};

export function WhyChooseSection() {
  return (
    <Section aria-labelledby="why-heading" className="bg-slate-50">
      <SectionHeading
        id="why-heading"
        eyebrow="Why SME GEAR"
        title="A consultancy built around you"
        description="We combine regulatory know-how with a secure online platform, so registration takes less effort."
      />
      <Reveal as="ul" stagger className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {benefits.map((benefit) => {
          const Icon = benefitIcons[benefit.icon];
          return (
            <li key={benefit.title} className="flex gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white text-brand-700 shadow-sm ring-1 ring-slate-200">
                <Icon aria-hidden="true" className="size-5" />
              </span>
              <div>
                <h3 className="text-base font-bold">{benefit.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{benefit.body}</p>
              </div>
            </li>
          );
        })}
      </Reveal>
    </Section>
  );
}

export function TrustSection() {
  return (
    <section aria-labelledby="trust-heading" className="bg-brand-900 py-16 text-white sm:py-20">
      <Container className="grid items-center gap-12 lg:grid-cols-2">
        <Reveal className="flex flex-col gap-4">
          <p className="text-sm font-semibold tracking-wide text-accent-400 uppercase">Trust and security</p>
          <h2 id="trust-heading" className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Your identity documents deserve serious protection
          </h2>
          <p className="text-base leading-relaxed text-brand-100 sm:text-lg">
            Registrations involve your NIN, BVN, signatures and bank details. We treat that information as confidential
            from the moment you upload it.
          </p>
        </Reveal>
        <Reveal as="ul" stagger className="grid gap-4 sm:grid-cols-2">
          {trustPoints.map((point) => (
            <li key={point.title} className="rounded-2xl bg-white/5 p-5 ring-1 ring-white/10">
              <CircleCheck aria-hidden="true" className="size-5 text-accent-400" />
              <h3 className="mt-3 text-base font-semibold text-white">{point.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-brand-200">{point.body}</p>
            </li>
          ))}
        </Reveal>
      </Container>
    </section>
  );
}

/** Native disclosure widgets: keyboard and screen-reader accessible without JavaScript. */
export function FaqList({ items = faqs }: { items?: readonly { question: string; answer: string }[] }) {
  return (
    <Reveal className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      {items.map((faq) => (
        <details key={faq.question} className="group px-5 sm:px-6">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-left text-base font-semibold text-slate-900 [&::-webkit-details-marker]:hidden">
            {faq.question}
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
            />
          </summary>
          <p className="pb-5 text-sm leading-relaxed text-slate-600 sm:text-base">{faq.answer}</p>
        </details>
      ))}
    </Reveal>
  );
}

export function FaqSection() {
  return (
    <Section id="faqs" aria-labelledby="faq-heading">
      <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
        <SectionHeading
          id="faq-heading"
          align="left"
          eyebrow="FAQs"
          title="Questions we hear often"
          description="Can't find your answer? Our consultants are happy to help."
        />
        <FaqList />
      </div>
    </Section>
  );
}

export function CtaBand() {
  return (
    <section aria-labelledby="cta-heading" className="py-16 sm:py-20">
      <Container>
        <Reveal className="relative overflow-hidden rounded-3xl bg-accent-500 px-6 py-12 sm:px-12 lg:flex lg:items-center lg:justify-between lg:gap-8">
          <div
            aria-hidden="true"
            className="absolute -top-24 -right-24 size-72 rounded-full bg-accent-300/60 blur-2xl"
          />
          <div className="relative max-w-2xl">
            <h2 id="cta-heading" className="text-2xl font-extrabold tracking-tight text-brand-950 sm:text-3xl">
              Ready to make your business official?
            </h2>
            <p className="mt-3 text-base text-brand-900">
              Choose a service, see exactly what you need and start your application today.
            </p>
          </div>
          <div className="relative mt-8 flex flex-col gap-3 sm:flex-row lg:mt-0">
            <Button asChild size="lg">
              <Link href="/services">
                Start Registration
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="border-brand-900/20 bg-white/70 hover:bg-white">
              <Link href="/track">Track Application</Link>
            </Button>
          </div>
        </Reveal>
      </Container>
    </section>
  );
}

/**
 * Start-application call to action. With online applications switched off,
 * it points people to a consultant instead.
 */
export function ApplyCta({ service }: { service: ServiceCatalogueEntry }) {
  if (siteConfig.features.onlineApplications) {
    return (
      <Button asChild size="lg" variant="accent" className="w-full">
        <Link href={`/account/apply/${service.slug}`}>
          Start application
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl bg-accent-50 p-3 text-sm text-accent-900 ring-1 ring-accent-200">
        Online applications are opening soon. Contact us and a consultant will start your {service.name.toLowerCase()}{" "}
        today.
      </p>
      <Button asChild size="lg" variant="accent" className="w-full">
        <Link href="/contact">
          Contact a consultant
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
