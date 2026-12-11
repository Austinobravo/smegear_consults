"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";

import { startApplicationAction, type StartState } from "@/app/(site)/account/actions";
import { FormMessage, SubmitButton } from "@/components/auth/form-parts";
import { Checkbox } from "@/components/ui/input";

const initial: StartState = { status: "idle" };

export function StartApplicationForm({ serviceSlug, resume }: { serviceSlug: string; resume: boolean }) {
  const [state, action] = useActionState(startApplicationAction.bind(null, serviceSlug), initial);
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormMessage status={state.status} message={state.message} />
      {resume ? null : (
        <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-700">
          <Checkbox name="consent" value="yes" className="mt-0.5" required />
          <span>
            I have read the{" "}
            <Link href="/privacy" className="font-medium text-brand-700 underline underline-offset-2">
              privacy notice
            </Link>{" "}
            and agree that SME GEAR may process the details I provide to complete this registration with the regulator.
          </span>
        </label>
      )}
      <SubmitButton size="lg" variant="accent" className="w-full sm:w-fit">
        {resume ? "Continue your draft" : "Start application"}
        <ArrowRight aria-hidden="true" />
      </SubmitButton>
    </form>
  );
}
