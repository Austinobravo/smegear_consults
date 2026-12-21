import { notFound } from "@/lib/api/errors";
import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams, updateFollowUpBody } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { getFollowUp, updateFollowUp } from "@/modules/follow-ups/tasks.service";

/** One follow-up (anyone who can open applications). */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, params }) => {
  const followUp = await getFollowUp(params.id);
  if (!followUp) throw notFound();
  return success(requestId, followUp);
});

/** Priority; for manual follow-ups also the due date and wording. Owner or followups.manage. Audited. */
export const PATCH = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, updateFollowUpBody);
  const result = await updateFollowUp({ ...actor, meta, requestId }, params.id, body);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { message: "Follow-up updated." });
});
