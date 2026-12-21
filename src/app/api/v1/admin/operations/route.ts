import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { operationsQuery, rangeFrom } from "@/modules/operations/contracts";
import { operationsReport } from "@/modules/operations/metrics.service";

/**
 * Communications and operations figures for a date range (Lagos days), with optional filters.
 * Staff times count working hours with our team only. analytics.read.
 */
export const GET = defineRoute({ auth: ["admin"], permission: "analytics.read" }, async ({ request, requestId }) => {
  const query = readQuery(request, operationsQuery);
  const report = await operationsReport({ ...rangeFrom(query), serviceId: query.serviceId, staffId: query.staffId, status: query.status, channel: query.channel, priority: query.priority });
  return success(requestId, report);
});
