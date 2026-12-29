import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { subscribeWebhooks } from "@/modules/whatsapp/admin.service";

/** Subscribes the app to the WhatsApp Business Account's webhooks, so Meta sends incoming messages here. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ requestId, actor, meta }) => {
  const result = await subscribeWebhooks(actor.adminId, { meta, requestId });
  if (!result.ok) {
    switch (result.reason) {
      case "not_configured":
        throw new ApiError(503, "WHATSAPP_UNAVAILABLE", "WhatsApp is not switched on or not fully configured.");
      case "rate_limited":
        throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Please wait and try again.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
      case "provider":
        throw new ApiError(502, "PROVIDER_ERROR", `Meta refused the request (${result.code}). Check that the access token has the whatsapp_business_management permission.`);
    }
  }
  return success(requestId, { apps: result.apps }, { message: "Subscribed. Meta now sends incoming messages to this site." });
});
