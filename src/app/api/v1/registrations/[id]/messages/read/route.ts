import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { markCustomerRead } from "@/modules/conversations/messaging.service";
import { idParams } from "@/modules/registrations/contracts";

/** Marks the conversation read up to now, for the signed-in customer. */
export const POST = defineRoute({ auth: ["customer"], params: idParams }, async ({ requestId, actor, params }) => {
  if (!(await markCustomerRead({ userId: actor.userId }, params.id))) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return success(requestId, { read: true as const });
});
