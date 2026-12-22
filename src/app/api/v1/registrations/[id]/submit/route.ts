import { readJson } from "@/lib/api/body";
import { idempotencyKey, withIdempotency } from "@/lib/api/idempotency";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { registrationError } from "@/modules/registrations/api-errors";
import { submitApplication } from "@/modules/registrations/applications.service";
import { idParams, submitBody } from "@/modules/registrations/contracts";
import { getApplication } from "@/modules/registrations/queries";

/**
 * Submits the caller's draft, or resubmits it after staff asked for corrections
 * (ACTION_REQUIRED → RESUBMITTED). Version-guarded; an optional Idempotency-Key makes retries safe.
 */
export const POST = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_WRITE", permission: "registrations.create_on_behalf", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, submitBody);
    const key = idempotencyKey(request, { required: false });
    return withIdempotency(requestId, actor, key, { ...body, applicationId: params.id }, async () => {
      const owner = registrationActor(actor);
      const result = await submitApplication(owner, { applicationId: params.id, version: body.version, values: body.data, meta });
      if (!result.ok) throw registrationError(result);
      return {
        status: 200,
        message: result.resubmitted ? "Corrections submitted successfully" : "Registration submitted successfully",
        // Staff who entered a colleague's corrections no longer own it once resubmitted: they read it as staff.
        data: await getApplication(actor.kind === "admin" ? { kind: "staff" } : { kind: "owner", actor: owner }, params.id),
        applicationId: params.id,
      };
    });
  },
);
