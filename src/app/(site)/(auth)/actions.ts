"use server";

import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { z } from "@/lib/zod";

import { customerSignIn, customerSignOut } from "@/lib/auth/customer";
import { safeRedirectPath } from "@/lib/auth/shared";
import { getCustomer, requireCustomer } from "@/lib/auth/session";
import { BREACHED_PASSWORD_MESSAGE } from "@/lib/security/breached-passwords";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/modules/authentication/auth.schema";
import {
  getCustomerProfile,
  registerCustomer,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  revokeAllCustomerSessions,
  verifyEmail,
} from "@/modules/authentication/customer-auth.service";

export type FormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Echoed back (never passwords) so a failed submission keeps what was typed. */
  values?: Record<string, string>;
};

const THROTTLED = "Too many attempts. Please wait a few minutes and try again.";

function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    result[key] ??= issue.message;
  }
  return result;
}

async function meta() {
  return requestMetaFromHeaders(await headers());
}

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

export async function registerAction(_: FormState, formData: FormData): Promise<FormState> {
  const values = { fullName: text(formData, "fullName"), email: text(formData, "email"), phone: text(formData, "phone") };
  const parsed = registerSchema.safeParse({
    ...values,
    password: text(formData, "password"),
    acceptTerms: formData.get("acceptTerms") === "on",
  });
  if (!parsed.success) {
    return { status: "error", message: "Please correct the highlighted fields.", fieldErrors: fieldErrors(parsed.error), values };
  }
  const result = await registerCustomer(parsed.data, await meta());
  if (!result.ok && result.reason === "breached_password") {
    return { status: "error", message: "Please choose a different password.", fieldErrors: { password: BREACHED_PASSWORD_MESSAGE }, values };
  }
  if (!result.ok) return { status: "error", message: THROTTLED, values };
  redirect(`/register/check-email`);
}

export async function loginAction(_: FormState, formData: FormData): Promise<FormState> {
  const values = { email: text(formData, "email") };
  const parsed = loginSchema.safeParse({ email: values.email, password: text(formData, "password") });
  if (!parsed.success) {
    return { status: "error", message: "Please correct the highlighted fields.", fieldErrors: fieldErrors(parsed.error), values };
  }
  const redirectTo = safeRedirectPath(text(formData, "next"), "/account");
  try {
    await customerSignIn("credentials", { ...parsed.data, redirectTo });
  } catch (error) {
    if (error instanceof AuthError) {
      const code = "code" in error ? (error as { code?: string }).code : undefined;
      return {
        status: "error",
        message: code === "throttled" ? THROTTLED : "The email address or password is not correct.",
        values,
      };
    }
    throw error; // includes Next.js's redirect on success
  }
  return { status: "idle" };
}

export async function forgotPasswordAction(_: FormState, formData: FormData): Promise<FormState> {
  const values = { email: text(formData, "email") };
  const parsed = forgotPasswordSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  const result = await requestPasswordReset(parsed.data.email, await meta());
  if (!result.ok) return { status: "error", message: THROTTLED, values };
  return {
    status: "success",
    message: "If an account exists for that address, we have emailed a link to reset the password. It expires in 30 minutes.",
  };
}

export async function resetPasswordAction(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = resetPasswordSchema.safeParse({
    token: text(formData, "token"),
    password: text(formData, "password"),
    confirmPassword: text(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    if (errors.token) return { status: "error", message: "This reset link is not valid. Please request a new one." };
    return { status: "error", fieldErrors: errors };
  }
  const result = await resetPassword(parsed.data.token, parsed.data.password, await meta());
  if (!result.ok && result.reason === "breached_password") {
    return { status: "error", fieldErrors: { password: BREACHED_PASSWORD_MESSAGE } };
  }
  if (!result.ok) {
    return { status: "error", message: "This reset link has expired or has already been used. Please request a new one." };
  }
  redirect("/login?reset=1");
}

/** Email links open a confirmation page; the token is only consumed when the person presses the button. */
export async function verifyEmailAction(_: FormState, formData: FormData): Promise<FormState> {
  const result = await verifyEmail(text(formData, "token"), await meta());
  if (!result.ok) {
    return { status: "error", message: "This confirmation link has expired or has already been used." };
  }
  redirect((await getCustomer()) ? "/account?verified=1" : "/login?verified=1");
}

/** From the "your password was in a breach" notice: emails the signed-in customer a reset link. */
export async function breachedPasswordLinkAction(): Promise<FormState> {
  const customer = await requireCustomer();
  const profile = await getCustomerProfile(customer.userId);
  if (!profile) return { status: "error", message: "Please sign in again." };
  const result = await requestPasswordReset(profile.email, await meta());
  if (!result.ok) return { status: "error", message: THROTTLED };
  return { status: "success", message: `We have emailed a link to ${profile.email}. It expires in 30 minutes.` };
}

export async function resendVerificationAction(): Promise<FormState> {
  const customer = await requireCustomer();
  const result = await resendVerificationEmail(customer.userId);
  if (result.ok) return { status: "success", message: "We have sent you a new confirmation link." };
  if (result.reason === "already_verified") return { status: "success", message: "Your email address is already confirmed." };
  if (result.reason === "delivery_failed") {
    return { status: "error", message: "We could not send the email just now. Please try again in a few minutes." };
  }
  return { status: "error", message: THROTTLED };
}

export async function signOutAction(): Promise<void> {
  await customerSignOut({ redirectTo: "/" });
}

export async function signOutEverywhereAction(): Promise<void> {
  const customer = await requireCustomer();
  await revokeAllCustomerSessions(customer.userId);
  await customerSignOut({ redirectTo: "/login?signedOut=all" });
}
