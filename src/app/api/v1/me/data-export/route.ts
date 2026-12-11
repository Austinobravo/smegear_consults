import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { exportCustomerData } from "@/modules/privacy/privacy.service";

/** A copy of everything we hold about the signed-in customer, as a JSON file (NDPA right of access). Audited. */
export const GET = defineRoute({ auth: ["customer"] }, async ({ requestId, actor, meta }) => {
  const limit = await consumeRateLimit(`data-export:${actor.userId}`, RATE_LIMITS.dataExportUser);
  if (!limit.allowed) {
    throw new ApiError(429, "RATE_LIMITED", "Too many downloads. Please wait and try again.", { headers: { "Retry-After": String(limit.retryAfterSeconds) } });
  }
  const data = await exportCustomerData(actor.userId, meta);
  if (!data) throw notFound();
  const stamp = data.exportedAt.slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="smegear-my-data-${stamp}.json"`,
      "Cache-Control": "private, no-store",
      "X-Request-Id": requestId,
    },
  });
});
