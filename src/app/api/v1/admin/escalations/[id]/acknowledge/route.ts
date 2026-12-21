import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { acknowledgeEscalation } from "@/modules/follow-ups/tasks.service";

/** Acknowledges an escalation (and its follow-up), putting off the next level. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "followups.manage", params: idParams }, async ({ requestId, actor, meta, params }) => {
  const result = await acknowledgeEscalation({ ...actor, meta, requestId }, params.id);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { message: "Acknowledged." });
});
