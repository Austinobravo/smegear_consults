import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listCustomers } from "@/modules/administration/admin-api.service";
import { customersQuery } from "@/modules/administration/contracts";

/** Customer accounts (staff with registrations.read). */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read" }, async ({ request, requestId }) => {
  const result = await listCustomers(readQuery(request, customersQuery));
  return success(requestId, result.items, { meta: result.meta });
});
