import { Hash, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHero, Section } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { TrackForm } from "@/components/track/track-form";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { imagery } from "@/config/imagery";
import { getCustomer } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Track your application",
  description: "Follow the progress of your SME GEAR registration with your reference number and email address.",
};

/** The form is the same for everyone; only its "open my dashboard" link depends on the session. */
async function SessionAwareTrackForm() {
  const customer = await getCustomer();
  return <TrackForm signedIn={Boolean(customer)} />;
}

export default function TrackPage() {
  return (
    <>
      <PageHero
        eyebrow="Track application"
        title="Follow your registration at every stage"
        description="Enter the reference from your confirmation email and the email address on the application."
        photo={imagery.track}
      />
      <Section aria-label="Tracking">
        <Reveal stagger className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.3fr_1fr]">
          <Card>
            <CardContent className="flex flex-col gap-5">
              <h2 className="text-xl font-bold">Track an application</h2>
              <Suspense fallback={<TrackForm signedIn={false} />}>
                <SessionAwareTrackForm />
              </Suspense>
              <p className="flex items-start gap-2 text-xs text-slate-600">
                <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-600" />
                For your privacy this page shows only the status. Sign in to see names, documents and messages.
              </p>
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
              <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
                <Hash aria-hidden="true" className="size-5 text-brand-600" />
                <div>
                  <p className="text-xs text-slate-600">Your reference looks like</p>
                  <p className="font-mono text-sm font-semibold text-brand-800">SMG-COY-2612-7KQ4M9</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Reveal>
      </Section>
    </>
  );
}
