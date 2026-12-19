import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { conversationParams } from "@/modules/conversations/contracts";
import { markStaffRead } from "@/modules/conversations/messaging.service";

/** Marks the conversation read up to now, for you. */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: conversationParams }, async ({ requestId, actor, params }) => {
  if (!(await markStaffRead({ adminId: actor.adminId, permissions: actor.permissions }, params.id))) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return success(requestId, { read: true as const });
});
