import { readQuery } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { customerMessageBody, messagesQuery } from "@/modules/conversations/contracts";
import { messagingError, readMessageInput } from "@/modules/conversations/http";
import { customerThread, sendCustomerMessage } from "@/modules/conversations/messaging.service";
import { idParams } from "@/modules/registrations/contracts";

/**
 * The conversation about one of the signed-in customer's applications: their messages and
 * our replies, newest first. Signed-in customers only (not API keys); internal notes never appear.
 */
export const GET = defineRoute({ auth: ["customer"], params: idParams }, async ({ request, requestId, actor, params }) => {
  const query = readQuery(request, messagesQuery);
  const thread = await customerThread({ userId: actor.userId }, params.id, query);
  if (!thread) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return success(requestId, { messages: thread.messages, nextCursor: thread.nextCursor, latestCursor: thread.latestCursor });
});

/**
 * Sends a message to our team. JSON (`body`, `clientKey`), or multipart with one `file`
 * (PDF, JPEG, PNG or WebP) and the same fields. A repeated `clientKey` returns the stored message.
 * At most 30 messages in 10 minutes.
 */
export const POST = defineRoute({ auth: ["customer"], params: idParams }, async ({ request, requestId, actor, params, meta }) => {
  const limit = await consumeRateLimit(`messages:USER:${actor.userId}`, RATE_LIMITS.customerMessageUser);
  if (!limit.allowed) throw new ApiError(429, "RATE_LIMITED", "You have sent a lot of messages. Please wait a few minutes.", { headers: { "Retry-After": String(limit.retryAfterSeconds) } });
  const input = await readMessageInput(request, { json: customerMessageBody, fields: customerMessageBody });
  const result = await sendCustomerMessage({ userId: actor.userId }, params.id, { ...input, meta, requestId });
  if (!result.ok) throw messagingError(result);
  return success(requestId, result.message, { status: result.duplicate ? 200 : 201, message: result.duplicate ? "Already sent." : "Message sent." });
});
