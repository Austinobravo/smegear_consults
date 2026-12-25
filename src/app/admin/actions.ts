"use server";

import { AuthError } from "next-auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import type { FormState } from "@/app/(site)/(auth)/actions";
import { adminSignIn, adminSignOut } from "@/lib/auth/admin";
import { isSecureDeployment } from "@/lib/auth/shared";
import { BREACHED_PASSWORD_MESSAGE } from "@/lib/security/breached-passwords";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { completePasswordSetup } from "@/modules/administration/staff-management.service";
import { ADMIN_OTP, resendAdminCode, startAdminChallenge } from "@/modules/authentication/admin-auth.service";
import { adminCredentialsSchema, otpSchema, resetPasswordSchema } from "@/modules/authentication/auth.schema";

/** Holds the login challenge between the password and code steps. HttpOnly, strict, short-lived. */
const CHALLENGE_COOKIE = "smegear.admin-challenge";

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

async function meta() {
  return requestMetaFromHeaders(await headers());
}

export async function adminPasswordAction(_: FormState, formData: FormData): Promise<FormState> {
  const values = { email: text(formData, "email") };
  const parsed = adminCredentialsSchema.safeParse({ email: values.email, password: text(formData, "password") });
  if (!parsed.success) return { status: "error", message: "Enter your email address and password.", values };

  const result = await startAdminChallenge(parsed.data.email, parsed.data.password, await meta());
  if (!result.ok) {
    return {
      status: "error",
      message:
        result.reason === "throttled"
          ? "Too many attempts. Please wait a few minutes and try again."
          : result.reason === "delivery_failed"
            ? "We could not send your sign-in code just now. Please try again in a few minutes."
            : result.reason === "password_breached"
              ? result.linkSent
                ? "Your password has appeared in a data breach on another website, so it can no longer be used here. We have emailed you a link to choose a new one."
                : "Your password has appeared in a data breach on another website, so it can no longer be used here. We could not email you a link just now: ask a staff manager to send you a password link."
              : "The email address or password is not correct.",
      values,
    };
  }
  (await cookies()).set(CHALLENGE_COOKIE, result.challengeId, {
    httpOnly: true,
    secure: isSecureDeployment(),
    sameSite: "strict",
    path: "/admin",
    maxAge: ADMIN_OTP.ttlMinutes * 60,
  });
  redirect("/admin/login/verify");
}

export async function adminCodeAction(_: FormState, formData: FormData): Promise<FormState> {
  const jar = await cookies();
  const challengeId = jar.get(CHALLENGE_COOKIE)?.value;
  if (!challengeId) redirect("/admin/login?expired=1");

  const parsed = otpSchema.safeParse({ challengeId, code: text(formData, "code") });
  if (!parsed.success) return { status: "error", fieldErrors: { code: "Enter the 6-digit code from your email." } };

  try {
    await adminSignIn("admin-otp", { ...parsed.data, redirect: false });
  } catch (error) {
    if (error instanceof AuthError) {
      const code = (error as { code?: string }).code ?? "";
      if (code.startsWith("invalid:")) {
        const left = Number(code.split(":")[1]);
        return {
          status: "error",
          fieldErrors: {
            code: `That code is not correct. ${left} ${left === 1 ? "attempt" : "attempts"} left.`,
          },
        };
      }
      if (code === "throttled") return { status: "error", message: "Too many attempts. Please wait a few minutes." };
      jar.delete({ name: CHALLENGE_COOKIE, path: "/admin" });
      redirect("/admin/login?expired=1");
    }
    throw error;
  }
  jar.delete({ name: CHALLENGE_COOKIE, path: "/admin" });
  redirect("/admin");
}

export async function adminResendAction(): Promise<FormState> {
  const challengeId = (await cookies()).get(CHALLENGE_COOKIE)?.value;
  if (!challengeId) redirect("/admin/login?expired=1");
  const result = await resendAdminCode(challengeId, await meta());
  if (result.ok) return { status: "success", message: "We have sent a new code. Earlier codes no longer work." };
  if (result.reason === "cooldown") {
    return { status: "error", message: `Please wait ${result.retryAfterSeconds} seconds before asking for another code.` };
  }
  if (result.reason === "limit") return { status: "error", message: "No more codes can be sent. Please sign in again." };
  if (result.reason === "delivery_failed") {
    return { status: "error", message: "We could not send a new code just now. Please wait a minute and try again." };
  }
  redirect("/admin/login?expired=1");
}

export async function adminSignOutAction(): Promise<void> {
  await adminSignOut({ redirectTo: "/admin/login?signedOut=1" });
}

/** Uses an emailed set-password link (invitation or reset). The link works once and expires. */
export async function adminSetPasswordAction(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = resetPasswordSchema.safeParse({
    token: text(formData, "token"),
    password: text(formData, "password"),
    confirmPassword: text(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    if (fieldErrors.token) return { status: "error", message: "This link is not complete. Open the link from your email again." };
    return { status: "error", message: "Check the highlighted fields.", fieldErrors };
  }
  const result = await completePasswordSetup(parsed.data.token, parsed.data.password, await meta());
  if (!result.ok && result.reason === "breached_password") {
    return { status: "error", message: "Please choose a different password.", fieldErrors: { password: BREACHED_PASSWORD_MESSAGE } };
  }
  if (!result.ok) {
    return { status: "error", message: "This link has expired or was already used. Ask a staff manager to send you a new one." };
  }
  redirect("/admin/login?passwordSet=1");
}
