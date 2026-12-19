import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { messagingError } from "@/modules/conversations/http";
import { openConversation } from "@/modules/conversations/messaging.service";
import { idParams } from "@/modules/registrations/contracts";

/**
 * The application's conversation, created if it has none yet, so staff can write first.
 * Only for staff who can see it: the assignee, or anyone with conversations.read_all.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, actor, params }) => {
  const result = await openConversation({ adminId: actor.adminId, permissions: actor.permissions }, params.id);
  if (!result.ok) throw messagingError(result);
  return success(requestId, { conversationId: result.conversationId });
});
