import { readQuery } from "@/lib/api/body";
import { pageMeta } from "@/lib/api/pagination";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listAlerts } from "@/modules/management/alerts.service";
import { alertsQuery } from "@/modules/management/contracts";

/** Alerts to management, with their delivery states; pending ones wait for approval. management.approve. */
export const GET = defineRoute({ auth: ["admin"], permission: "management.approve" }, async ({ request, requestId, actor }) => {
  const query = readQuery(request, alertsQuery);
  const { items, total } = await listAlerts(actor, query);
  return success(requestId, items, { meta: pageMeta(query.page, query.pageSize, total) });
});
