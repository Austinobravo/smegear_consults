import { readJson } from "@/lib/api/body";
import { ApiError, validationFailed } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { simulateIncoming } from "@/modules/whatsapp/admin.service";
import { whatsappSimulateBody } from "@/modules/whatsapp/contracts";

/**
 * Mock mode only (WHATSAPP_MODE=mock, never production): an incoming message from a number,
 * handled exactly like a webhook delivery. 404 in live mode.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, whatsappSimulateBody);
  const result = await simulateIncoming(actor.adminId, body, { meta, requestId });
  if (!result.ok) {
    if (result.reason === "invalid_phone") throw validationFailed([{ path: "phone", message: "Enter a valid phone number." }]);
    throw new ApiError(404, "NOT_FOUND", "Not found.");
  }
  await scheduleOutboxDelivery();
  return success(requestId, { received: true }, { message: "Simulated message received." });
});
