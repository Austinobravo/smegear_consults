import { readJson } from "@/lib/api/body";
import { ApiError, validationFailed } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { whatsappTestBody } from "@/modules/whatsapp/contracts";
import { sendTestMessage } from "@/modules/whatsapp/admin.service";

/** Sends one of our templates in use (or Meta's hello_world before any is) to a number, to check the setup. A real, charged message: rate limited and audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, whatsappTestBody);
  const result = await sendTestMessage(actor.adminId, body.phone, { meta, requestId });
  if (!result.ok) {
    switch (result.reason) {
      case "invalid_phone":
        throw validationFailed([{ path: "phone", message: "Enter a valid phone number, for example +234 803 123 4567." }]);
      case "not_configured":
        throw new ApiError(503, "WHATSAPP_UNAVAILABLE", "WhatsApp is not switched on or not fully configured.");
      case "rate_limited":
        throw new ApiError(429, "RATE_LIMITED", "Too many test messages. Please wait and try again.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
      case "provider":
        if (result.code === "rejected_131058") {
          throw new ApiError(502, "PROVIDER_ERROR", "Meta only sends its sample hello_world message from test numbers. Once one of your templates is in use, the test sends that instead.");
        }
        throw new ApiError(502, "PROVIDER_ERROR", `WhatsApp refused the message (${result.code}).`);
    }
  }
  return success(requestId, { providerMessageId: result.providerMessageId, template: result.template }, { message: "Accepted by WhatsApp. Check the phone." });
});
