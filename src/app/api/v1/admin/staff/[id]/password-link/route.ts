import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { staffError } from "@/modules/administration/api-errors";
import { staffIdParams } from "@/modules/administration/contracts";
import { sendPasswordLink } from "@/modules/administration/staff-management.service";

/** Emails a new one-time link to set a password, replacing earlier links (staff.manage). */
export const POST = defineRoute({ auth: ["admin"], permission: "staff.manage", params: staffIdParams }, async ({ requestId, actor, params, meta }) => {
  const result = await sendPasswordLink({ adminId: actor.adminId, meta, requestId }, params.id);
  if (!result.ok) throw staffError(result.reason);
  return success(requestId, { delivered: result.delivered }, { message: result.delivered ? "Link sent" : "The email could not be sent. Try again." });
});
