import { ApiError } from "@/lib/api/errors";
import { readJson, readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { createFollowUpBody, followUpsQuery } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { createFollowUp, listFollowUps } from "@/modules/follow-ups/tasks.service";

/** Follow-ups: your own, or (followups.manage) everyone's by view, or one application's. */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read" }, async ({ request, requestId, actor }) => {
  const query = readQuery(request, followUpsQuery);
  const result = await listFollowUps(actor, query);
  if (!result.ok) throw new ApiError(403, "FORBIDDEN", "Seeing other people's follow-ups needs permission to manage follow-ups.");
  return success(requestId, result.items, { meta: result.meta });
});

/** Adds a follow-up of your own: what needs doing and by when. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, createFollowUpBody);
  const result = await createFollowUp({ ...actor, meta, requestId }, body);
  if (!result.ok) throw followUpError(result);
  return success(requestId, result.followUp, { status: 201, message: "Follow-up added." });
});
