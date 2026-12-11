import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listServices } from "@/modules/services/services.service";

/** All services, including switched-off ones (staff with services.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "services.manage" }, async ({ requestId }) =>
  success(requestId, await listServices({ includeInactive: true })),
);
