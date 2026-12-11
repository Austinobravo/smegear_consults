import { readJson, readQuery } from "@/lib/api/body";
import { validationFailed } from "@/lib/api/errors";
import { idempotencyKey, withIdempotency } from "@/lib/api/idempotency";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import {
  createDraft,
  discardDraft,
  saveDraft,
  submitApplication,
} from "@/modules/registrations/applications.service";
import { createRegistrationBody, listQuery } from "@/modules/registrations/contracts";
import { getApplication, listApplications } from "@/modules/registrations/queries";
import { validateSubmission } from "@/modules/registrations/validation";

/** The caller's own applications: a customer's, or those an API client created. */
export const GET = defineRoute(
  { auth: ["customer", "apiClient"], scope: "REGISTRATIONS_READ" },
  async ({ request, requestId, actor }) => {
    const query = readQuery(request, listQuery);
    const result = await listApplications(
      { kind: "owner", actor: registrationActor(actor) },
      {
        ...query,
        createdFrom: query.createdFrom ? new Date(`${query.createdFrom}T00:00:00Z`) : undefined,
        createdTo: query.createdTo ? new Date(`${query.createdTo}T00:00:00Z`) : undefined,
      },
    );
    return success(requestId, result.items, { meta: result.meta });
  },
);

/**
 * Starts an application, optionally with answers, and optionally submits it in
 * the same call. API clients must send an Idempotency-Key and the applicant's
 * details; a retry with the same key returns the first result.
 */
export const POST = defineRoute(
  { auth: ["customer", "apiClient"], scope: "REGISTRATIONS_WRITE" },
  async ({ request, requestId, actor, meta }) => {
    const body = await readJson(request, createRegistrationBody);
    const isClient = actor.kind === "apiClient";
    if (isClient && !body.applicant) {
      throw validationFailed([{ path: "applicant", message: "API clients must give the applicant's name and email." }]);
    }
    if (!isClient && (body.applicant || body.externalReference)) {
      throw validationFailed([
        { path: body.applicant ? "applicant" : "externalReference", message: "Only API clients send this field." },
      ]);
    }
    const key = idempotencyKey(request, { required: isClient });

    return withIdempotency(requestId, actor, key, body, async () => {
      const owner = registrationActor(actor);
      // A one-step submission is validated before anything is created.
      if (body.submit) {
        const check = validateSubmission(body.serviceSlug, body.data ?? {});
        if (!check.ok) throw registrationError({ ok: false, reason: "invalid", issues: check.issues });
      }
      const draft = await createDraft(owner, {
        serviceSlug: body.serviceSlug,
        meta,
        externalReference: body.externalReference,
        guest: body.applicant,
        consentPolicyVersion: body.consent.policyVersion,
      });
      if (!draft.ok) throw registrationError(draft);

      if (body.submit) {
        const submitted = await submitApplication(owner, {
          applicationId: draft.applicationId,
          version: draft.version,
          values: body.data,
          meta,
        });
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

      const application = await getApplication({ kind: "owner", actor: owner }, draft.applicationId);
      return {
        status: 201,
        message: body.submit ? "Registration submitted successfully" : "Draft created",
        data: application,
        applicationId: draft.applicationId,
      };
    });
  },
);
