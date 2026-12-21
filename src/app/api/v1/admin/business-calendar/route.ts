import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { calendarBody } from "@/modules/follow-ups/contracts";
import { listHolidays, loadCalendar, updateCalendar } from "@/modules/follow-ups/settings.service";

async function view() {
  const [calendar, holidays] = await Promise.all([loadCalendar(), listHolidays()]);
  return { settings: { ...calendar.settings, workDays: [...calendar.settings.workDays] }, holidays, computed: ["Good Friday", "Easter Monday"] };
}

/** Working hours, quiet hours and holidays (followups.settings). */
export const GET = defineRoute({ auth: ["admin"], permission: "followups.settings" }, async ({ requestId }) => success(requestId, await view()));

/** Changes working and quiet hours. Audited. */
export const PUT = defineRoute({ auth: ["admin"], permission: "followups.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, calendarBody);
  await updateCalendar({ adminId: actor.adminId }, body, { meta, requestId });
  return success(requestId, await view(), { message: "Calendar saved." });
});
