import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { analyticsSummary } from "@/modules/administration/admin-api.service";

/** Dashboard counts (staff with analytics.read). */
export const GET = defineRoute({ auth: ["admin"], permission: "analytics.read" }, async ({ requestId }) =>
  success(requestId, await analyticsSummary()),
);
