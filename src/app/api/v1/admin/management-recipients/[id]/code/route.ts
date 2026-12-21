import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/management/contracts";
import { managementError } from "@/modules/management/http";
import { renewCode } from "@/modules/management/recipients.service";

/** A new confirmation code for the recipient's WhatsApp number (valid 7 days). Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "management.alerts", params: idParams }, async ({ requestId, actor, meta, params }) => {
  const result = await renewCode({ adminId: actor.adminId }, params.id, { meta, requestId });
  if (!result.ok) throw managementError(result);
  return success(requestId, result.code, { message: "New code created." });
});
