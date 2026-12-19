import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { whatsappMessageParams } from "@/modules/whatsapp/contracts";
import { retryWhatsAppMessage } from "@/modules/whatsapp/outbox.service";

/** Queues a failed, rejected or cancelled message again. It is checked again before sending (opt-out, window, template). Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.manage", params: whatsappMessageParams }, async ({ requestId, actor, meta, params }) => {
  const result = await retryWhatsAppMessage(params.id, actor.adminId, { meta, requestId });
  if (result === "not_found") throw notFound();
  if (result === "not_retryable") throw new ApiError(409, "NOT_RETRYABLE", "Only failed, rejected or cancelled messages can be retried.");
  await scheduleOutboxDelivery();
  return success(requestId, { id: params.id, status: "QUEUED" as const }, { message: "Queued again." });
});
