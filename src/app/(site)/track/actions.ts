"use server";

import { headers } from "next/headers";

import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { type TrackedApplication, trackApplication } from "@/modules/registrations/tracking.service";

export type TrackFormState = {
  status: "idle" | "error" | "found";
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: { reference: string; email: string };
  application?: TrackedApplication;
};

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value.slice(0, 200) : "";
};

export async function trackAction(_: TrackFormState, formData: FormData): Promise<TrackFormState> {
  const values = { reference: text(formData, "reference").trim(), email: text(formData, "email").trim() };
  const fieldErrors: Record<string, string> = {};
  if (!values.reference) fieldErrors.reference = "Enter the reference from your confirmation email.";
  if (!values.email) fieldErrors.email = "Enter the email address used on the application.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) fieldErrors.email = "Enter an email address like name@example.com.";
  if (Object.keys(fieldErrors).length > 0) return { status: "error", message: "Check the highlighted fields.", fieldErrors, values };

  const result = await trackApplication(values.reference, values.email, requestMetaFromHeaders(await headers()));
  if (result.ok) return { status: "found", application: result.application, values };
  if (result.reason === "rate_limited") {
    return { status: "error", message: "Too many attempts. Please wait 15 minutes and try again.", values };
  }
  return {
    status: "error",
    message:
      "We could not find an application with that reference and email. Check both against your confirmation email; the reference looks like SMG-COY-2612-7KQ4M9.",
    values,
  };
}
