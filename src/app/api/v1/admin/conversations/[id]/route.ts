import { readJson } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { conversationParams, conversationUpdateBody } from "@/modules/conversations/contracts";
import { messagingError } from "@/modules/conversations/http";
import { staffConversation, updateConversation } from "@/modules/conversations/messaging.service";

/** One conversation: status, whose turn it is, the assignee and the applicant's contact details (never identity numbers). */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: conversationParams }, async ({ requestId, actor, params }) => {
  const conversation = await staffConversation({ adminId: actor.adminId, permissions: actor.permissions }, params.id);
  if (!conversation) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return success(requestId, conversation);
});

/** Resolves or reopens the conversation, or changes its priority (conversations.reply). Audited. */
export const PATCH = defineRoute(
  { auth: ["admin"], permission: "conversations.reply", params: conversationParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, conversationUpdateBody);
    const result = await updateConversation({ adminId: actor.adminId, permissions: actor.permissions }, params.id, body, { meta, requestId });
    if (!result.ok) throw messagingError(result);
    return success(requestId, result.conversation, { message: "Conversation updated." });
  },
);
