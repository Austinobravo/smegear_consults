import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/follow-ups/contracts";
import { removeHoliday } from "@/modules/follow-ups/settings.service";

/** Removes a holiday. Audited. */
export const DELETE = defineRoute({ auth: ["admin"], permission: "followups.settings", params: idParams }, async ({ requestId, actor, meta, params }) => {
  if (!(await removeHoliday({ adminId: actor.adminId }, params.id, { meta, requestId }))) throw notFound();
  return success(requestId, { removed: true }, { message: "Holiday removed." });
});
