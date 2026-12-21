import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams, reassignFollowUpBody } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { reassignFollowUp } from "@/modules/follow-ups/tasks.service";

/** Gives a manual follow-up to someone else (automatic ones follow the application's assignee). Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, reassignFollowUpBody);
  const result = await reassignFollowUp({ ...actor, meta, requestId }, params.id, body.adminId);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { message: "Reassigned." });
});
