import { ArrowLeft, CircleCheck, FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ApplyCta, FaqList } from "@/components/marketing/blocks";
import { Container, PageHero } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { ServiceIcon } from "@/components/shared/service-icon";
import { Card, CardContent } from "@/components/ui/card";
import { faqs } from "@/config/content";
import { servicePhotos } from "@/config/imagery";
import { getServiceBySlug, serviceCatalogue } from "@/registration-engine/catalogue";
import { DOCUMENT_KINDS, describeKinds } from "@/registration-engine/uploads";

export function generateStaticParams() {
  return serviceCatalogue.map((service) => ({ slug: service.slug }));
}

export async function generateMetadata({ params }: PageProps<"/services/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const service = getServiceBySlug(slug);
  if (!service) return {};
  return { title: service.name, description: service.summary };
}

export default async function ServiceDetailPage({ params }: PageProps<"/services/[slug]">) {
  const { slug } = await params;
  const service = getServiceBySlug(slug);
  if (!service) notFound();

  return (
    <>
      <PageHero
        eyebrow={service.agency}
        title={service.name}
        description={service.summary}
        photo={servicePhotos[service.slug]}
      >
        <Link
          href="/services"
          className="mt-2 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-brand-100 hover:text-white"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          All services
        </Link>
      </PageHero>

      <Container className="grid gap-10 py-14 lg:grid-cols-[1fr_22rem] lg:py-18">
        <div className="flex flex-col gap-12">
          <Reveal>
            <section aria-labelledby="overview-heading" className="flex flex-col gap-4">
              <h2 id="overview-heading" className="text-2xl font-bold">
                Overview
              </h2>
              {service.description.map((paragraph) => (
                <p key={paragraph} className="text-base leading-relaxed text-slate-700">
                  {paragraph}
                </p>
              ))}
            </section>
          </Reveal>

          <section aria-labelledby="requirements-heading" className="flex flex-col gap-5">
            <div>
              <h2 id="requirements-heading" className="text-2xl font-bold">
                What you will need
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Documents can be uploaded as {describeKinds(DOCUMENT_KINDS)}. The application form marks optional items
                and explains each field.
              </p>
            </div>
            <Reveal stagger className="grid gap-4 md:grid-cols-2">
              {service.requirements.map((group) => (
                <Card key={group.title}>
                  <CardContent className="flex flex-col gap-3">
                    <h3 className="flex items-center gap-2 text-base font-bold">
                      <FileText aria-hidden="true" className="size-4 text-brand-600" />
                      {group.title}
                    </h3>
                    <ul className="flex flex-col gap-2">
                      {group.items.map((item) => (
                        <li key={item} className="flex items-start gap-2 text-sm text-slate-700">
                          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ))}
            </Reveal>
          </section>

          <section aria-labelledby="service-faq-heading" className="flex flex-col gap-5">
            <h2 id="service-faq-heading" className="text-2xl font-bold">
              Common questions
            </h2>
            <FaqList items={faqs.slice(1, 6)} />
          </section>
        </div>

        <aside aria-label="Start this registration" className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardContent className="flex flex-col gap-5">
              <span className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                <ServiceIcon name={service.icon} className="size-6" />
              </span>
              <div>
                <h2 className="text-lg font-bold">Ideal for</h2>
                <ul className="mt-3 flex flex-col gap-2">
                  {service.idealFor.map((audience) => (
                    <li key={audience} className="flex items-center gap-2 text-sm text-slate-700">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-500" />
                      {audience}
                    </li>
                  ))}
                </ul>
              </div>
              <ApplyCta service={service} />
            </CardContent>
          </Card>
        </aside>
      </Container>
    </>
  );
}
