import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listRoles } from "@/modules/administration/staff-management.service";

/** Staff roles and their permissions (staff.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "staff.manage" }, async ({ requestId }) => {
  return success(requestId, await listRoles());
});
