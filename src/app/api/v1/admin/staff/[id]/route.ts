import { readJson } from "@/lib/api/body";
import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { staffError } from "@/modules/administration/api-errors";
import { staffIdParams, updateStaffBody } from "@/modules/administration/contracts";
import { getStaffMember, updateStaff } from "@/modules/administration/staff-management.service";

export const GET = defineRoute({ auth: ["admin"], permission: "staff.manage", params: staffIdParams }, async ({ requestId, params }) => {
  const staff = await getStaffMember(params.id);
  if (!staff) throw notFound();
  return success(requestId, staff);
});

/** Changes role, active state or permission overrides (staff.manage). Not for your own account. */
export const PATCH = defineRoute({ auth: ["admin"], permission: "staff.manage", params: staffIdParams }, async ({ request, requestId, actor, params, meta }) => {
  const body = await readJson(request, updateStaffBody);
  const result = await updateStaff({ adminId: actor.adminId, meta, requestId }, params.id, body);
  if (!result.ok) throw staffError(result.reason);
  return success(requestId, result.staff, { message: "Staff member updated" });
});
