"use client";

import Link from "next/link";
import { useActionState } from "react";

import {
  breachedPasswordLinkAction,
  forgotPasswordAction,
  type FormState,
  loginAction,
  registerAction,
  resendVerificationAction,
  resetPasswordAction,
  verifyEmailAction,
} from "@/app/(site)/(auth)/actions";
import { Field } from "@/components/ui/field";
import { Checkbox, Input } from "@/components/ui/input";
import { PASSWORD_MIN } from "@/modules/authentication/auth.schema";

import { FormMessage, PasswordInput, SubmitButton } from "./form-parts";

const initial: FormState = { status: "idle" };

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(loginAction, initial);
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="email" label="Email address" required error={state.fieldErrors?.email}>
        {(control) => (
          <Input {...control} name="email" type="email" autoComplete="email" defaultValue={state.values?.email} />
        )}
      </Field>
      <Field id="password" label="Password" required error={state.fieldErrors?.password}>
        {(control) => <PasswordInput control={control} autoComplete="current-password" />}
      </Field>
      <div className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="font-medium text-brand-700 hover:underline">
          Forgot your password?
        </Link>
      </div>
      <SubmitButton size="lg">Sign in</SubmitButton>
    </form>
  );
}

export function RegisterForm() {
  const [state, action] = useActionState(registerAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <Field id="fullName" label="Full name" required error={errors.fullName}>
        {(control) => <Input {...control} name="fullName" autoComplete="name" defaultValue={state.values?.fullName} />}
      </Field>
      <Field id="email" label="Email address" required error={errors.email} description="We send your updates here.">
        {(control) => (
          <Input {...control} name="email" type="email" autoComplete="email" defaultValue={state.values?.email} />
        )}
      </Field>
      <Field id="phone" label="Phone number" error={errors.phone} example="+234 803 123 4567">
        {(control) => (
          <Input {...control} name="phone" type="tel" autoComplete="tel" defaultValue={state.values?.phone} />
        )}
      </Field>
      <Field
        id="password"
        label="Password"
        required
        error={errors.password}
        description={`At least ${PASSWORD_MIN} characters. A short phrase is easy to remember and hard to guess.`}
      >
        {(control) => <PasswordInput control={control} autoComplete="new-password" />}
      </Field>
      <div className="flex flex-col gap-1.5">
        <label className="flex items-start gap-3 text-sm text-slate-700">
          <Checkbox
            name="acceptTerms"
            aria-describedby={errors.acceptTerms ? "acceptTerms-error" : undefined}
            aria-invalid={errors.acceptTerms ? true : undefined}
            className="mt-0.5"
          />
          <span>
            I agree that SME GEAR may use my details to provide registration services, as explained in the{" "}
            <Link href="/privacy" className="font-medium text-brand-700 underline" target="_blank">
              privacy notice
              <span className="sr-only"> (opens in a new tab)</span>
            </Link>
            .
          </span>
        </label>
        {errors.acceptTerms ? (
          <p id="acceptTerms-error" className="text-sm font-medium text-red-700">
            {errors.acceptTerms}
          </p>
        ) : null}
      </div>
      <SubmitButton size="lg">Create account</SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, initial);
  if (state.status === "success") return <FormMessage status="success" message={state.message} />;
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <Field id="email" label="Email address" required error={state.fieldErrors?.email}>
        {(control) => (
          <Input {...control} name="email" type="email" autoComplete="email" defaultValue={state.values?.email} />
        )}
      </Field>
      <SubmitButton size="lg">Email me a reset link</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <input type="hidden" name="token" value={token} />
      <Field
        id="password"
        label="New password"
        required
        error={errors.password}
        description={`At least ${PASSWORD_MIN} characters.`}
      >
        {(control) => <PasswordInput control={control} autoComplete="new-password" />}
      </Field>
      <Field id="confirmPassword" label="Confirm new password" required error={errors.confirmPassword}>
        {(control) => <PasswordInput control={control} autoComplete="new-password" name="confirmPassword" />}
      </Field>
      <SubmitButton size="lg">Set new password</SubmitButton>
    </form>
  );
}

export function VerifyEmailForm({ token }: { token: string }) {
  const [state, action] = useActionState(verifyEmailAction, initial);
  return (
    <form action={action} className="flex flex-col gap-5">
      <FormMessage status={state.status} message={state.message} />
      <input type="hidden" name="token" value={token} />
      <SubmitButton size="lg">Confirm my email address</SubmitButton>
    </form>
  );
}

export function ResendVerificationForm() {
  const [state, action] = useActionState(resendVerificationAction, initial);
  return (
    <form action={action} className="flex flex-col gap-3">
      <FormMessage status={state.status} message={state.message} />
      <SubmitButton variant="outline" className="w-fit">
        Send a new confirmation link
      </SubmitButton>
    </form>
  );
}

/** For the "your password appeared in a breach" notice: emails a reset link to the signed-in customer. */
export function BreachedPasswordForm() {
  const [state, action] = useActionState(breachedPasswordLinkAction, initial);
  return (
    <form action={action} className="flex flex-col gap-3">
      <FormMessage status={state.status} message={state.message} />
      {state.status === "success" ? null : (
        <SubmitButton variant="accent" className="w-fit">
          Email me a link to change it
        </SubmitButton>
      )}
    </form>
  );
}
