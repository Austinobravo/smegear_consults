import type { Metadata } from "next";

import { PageHero, Section } from "@/components/marketing/section";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = {
  title: "Privacy notice",
  description: `How ${siteConfig.name} collects, uses and protects personal data.`,
};

const sections: { title: string; body: string[] }[] = [
  {
    title: "Who we are",
    body: [
      `${siteConfig.name} is a business registration and regulatory consultancy at ${siteConfig.contact.address}. We are the data controller for the personal data described here.`,
    ],
  },
  {
    title: "What we collect",
    body: [
      "Account details: your name, email address, phone number and password (stored only as a one-way hash).",
      "Application details the relevant agency requires: for example names, dates of birth, addresses, NIN, BVN, bank details, signatures, passport photographs, product information and supporting documents.",
      "Technical records: sign-in times and a pseudonymised form of your IP address, used to protect your account.",
      "Messages you send through our contact form: your name, email address, optional phone number and your message. They are emailed to our team so we can reply, and are not stored on the website.",
    ],
  },
  {
    title: "Why we use it",
    body: [
      "To prepare, file and follow up your registrations with the Corporate Affairs Commission, NAFDAC, SCUML, NEPC, the Trademarks Registry and other agencies you instruct us to deal with.",
      "To keep your account secure, keep you informed about your application, and meet our legal obligations.",
      "We rely on your consent and on the contract to provide the services you request. We do not sell personal data or use it for advertising.",
    ],
  },
  {
    title: "Who we share it with",
    body: [
      "The government agencies handling your registration, and service providers that host our platform, store documents and send email on our behalf under contract. They may use the data only to provide those services.",
    ],
  },
  {
    title: "How we protect it",
    body: [
      "Identity numbers and bank details are encrypted before storage. Documents are stored privately and opened only through short-lived, permission-checked links. Staff access is limited by role, protected by a one-time code, and recorded.",
    ],
  },
  {
    title: "How long we keep it",
    body: [
      "We keep application records for as long as needed to provide the service and meet legal and regulatory record-keeping requirements. After that, identity numbers, bank details and documents are deleted, and the remaining record is anonymised.",
    ],
  },
  {
    title: "Your rights",
    body: [
      "Under the Nigeria Data Protection Act 2023 you may ask for a copy of your data, ask us to correct or delete it, object to or restrict its use, and withdraw consent at any time. Withdrawing consent does not affect processing already carried out.",
      `To make a request, email ${siteConfig.contact.email}. You may also complain to the Nigeria Data Protection Commission.`,
    ],
  },
];

export default function PrivacyPage() {
  return (
    <>
      <PageHero eyebrow="Privacy" title="Privacy notice" description="Last updated December 2026." />
      <Section aria-label="Privacy notice">
        <div className="mx-auto flex max-w-3xl flex-col gap-10">
          {sections.map((section) => (
            <section key={section.title} className="flex flex-col gap-3">
              <h2 className="text-xl font-bold">{section.title}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="leading-relaxed text-slate-700">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </Section>
    </>
  );
}
