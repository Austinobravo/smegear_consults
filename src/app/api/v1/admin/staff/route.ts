import { readJson, readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { staffError } from "@/modules/administration/api-errors";
import { inviteStaffBody, staffQuery } from "@/modules/administration/contracts";
import { inviteStaff, listStaff } from "@/modules/administration/staff-management.service";

/** Staff accounts (staff.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "staff.manage" }, async ({ request, requestId }) => {
  const result = await listStaff(readQuery(request, staffQuery));
  return success(requestId, result.items, { meta: result.meta });
});

/**
 * Creates a staff account and emails them a one-time link to choose their
 * password (staff.manage). You can only give a role whose permissions you hold.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "staff.manage" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, inviteStaffBody);
  const result = await inviteStaff({ adminId: actor.adminId, meta, requestId }, body);
  if (!result.ok) throw staffError(result.reason);
  return success(
    requestId,
    { staff: result.staff, delivered: result.delivered },
    { status: 201, message: result.delivered ? "Invitation sent" : "Account created, but the email could not be sent. Send a new link." },
  );
});
