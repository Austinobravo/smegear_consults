import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { createLinkCode } from "@/modules/whatsapp/contacts.service";

/**
 * A one-time code (30 minutes) to connect a WhatsApp number: the customer sends it from that
 * number. Earlier codes stop working. Rate limited and audited.
 */
export const POST = defineRoute({ auth: ["customer"] }, async ({ requestId, actor, meta }) => {
  const result = await createLinkCode(actor.userId, { meta, requestId });
  if (!result.ok) {
    if (result.reason === "rate_limited") {
      throw new ApiError(429, "RATE_LIMITED", "Too many codes. Please wait and try again.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
    }
    throw new ApiError(503, "WHATSAPP_UNAVAILABLE", "WhatsApp is not available right now.");
  }
  return success(requestId, result.link, { status: 201, message: "Send this code from your WhatsApp." });
});
