import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listServices } from "@/modules/services/services.service";

/** Active registration services. Customers, API clients (SERVICES_READ) and staff. */
export const GET = defineRoute({ auth: ["customer", "apiClient", "admin"], scope: "SERVICES_READ" }, async ({ requestId }) =>
  success(requestId, await listServices()),
);
