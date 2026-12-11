"use client";

import { Check, LoaderCircle, Send } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { contactAction, type ContactFormState } from "@/app/(site)/contact/actions";
import { FormMessage } from "@/components/auth/form-parts";
import { TextSwap } from "@/components/motion/text-swap";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { serviceCatalogue } from "@/registration-engine/catalogue";

const initialState: ContactFormState = { status: "idle" };

/** The submit button's label animates between states (see TextSwap). */
function SendButton({ state }: { state: ContactFormState }) {
  const { pending } = useFormStatus();
  // "Message sent" shows for a few seconds after each successful submission.
  const [settled, setSettled] = useState<ContactFormState | null>(null);
  const justSent = state.status === "success" && settled !== state;

  useEffect(() => {
    if (state.status !== "success") return;
    const timer = window.setTimeout(() => setSettled(state), 5000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const label = pending ? "Sending…" : justSent ? "Message sent" : state.status === "error" ? "Send again" : "Send message";
  const Icon = pending ? LoaderCircle : justSent ? Check : Send;
  return (
    <Button type="submit" size="lg" disabled={pending} className="w-full sm:w-fit">
      <Icon aria-hidden="true" className={pending ? "animate-spin" : undefined} />
      <TextSwap text={label} />
    </Button>
  );
}

export function ContactForm() {
  const [state, action] = useActionState(contactAction, initialState);
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? {};

  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="contact-name" label="Your name" required error={errors.name}>
          {(control) => <Input {...control} name="name" autoComplete="name" maxLength={120} defaultValue={values.name} />}
        </Field>
        <Field id="contact-email" label="Email address" required error={errors.email}>
          {(control) => (
            <Input {...control} name="email" type="email" autoComplete="email" defaultValue={values.email} />
          )}
        </Field>
        <Field id="contact-phone" label="Phone number" error={errors.phone} example="+234 803 123 4567">
          {(control) => (
            <Input {...control} name="phone" type="tel" autoComplete="tel" maxLength={30} defaultValue={values.phone} />
          )}
        </Field>
        <Field id="contact-service" label="Service" error={errors.service}>
          {(control) => (
            <Select {...control} name="service" defaultValue={values.service ?? ""}>
              <option value="">Not sure yet</option>
              {serviceCatalogue.map((service) => (
                <option key={service.slug} value={service.slug}>
                  {service.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field
        id="contact-message"
        label="How can we help?"
        required
        error={errors.message}
        description="Please do not include NIN, BVN or bank details."
      >
        {(control) => <Textarea {...control} name="message" rows={6} maxLength={3000} defaultValue={values.message} />}
      </Field>
      {/* Honeypot for bots: hidden from people and assistive technology. */}
      <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
        <label htmlFor="contact-website">Leave this field empty</label>
        <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <SendButton state={state} />
    </form>
  );
}
