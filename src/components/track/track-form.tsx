"use client";

import { ArrowRight, CalendarClock, Search } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";

import { trackAction, type TrackFormState } from "@/app/(site)/track/actions";
import { FormMessage, SubmitButton } from "@/components/auth/form-parts";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { TrackedApplication } from "@/modules/registrations/tracking.service";
import { type ApplicationStatus, STATUS_META } from "@/registration-engine/status";

const initial: TrackFormState = { status: "idle" };

const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

/** What the applicant can expect, or needs to do, at each status. */
function nextStep(status: ApplicationStatus, hasAccount: boolean): string {
  switch (status) {
    case "SUBMITTED":
    case "RESUBMITTED":
      return "A consultant will pick it up shortly. You do not need to do anything.";
    case "UNDER_REVIEW":
      return "We are checking your details and documents. We will contact you if anything is missing.";
    case "ACTION_REQUIRED":
      return hasAccount
        ? "Sign in to see exactly what we need and send it online."
        : "We have emailed you what we need. Reply to that email, or create an account with this email address to respond online.";
    case "APPROVED":
      return "Your application has been approved and is being filed with the agency. We will let you know when it is complete.";
    case "COMPLETED":
      return hasAccount ? "Sign in to download your documents." : "We have sent your documents by email.";
    case "REJECTED":
      return "We have emailed you the reason. Contact us if you would like help applying again.";
    case "CANCELLED":
      return "This application is closed. Contact us if you think this is a mistake.";
    case "DRAFT":
      return "";
  }
}

export function TrackForm({ signedIn }: { signedIn: boolean }) {
  const [state, action] = useActionState(trackAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <div className="flex flex-col gap-6">
      <form action={action} noValidate className="flex flex-col gap-5" aria-label="Track an application">
        <FormMessage status={state.status === "error" ? "error" : "idle"} message={state.message} />
        <Field id="reference" label="Application reference" required error={errors.reference} example="SMG-COY-2612-7KQ4M9">
          {(control) => (
            <Input
              {...control}
              name="reference"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono uppercase"
              defaultValue={state.values?.reference}
            />
          )}
        </Field>
        <Field id="email" label="Email address" required error={errors.email} description="The email address on the application.">
          {(control) => <Input {...control} name="email" type="email" autoComplete="email" defaultValue={state.values?.email} />}
        </Field>
        <SubmitButton size="lg">
          <Search aria-hidden="true" />
          Track application
        </SubmitButton>
      </form>
      {state.status === "found" && state.application ? <TrackResult application={state.application} signedIn={signedIn} /> : null}
    </div>
  );
}

function TrackResult({ application, signedIn }: { application: TrackedApplication; signedIn: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Screen-reader and keyboard users land on the answer rather than staying on the button.
  useEffect(() => heading.current?.focus(), [application]);
  const step = nextStep(application.status, application.hasAccount);
  return (
    <section aria-labelledby="track-result" className="flex flex-col gap-5 rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200" data-testid="track-result">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="track-result" ref={heading} tabIndex={-1} className="text-lg font-bold text-slate-900 focus:outline-none">
            {application.serviceName}
          </h3>
          <p className="font-mono text-sm text-brand-800">{application.reference}</p>
        </div>
        <StatusBadge status={application.status} />
      </div>
      <div className="flex flex-col gap-1 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">{STATUS_META[application.status].description}</p>
        {step ? <p>{step}</p> : null}
        <p className="flex items-center gap-1.5 text-xs text-slate-600">
          <CalendarClock aria-hidden="true" className="size-3.5" />
          Last updated {formatDateTime(application.updatedAt)}
        </p>
      </div>
      {application.timeline.length > 0 ? (
        <ol className="relative flex flex-col gap-4 border-l-2 border-brand-100 pl-5" aria-label="Progress so far">
          {application.timeline.map((entry, index) => (
            <li key={`${entry.status}-${entry.at}-${index}`} className="relative">
              <span aria-hidden="true" className="absolute top-1 -left-[1.6rem] size-3 rounded-full bg-brand-600 ring-4 ring-slate-50" />
              <p className="text-sm font-semibold text-slate-900">{STATUS_META[entry.status].label}</p>
              <p className="text-xs text-slate-600">{formatDateTime(entry.at)}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {application.hasAccount ? (
        <Button asChild variant="outline" className="w-fit">
          <Link href={signedIn ? "/account" : "/login?next=/account"}>
            {signedIn ? "Open my dashboard" : "Sign in for the full details"}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      ) : (
        <p className="text-sm text-slate-700">
          Want to follow it online and receive documents in one place?{" "}
          <Link href="/register" className="font-medium text-brand-700 hover:underline">
            Create an account with this email address
          </Link>{" "}
          and confirm it; this application will appear in your dashboard.
        </p>
      )}
    </section>
  );
}
