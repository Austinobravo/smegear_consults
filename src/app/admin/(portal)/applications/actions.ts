"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "@/lib/zod";

import type { FormState } from "@/app/(site)/(auth)/actions";
import { requirePermission } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { createDraft } from "@/modules/registrations/applications.service";
import { SERVICE_SLUGS } from "@/registration-engine/catalogue";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address."));

const schema = z.discriminatedUnion("applicantType", [
  z.object({ applicantType: z.literal("customer"), customerEmail: email }),
  z.object({
    applicantType: z.literal("guest"),
    fullName: z.string().trim().min(2, "Enter the applicant's full name.").max(160),
    guestEmail: email,
    phone: z.string().trim().max(30).optional(),
  }),
]);

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/** Starts a draft on someone's behalf (registrations.create_on_behalf), then opens the form. */
export async function startStaffApplicationAction(_: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePermission("registrations.create_on_behalf");
  const values = {
    serviceSlug: text(formData, "serviceSlug"),
    applicantType: text(formData, "applicantType"),
    customerEmail: text(formData, "customerEmail"),
    fullName: text(formData, "fullName"),
    guestEmail: text(formData, "guestEmail"),
    phone: text(formData, "phone"),
  };
  const fieldErrors: Record<string, string> = {};
  if (!(SERVICE_SLUGS as readonly string[]).includes(values.serviceSlug)) fieldErrors.serviceSlug = "Choose a service.";
  if (formData.get("consent") !== "yes") fieldErrors.consent = "Confirm the applicant agreed before you apply for them.";
  const parsed = schema.safeParse({ ...values, phone: values.phone || undefined });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "applicantType")] ??= issue.message;
  }
  if (Object.keys(fieldErrors).length > 0 || !parsed.success) {
    return { status: "error", message: "Check the highlighted fields.", fieldErrors, values };
  }

  let customerId: string | undefined;
  if (parsed.data.applicantType === "customer") {
    const customer = await getDb().user.findFirst({ where: { email: parsed.data.customerEmail, deletedAt: null }, select: { id: true } });
    if (!customer) {
      return {
        status: "error",
        message: "Check the highlighted fields.",
        fieldErrors: { customerEmail: "No customer account uses this email. Apply for someone without an account instead." },
        values,
      };
    }
    customerId = customer.id;
  }

  const draft = await createDraft(
    { type: "ADMIN", id: admin.adminId },
    {
      serviceSlug: values.serviceSlug,
      meta: requestMetaFromHeaders(await headers()),
      consentPolicyVersion: PRIVACY_POLICY_VERSION,
      ...(customerId
        ? { customerId }
        : parsed.data.applicantType === "guest"
          ? { guest: { fullName: parsed.data.fullName, email: parsed.data.guestEmail, ...(parsed.data.phone ? { phone: parsed.data.phone } : {}) } }
          : {}),
    },
  );
  if (!draft.ok) {
    return {
      status: "error",
      message: draft.reason === "service_unavailable" ? "This service is not accepting applications at the moment." : "The application could not be started. Please try again.",
      values,
    };
  }
  redirect(`/admin/applications/${draft.applicationId}/edit`);
}
