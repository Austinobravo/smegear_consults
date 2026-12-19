import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { retryEvent } from "@/modules/events/events.service";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { eventIdParams } from "@/modules/notifications/settings-contracts";

/** Runs a failed or abandoned event again with a fresh set of attempts. Nobody is notified twice. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.manage", params: eventIdParams }, async ({ requestId, actor, params }) => {
  const result = await retryEvent(params.id, actor.adminId);
  if (result === "not_found") throw notFound();
  if (result === "not_retryable") throw new ApiError(409, "NOT_RETRYABLE", "Only failed or abandoned events can be retried.");
  await scheduleOutboxDelivery();
  return success(requestId, { id: params.id, status: "PENDING" as const }, { message: "Queued again." });
});
