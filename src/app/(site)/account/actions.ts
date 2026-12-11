"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { requireCustomer } from "@/lib/auth/session";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { createDraft } from "@/modules/registrations/applications.service";
import { openDraftFor } from "@/modules/registrations/portal";

export type StartState = { status: "idle" | "error"; message?: string };

/** Starts (or resumes) the customer's application for a service after they accept the privacy notice. */
export async function startApplicationAction(serviceSlug: string, _: StartState, formData: FormData): Promise<StartState> {
  const customer = await requireCustomer(`/account/apply/${serviceSlug}`);
  const existing = await openDraftFor(customer.userId, serviceSlug);
  if (existing) redirect(`/account/applications/${existing.id}/edit`);
  if (formData.get("consent") !== "yes") {
    return { status: "error", message: "Please confirm that you have read the privacy notice." };
  }
  const result = await createDraft(
    { type: "USER", id: customer.userId },
    { serviceSlug, consentPolicyVersion: PRIVACY_POLICY_VERSION, meta: requestMetaFromHeaders(await headers()) },
  );
  if (!result.ok) {
    return {
      status: "error",
      message:
        result.reason === "service_unavailable"
          ? "This service is not taking new applications at the moment. Please contact us."
          : "We could not start your application. Please try again.",
    };
  }
  redirect(`/account/applications/${result.applicationId}/edit`);
}
