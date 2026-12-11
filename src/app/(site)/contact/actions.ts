"use server";

import { headers } from "next/headers";

import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { contactSchema } from "@/modules/contact/contact.schema";
import { sendContactMessage } from "@/modules/contact/contact.service";

export type ContactFormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
};

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

export async function contactAction(_: ContactFormState, formData: FormData): Promise<ContactFormState> {
  const values = {
    name: text(formData, "name"),
    email: text(formData, "email"),
    phone: text(formData, "phone"),
    service: text(formData, "service"),
    message: text(formData, "message"),
  };
  const parsed = contactSchema.safeParse({ ...values, website: text(formData, "website") });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { status: "error", message: "Please correct the highlighted fields.", fieldErrors, values };
  }

  const result = await sendContactMessage(parsed.data, requestMetaFromHeaders(await headers()));
  if (result.ok) {
    return { status: "success", message: "Thank you. Your message has been sent, and we will reply to the email address you gave." };
  }
  if (result.reason === "rate_limited") {
    return { status: "error", message: "You have sent several messages already. Please wait an hour, or call or email us.", values };
  }
  return {
    status: "error",
    message: "Your message could not be sent just now. Please try again, or call or email us directly.",
    values,
  };
}
