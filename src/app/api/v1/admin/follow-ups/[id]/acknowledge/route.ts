import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { acknowledgeFollowUp } from "@/modules/follow-ups/tasks.service";

/** "I'm on it": acknowledges escalations and puts off the next one. Owner or followups.manage. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, actor, meta, params }) => {
  const result = await acknowledgeFollowUp({ ...actor, meta, requestId }, params.id);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { message: "Acknowledged." });
});
