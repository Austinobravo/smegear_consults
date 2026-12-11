import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { processOutbox, purgeOutbox } from "@/modules/notifications/outbox";

/**
 * Delivers queued emails, retries failed ones whose backoff has passed, and
 * deletes old delivery records. Called by a scheduler every few minutes with
 * `Authorization: Bearer <CRON_SECRET>` (GET for Vercel Cron, POST otherwise).
 */
async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  const delivery = await processOutbox({ limit: 100 });
  const purged = await purgeOutbox();
  return success(requestId, { ...delivery, purged }, { message: "Outbox processed." });
}

export const GET = handle;
export const POST = handle;
