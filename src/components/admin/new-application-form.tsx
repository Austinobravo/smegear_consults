"use client";

import { ArrowRight } from "lucide-react";
import { useActionState, useState } from "react";

import type { FormState } from "@/app/(site)/(auth)/actions";
import { startStaffApplicationAction } from "@/app/admin/(portal)/applications/actions";
import { FormMessage, SubmitButton } from "@/components/auth/form-parts";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select } from "@/components/ui/input";

const initial: FormState = { status: "idle" };

export function NewApplicationForm({ services }: { services: { slug: string; name: string }[] }) {
  const [state, action] = useActionState(startStaffApplicationAction, initial);
  const [type, setType] = useState(state.values?.applicantType === "guest" ? "guest" : "customer");
  const errors = state.fieldErrors ?? {};
  const value = (key: string) => state.values?.[key] ?? "";

  return (
    <form action={action} className="flex flex-col gap-6" noValidate>
      <FormMessage status={state.status} message={state.message} />
      <Field id="serviceSlug" label="Service" required error={errors.serviceSlug}>
        {(control) => (
          <Select {...control} name="serviceSlug" defaultValue={value("serviceSlug")}>
            <option value="">Choose a service</option>
            {services.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-slate-900">Who is it for?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ["customer", "A customer with an account", "They will see it in their account once you submit."],
            ["guest", "Someone without an account", "We email them updates; they need no account."],
          ].map(([key, title, description]) => (
            <label key={key} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
              <Radio name="applicantType" value={key} checked={type === key} onChange={() => setType(key!)} className="mt-0.5" />
              <span>
                <span className="font-semibold text-slate-900">{title}</span>
                <span className="block text-slate-600">{description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {type === "customer" ? (
        <Field id="customerEmail" label="Customer's account email" required error={errors.customerEmail}>
          {(control) => <Input {...control} name="customerEmail" type="email" autoComplete="off" defaultValue={value("customerEmail")} />}
        </Field>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="fullName" label="Applicant's full name" required error={errors.fullName} className="sm:col-span-2">
            {(control) => <Input {...control} name="fullName" autoComplete="off" defaultValue={value("fullName")} />}
          </Field>
          <Field id="guestEmail" label="Applicant's email" required error={errors.guestEmail}>
            {(control) => <Input {...control} name="guestEmail" type="email" autoComplete="off" defaultValue={value("guestEmail")} />}
          </Field>
          <Field id="phone" label="Applicant's phone" error={errors.phone}>
            {(control) => <Input {...control} name="phone" type="tel" autoComplete="off" defaultValue={value("phone")} />}
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-700">
          <Checkbox name="consent" value="yes" className="mt-0.5" aria-describedby={errors.consent ? "consent-error" : undefined} aria-invalid={Boolean(errors.consent)} />
          <span>The applicant has asked us to apply for them and agreed to the privacy notice.</span>
        </label>
        {errors.consent ? (
          <p id="consent-error" className="text-sm font-medium text-red-700">
            {errors.consent}
          </p>
        ) : null}
      </div>

      <SubmitButton size="lg" className="sm:w-fit">
        Start and fill in the form
        <ArrowRight aria-hidden="true" />
      </SubmitButton>
    </form>
  );
}
