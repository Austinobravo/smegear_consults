import { readQuery } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { conversationParams, messagesQuery, staffMessageBody, staffMessageFields } from "@/modules/conversations/contracts";
import { messagingError, readMessageInput } from "@/modules/conversations/http";
import { sendStaffMessage, staffThread } from "@/modules/conversations/messaging.service";

/** The conversation's messages, newest first, including internal notes. */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: conversationParams }, async ({ request, requestId, actor, params }) => {
  const query = readQuery(request, messagesQuery);
  const thread = await staffThread({ adminId: actor.adminId, permissions: actor.permissions }, params.id, query);
  if (!thread) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return success(requestId, thread);
});

/**
 * Replies to the applicant, or adds an internal note (`internal: true`, needs notes.write).
 * JSON, or multipart with one `file`. Applicants without an account (partner or guest
 * applications) cannot receive replies: notes only.
 */
export const POST = defineRoute(
  { auth: ["admin"], permission: "conversations.reply", params: conversationParams },
  async ({ request, requestId, actor, params, meta }) => {
    const input = await readMessageInput(request, { json: staffMessageBody, fields: staffMessageFields });
    const result = await sendStaffMessage({ adminId: actor.adminId, permissions: actor.permissions }, params.id, { ...input, meta, requestId });
    if (!result.ok) throw messagingError(result);
    const message = result.duplicate ? "Already sent." : input.internal ? "Note added." : "Message sent.";
    return success(requestId, result.message, { status: result.duplicate ? 200 : 201, message });
  },
);
