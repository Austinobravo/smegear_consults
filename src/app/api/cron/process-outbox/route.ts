import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { purgeEvents } from "@/modules/events/events.service";
import { processDueEvents } from "@/modules/events/handlers";
import { processOutbox, purgeOutbox } from "@/modules/notifications/outbox";

/**
 * Handles due domain events (staff notices and, later, other channels), delivers
 * queued emails, retries failures whose backoff has passed, and deletes old records. Called by a scheduler every few minutes with
 * `Authorization: Bearer <CRON_SECRET>` (GET for Vercel Cron, POST otherwise).
 */
async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  // Events first: their handlers may queue emails that this same run then delivers.
  const events = await processDueEvents({ limit: 100 });
  const delivery = await processOutbox({ limit: 100 });
  const purged = await purgeOutbox();
  const eventsPurged = await purgeEvents();
  return success(requestId, { ...delivery, purged, events, eventsPurged }, { message: "Outbox processed." });
}

export const GET = handle;
export const POST = handle;
