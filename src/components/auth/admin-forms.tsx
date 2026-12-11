"use client";

import { useActionState } from "react";

import type { FormState } from "@/app/(site)/(auth)/actions";
import { adminCodeAction, adminPasswordAction, adminResendAction, adminSetPasswordAction } from "@/app/admin/actions";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PASSWORD_MIN } from "@/modules/authentication/auth.schema";

import { FormMessage, PasswordInput, SubmitButton } from "./form-parts";

const initial: FormState = { status: "idle" };

export function AdminPasswordForm() {
  const [state, action] = useActionState(adminPasswordAction, initial);
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <Field id="email" label="Work email" required>
        {(control) => (
          <Input {...control} name="email" type="email" autoComplete="username" defaultValue={state.values?.email} />
        )}
      </Field>
      <Field id="password" label="Password" required>
        {(control) => <PasswordInput control={control} autoComplete="current-password" />}
      </Field>
      <SubmitButton size="lg">Continue</SubmitButton>
    </form>
  );
}

export function AdminCodeForm() {
  const [state, action] = useActionState(adminCodeAction, initial);
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <Field id="code" label="6-digit code" required error={state.fieldErrors?.code}>
        {(control) => (
          <Input
            {...control}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            className="text-center font-mono text-2xl tracking-[0.5em]"
          />
        )}
      </Field>
      <SubmitButton size="lg">Verify and sign in</SubmitButton>
    </form>
  );
}

export function AdminResendForm() {
  const [state, action] = useActionState(adminResendAction, initial);
  return (
    <form action={action} className="flex flex-col items-center gap-3">
      <FormMessage status={state.status} message={state.message} />
      <SubmitButton variant="link" className="w-auto">
        Send a new code
      </SubmitButton>
    </form>
  );
}

/** Choosing a password from an emailed staff link (invitation or reset). */
export function AdminSetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(adminSetPasswordAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <input type="hidden" name="token" value={token} />
      <Field id="password" label="New password" required error={errors.password} description={`At least ${PASSWORD_MIN} characters.`}>
        {(control) => <PasswordInput control={control} autoComplete="new-password" />}
      </Field>
      <Field id="confirmPassword" label="Confirm new password" required error={errors.confirmPassword}>
        {(control) => <PasswordInput control={control} autoComplete="new-password" name="confirmPassword" />}
      </Field>
      <SubmitButton size="lg">Set password</SubmitButton>
    </form>
  );
}
