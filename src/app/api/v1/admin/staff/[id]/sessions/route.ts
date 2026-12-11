import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { staffError } from "@/modules/administration/api-errors";
import { staffIdParams } from "@/modules/administration/contracts";
import { revokeStaffSessions } from "@/modules/administration/staff-management.service";

/** Signs a staff member out on every device (staff.manage). */
export const DELETE = defineRoute({ auth: ["admin"], permission: "staff.manage", params: staffIdParams }, async ({ requestId, actor, params, meta }) => {
  const result = await revokeStaffSessions({ adminId: actor.adminId, meta, requestId }, params.id);
  if (!result.ok) throw staffError(result.reason);
  return success(requestId, { revoked: result.revoked }, { message: "Sessions revoked" });
});
