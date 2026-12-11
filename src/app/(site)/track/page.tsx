import { ArrowRight, Hash } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageHero, Section } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { imagery } from "@/config/imagery";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = {
  title: "Track your application",
  description: "Follow the progress of your SME GEAR registration.",
};

export default function TrackPage() {
  return (
    <>
      <PageHero
        eyebrow="Track application"
        title="Follow your registration at every stage"
        description="Every application receives a unique reference number when it is submitted."
        photo={imagery.track}
      />
      <Section aria-label="Tracking">
        <Reveal stagger className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.3fr_1fr]">
          <Card>
            <CardContent className="flex flex-col gap-5">
              <h2 className="text-xl font-bold">How tracking works</h2>
              <p className="text-sm leading-relaxed text-slate-700">
                After you submit, you receive a reference by email. Sign in to your SME GEAR account to see the full
                timeline, respond to correction requests and download your documents securely.
              </p>
              <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
                <Hash aria-hidden="true" className="size-5 text-brand-600" />
                <div>
                  <p className="text-xs text-slate-500">Reference format</p>
                  <p className="font-mono text-sm font-semibold text-brand-800">SMG-COY-2612-7KQ4M9</p>
                </div>
              </div>
              {siteConfig.features.applicationTracking ? (
                <Button asChild className="w-fit">
                  <Link href="/dashboard">
                    Go to my applications
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              ) : (
                <Alert variant="info" title="Online tracking is launching soon">
                  Customer accounts and online tracking open together with online applications. Until then, contact your
                  consultant for an update on your application.
                </Alert>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-4">
              <h2 className="text-xl font-bold">Typical journey</h2>
              <ol className="flex flex-col gap-3">
                {(["SUBMITTED", "UNDER_REVIEW", "APPROVED", "COMPLETED"] as const).map((status, index) => (
                  <li key={status} className="flex items-center gap-3">
                    <span className="flex size-7 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">
                      {index + 1}
                    </span>
                    <StatusBadge status={status} />
                  </li>
                ))}
              </ol>
              <p className="text-sm text-slate-600">
                If we need anything from you, your application shows <StatusBadge status="ACTION_REQUIRED" /> with
                instructions.
              </p>
            </CardContent>
          </Card>
        </Reveal>
      </Section>
    </>
  );
}
