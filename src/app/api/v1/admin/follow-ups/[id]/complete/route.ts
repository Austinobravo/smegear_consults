import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { completeFollowUpBody, idParams } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { completeFollowUp } from "@/modules/follow-ups/tasks.service";

/** Marks a follow-up done, with an optional note. Owner or followups.manage. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, completeFollowUpBody);
  const result = await completeFollowUp({ ...actor, meta, requestId }, params.id, body.note);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { message: "Marked done." });
});
