import { readJson } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { addHolidayBody } from "@/modules/follow-ups/contracts";
import { addHoliday } from "@/modules/follow-ups/settings.service";

/** Adds a day off (for example Eid, once declared). Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "followups.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, addHolidayBody);
  const result = await addHoliday({ adminId: actor.adminId }, body, { meta, requestId });
  if (!result.ok) throw new ApiError(409, "DUPLICATE", "That day is already a holiday.");
  return success(requestId, result.holiday, { status: 201, message: "Holiday added." });
});
