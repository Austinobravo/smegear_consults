import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { healthReport } from "@/modules/operations/metrics.service";

/** Queues, failures and the last run of each scheduled job. analytics.read. */
export const GET = defineRoute({ auth: ["admin"], permission: "analytics.read" }, async ({ requestId }) => success(requestId, await healthReport()));
