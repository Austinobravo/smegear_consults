import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { revealAnswers } from "@/modules/registrations/applications.service";
import { idParams } from "@/modules/registrations/contracts";

/**
 * The answers in full, for filing with an agency (registrations.reveal_sensitive). POST, not GET:
 * each reveal is an audited action, never cached, prefetched or repeated by a crawler.
 */
export const POST = defineRoute(
  { auth: ["admin"], permission: "registrations.reveal_sensitive", params: idParams },
  async ({ requestId, actor, params, meta }) => {
    const limit = await consumeRateLimit(`reveal:${actor.adminId}`, RATE_LIMITS.revealSensitiveActor);
    if (!limit.allowed) {
      throw new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait and try again.", {
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      });
    }
    const revealed = await revealAnswers({ adminId: actor.adminId }, params.id, { meta, requestId });
    if (!revealed) throw notFound();
    return success(requestId, revealed);
  },
);
