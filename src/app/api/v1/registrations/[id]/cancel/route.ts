import { readJson } from "@/lib/api/body";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { cancelApplication } from "@/modules/registrations/applications.service";
import { cancelBody, idParams } from "@/modules/registrations/contracts";

/** Withdraws the caller's application while it is a draft, submitted, or waiting on them. */
export const POST = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_WRITE", permission: "registrations.create_on_behalf", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, cancelBody);
    const result = await cancelApplication(registrationActor(actor), { applicationId: params.id, version: body.version, reason: body.reason, meta });
    if (!result.ok) throw registrationError(result);
    return success(requestId, { version: result.version, status: "CANCELLED" }, { message: "Application cancelled" });
  },
);
