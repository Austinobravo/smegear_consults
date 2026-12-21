import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { authorityBody, idParams } from "@/modules/follow-ups/contracts";
import { followUpError } from "@/modules/follow-ups/http";
import { clearAuthority, markWithAuthority } from "@/modules/follow-ups/tasks.service";

/**
 * Filed with an agency: the wait counts on the agency's clock, not ours, and a reminder to
 * check fires on the expected date. Under review or approved only. Audited.
 */
export const PUT = defineRoute({ auth: ["admin"], permission: "registrations.transition", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, authorityBody);
  const result = await markWithAuthority({ ...actor, meta, requestId }, params.id, body);
  if (!result.ok) throw followUpError(result);
  return success(requestId, { waitingOn: "AUTHORITY" as const }, { message: `Marked as with ${body.authority}.` });
});

/** The agency responded: back to whoever the status says. Audited. */
export const DELETE = defineRoute({ auth: ["admin"], permission: "registrations.transition", params: idParams }, async ({ requestId, actor, meta, params }) => {
  const result = await clearAuthority({ ...actor, meta, requestId }, params.id);
  if (!result.ok) throw followUpError(result);
  return success(requestId, { waitingOn: null }, { message: "Back with our team." });
});
