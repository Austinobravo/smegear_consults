import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ContactForm } from "@/components/contact/contact-form";
import { PageHero, Section } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { ContactList } from "@/components/shared/contact-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { imagery } from "@/config/imagery";

export const metadata: Metadata = {
  title: "Contact us",
  description: "Speak with an SME GEAR consultant about your business registration.",
};

const prepare = [
  "The registration you need, or a short description of your business",
  "Your preferred business or organisation names, if you have them",
  "Any registration documents you already hold, such as a CAC certificate",
];

export default function ContactPage() {
  return (
    <>
      <PageHero
        eyebrow="Contact"
        title="Talk to a consultant"
        description="Not sure which registration you need? Tell us about your business and we will point you in the right direction."
        photo={imagery.contact}
      />
      <Section aria-label="Send us a message and contact details">
        <Reveal stagger className="grid items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
          <Card>
            <CardContent className="flex flex-col gap-5">
              <div>
                <h2 className="text-xl font-bold">Send us a message</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Tell us what you are registering and we will reply by email with the requirements and next steps.
                </p>
              </div>
              <ContactForm />
            </CardContent>
          </Card>
          <div className="flex flex-col gap-6">
            <Card>
              <CardContent className="flex flex-col gap-5">
                <h2 className="text-xl font-bold">Reach us</h2>
                <ContactList />
                <p className="text-sm text-slate-600">
                  For your security, please do not send NIN, BVN or bank details by email or chat. Share them only
                  through your secure online application.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="flex flex-col gap-5">
                <h2 className="text-xl font-bold">Helpful to have ready</h2>
                <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-slate-700 marker:text-accent-600">
                  {prepare.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <Button asChild variant="outline" className="w-fit">
                  <Link href="/services">
                    Browse services and requirements
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </Reveal>
      </Section>
    </>
  );
}
