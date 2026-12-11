import { ArrowRight, CircleCheck, ShieldCheck } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import {
  CtaBand,
  FaqSection,
  HowItWorksSection,
  ServicesSection,
  TrustSection,
  WhyChooseSection,
} from "@/components/marketing/blocks";
import { Container } from "@/components/marketing/section";
import { BentoGallery } from "@/components/motion/bento-gallery";
import { HorizontalText } from "@/components/motion/horizontal-text";
import { ImageSequence } from "@/components/motion/image-sequence";
import { IntroMotion } from "@/components/motion/intro";
import { LineReveal } from "@/components/motion/line-reveal";
import { Parallax } from "@/components/motion/parallax";
import { Reveal } from "@/components/motion/reveal";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { galleryPhotos, imagery, sequenceStages } from "@/config/imagery";

const regulators = ["CAC", "NAFDAC", "SCUML / EFCC", "NEPC", "Trademarks Registry"];

export default function HomePage() {
  return (
    <>
      <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden bg-brand-950 text-white">
        {/* Background photo, drifting slightly on scroll, under a navy gradient that keeps the text readable. */}
        <Parallax amount={6} className="absolute inset-0 -z-10">
          <Image
            src={imagery.heroBackground.src}
            alt=""
            fill
            preload
            sizes="100vw"
            className="scale-110 object-cover"
            style={{ objectPosition: imagery.heroBackground.position }}
          />
        </Parallax>
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-brand-950/85 lg:bg-transparent lg:bg-gradient-to-r lg:from-brand-950 lg:via-brand-950/90 lg:to-brand-900/45"
        />
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 -z-10 h-40 bg-gradient-to-t from-brand-950/80 to-transparent"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 opacity-[0.08] [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:22px_22px]"
        />
        <Container className="relative flex min-h-[calc(100svh-4rem)] items-center py-20 lg:py-28">
          <IntroMotion className="grid w-full items-end gap-12 lg:grid-cols-[1.35fr_1fr]">
            <div className="flex flex-col gap-6">
              <p
                data-intro-item=""
                className="inline-flex w-fit items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm font-medium text-accent-300 ring-1 ring-white/15 backdrop-blur"
              >
                Business registration and regulatory consultancy
              </p>
              <h1
                id="hero-heading"
                data-intro-heading=""
                data-gradient-text=""
                className="text-gradient-hero w-fit max-w-full text-4xl font-extrabold tracking-tight sm:text-6xl xl:text-7xl"
              >
                Register your business with confidence
              </h1>
              <p data-intro-item="" className="max-w-xl text-lg leading-relaxed text-brand-100">
                CAC, NGO, SCUML, NAFDAC, trademark and export registrations, prepared by experienced consultants and
                tracked online from start to finish.
              </p>
              <div data-intro-item="" className="flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" variant="accent">
                  <Link href="/services">
                    Start Registration
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="inverse">
                  <Link href="/track">Track Application</Link>
                </Button>
              </div>
              <ul
                data-intro-item=""
                className="flex flex-col gap-2 pt-2 text-sm text-brand-100 sm:flex-row sm:flex-wrap sm:gap-x-6"
              >
                {["Clear requirements upfront", "Secure document handling", "Status updates by email"].map((item) => (
                  <li key={item} className="flex items-center gap-2">
                    <CircleCheck aria-hidden="true" className="size-4 text-accent-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            {/* Illustrates the tracking feature; not a real customer's application. */}
            <div
              data-intro-chip=""
              aria-hidden="true"
              className="hidden w-full max-w-sm flex-col gap-4 justify-self-end rounded-3xl bg-white/10 p-5 ring-1 ring-white/20 backdrop-blur-md lg:flex"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-xl bg-white text-brand-700">
                  <ShieldCheck className="size-5" />
                </span>
                <span className="flex flex-col">
                  <span className="text-sm font-semibold text-white">Every stage, tracked</span>
                  <span className="text-xs text-brand-100">Follow your application online</span>
                </span>
              </div>
              <ul className="flex flex-col gap-2 rounded-2xl bg-white p-3 text-slate-800">
                {(["SUBMITTED", "UNDER_REVIEW", "APPROVED"] as const).map((status, index) => (
                  <li key={status} className="flex items-center gap-3 rounded-xl px-2 py-1.5">
                    <span className="w-4 text-xs font-semibold text-slate-500">{index + 1}</span>
                    <StatusBadge status={status} />
                  </li>
                ))}
              </ul>
            </div>
          </IntroMotion>
        </Container>
      </section>

      <section aria-label="Agencies we file with" className="border-b border-slate-200 bg-white">
        <Container className="flex flex-col items-center gap-4 py-8 sm:flex-row sm:justify-center sm:gap-8">
          <p className="text-sm font-medium text-slate-500">We prepare filings for</p>
          <Reveal as="ul" stagger y={16} className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            {regulators.map((name) => (
              <li key={name} className="text-base font-bold tracking-tight text-slate-700">
                {name}
              </li>
            ))}
          </Reveal>
        </Container>
      </section>

      <HorizontalText
        rows={[
          ["Business names", "Companies", "NGOs", "Trademarks"],
          ["NAFDAC", "SCUML", "Export licences", "CAC"],
        ]}
        className="border-b border-slate-200 bg-white"
      />

      <ServicesSection />

      <section aria-labelledby="promise-heading" className="bg-white">
        <Container className="flex flex-col gap-8 py-20 lg:py-28">
          <h2 id="promise-heading" className="text-sm font-semibold tracking-widest text-accent-700 uppercase">
            Why people come to us
          </h2>
          <LineReveal className="max-w-5xl text-3xl leading-tight font-bold tracking-tight text-slate-900 sm:text-5xl sm:leading-tight">
            Registering a business in Nigeria should not mean weeks of guesswork. We tell you exactly what each agency
            needs, check every document before it is filed, and keep you updated until your certificate is in your
            hands.
          </LineReveal>
        </Container>
      </section>

      <section aria-labelledby="gallery-heading">
        <h2 id="gallery-heading" className="sr-only">
          Our work
        </h2>
        <BentoGallery
          feature={galleryPhotos.feature}
          others={galleryPhotos.others}
          caption={{
            title: "Every file in order",
            text: "Forms, certificates and records, organised and checked by people who do this every day.",
          }}
        />
      </section>

      <HowItWorksSection />

      <ImageSequence heading="What happens to your file" stages={sequenceStages} />
      <WhyChooseSection />
      <TrustSection />
      <FaqSection />
      <CtaBand />
    </>
  );
}
