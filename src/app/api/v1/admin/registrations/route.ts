import { readJson, readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { createDraft, discardDraft, saveDraft, submitApplication } from "@/modules/registrations/applications.service";
import { assigneeFilter, staffCreateBody, staffListQuery } from "@/modules/registrations/contracts";
import { getApplication, listStaffApplications } from "@/modules/registrations/queries";
import { validateSubmission } from "@/modules/registrations/validation";

const dateFilters = (query: { createdFrom?: string; createdTo?: string }) => ({
  createdFrom: query.createdFrom ? new Date(`${query.createdFrom}T00:00:00Z`) : undefined,
  createdTo: query.createdTo ? new Date(`${query.createdTo}T00:00:00Z`) : undefined,
});

/** Every application, with filters and search by reference, applicant name or email, or business name (registrations.read). */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read" }, async ({ request, requestId, actor }) => {
  const query = readQuery(request, staffListQuery);
  const result = await listStaffApplications({ ...query, ...dateFilters(query), assignedAdminId: assigneeFilter(query.assignee, actor.adminId) });
  return success(requestId, result.items, { meta: result.meta });
});

/**
 * Starts an application on behalf of a customer account or a person without
 * one (registrations.create_on_behalf). It belongs to the staff member who
 * created it until submitted; validation is exactly the applicant's.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.create_on_behalf" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, staffCreateBody);
  const owner = { type: "ADMIN" as const, id: actor.adminId };
  if (body.submit) {
    const check = validateSubmission(body.serviceSlug, body.data ?? {});
    if (!check.ok) throw registrationError({ ok: false, reason: "invalid", issues: check.issues });
  }
  const draft = await createDraft(owner, {
    serviceSlug: body.serviceSlug,
    meta,
    customerId: body.customerId,
    guest: body.applicant,
    consentPolicyVersion: body.consent.policyVersion,
  });
  if (!draft.ok) throw registrationError(draft);
  if (body.submit) {
    const submitted = await submitApplication(owner, { applicationId: draft.applicationId, version: draft.version, values: body.data, meta });
    if (!submitted.ok) {
      await discardDraft(owner, draft.applicationId);
      throw registrationError(submitted);
    }
  } else if (body.data) {
    const saved = await saveDraft(owner, { applicationId: draft.applicationId, version: draft.version, values: body.data });
    if (!saved.ok) {
      await discardDraft(owner, draft.applicationId);
      throw registrationError(saved);
    }
  }
  const application = await getApplication({ kind: "staff" }, draft.applicationId);
  return success(requestId, application, { status: 201, message: body.submit ? "Registration submitted successfully" : "Draft created" });
});
