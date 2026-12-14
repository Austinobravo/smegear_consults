import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { idParams, registrationNumberBody } from "@/modules/registrations/contracts";
import { issueError } from "@/modules/registrations/issued-errors";
import { recordRegistrationNumber } from "@/modules/registrations/issued.service";

/** Records or corrects the registration number of an approved or completed application (registrations.issue_documents). */
export const PUT = defineRoute(
  { auth: ["admin"], permission: "registrations.issue_documents", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, registrationNumberBody);
    const result = await recordRegistrationNumber({ adminId: actor.adminId }, { applicationId: params.id, registrationNumber: body.registrationNumber, meta, requestId });
    if (!result.ok) throw result.reason === "invalid" ? registrationError(result) : issueError(result);
    return success(requestId, { registrationNumber: result.registrationNumber }, { message: "Registration number saved." });
  },
);
