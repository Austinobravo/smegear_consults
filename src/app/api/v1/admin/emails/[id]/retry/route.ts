import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { emailIdParams } from "@/modules/notifications/contracts";
import { retryEmail, scheduleOutboxDelivery } from "@/modules/notifications/outbox";

/** Queues a failed or abandoned email again, with a fresh set of attempts. */
export const POST = defineRoute(
  { auth: ["admin"], permission: "notifications.manage", params: emailIdParams },
  async ({ requestId, actor, params }) => {
    const result = await retryEmail(params.id, actor.adminId);
    if (result === "not_found") throw notFound();
    if (result === "not_retryable") throw new ApiError(409, "NOT_RETRYABLE", "Only failed or abandoned emails can be retried.");
    await scheduleOutboxDelivery();
    return success(requestId, { id: params.id, status: "PENDING" as const }, { message: "Email queued." });
  },
);
