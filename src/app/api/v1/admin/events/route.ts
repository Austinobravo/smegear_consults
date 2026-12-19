import { readQuery } from "@/lib/api/body";
import { pageMeta } from "@/lib/api/pagination";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listFailedEvents } from "@/modules/events/events.service";
import { failedEventsQuery } from "@/modules/notifications/settings-contracts";

/** Events whose notifications failed (retrying) or were abandoned (notifications.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.manage" }, async ({ request, requestId }) => {
  const query = readQuery(request, failedEventsQuery);
  const result = await listFailedEvents(query);
  return success(requestId, result.items, { meta: pageMeta(query.page, query.pageSize, result.total) });
});
