import { readJson } from "@/lib/api/body";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { amendAnswers, staffAnswers } from "@/modules/registrations/applications.service";
import { amendBody, idParams } from "@/modules/registrations/contracts";

/** The submitted answers (or the open draft), with identity numbers masked (registrations.read). */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, params }) => {
  const answers = await staffAnswers(params.id, { reveal: false });
  if (!answers) throw notFound();
  return success(requestId, answers);
});

/**
 * Amends the submitted answers while the application is submitted, under review
 * or resubmitted (registrations.update and registrations.reveal_sensitive). Validated exactly like a submission;
 * a file can be replaced (POST .../documents first), never removed without a replacement. The audit lists which fields changed.
 */
export const PUT = defineRoute({ auth: ["admin"], permission: "registrations.update", params: idParams }, async ({ request, requestId, actor, params, meta }) => {
  // Amending means sending the answers in full, identity and bank numbers included.
  if (!actor.permissions.has("registrations.reveal_sensitive")) {
    throw new ApiError(403, "FORBIDDEN", "You need permission to see full identity and bank numbers to amend answers.");
  }
  const body = await readJson(request, amendBody);
  const result = await amendAnswers({ adminId: actor.adminId }, { applicationId: params.id, version: body.version, values: body.data, meta, requestId });
  if (!result.ok) throw registrationError(result);
  return success(requestId, { version: result.version, changed: result.changed }, { message: "Answers updated" });
});
