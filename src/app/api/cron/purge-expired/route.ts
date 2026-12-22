import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { log } from "@/lib/log";
import { purgeEvents } from "@/modules/events/events.service";
import { purgeOutbox } from "@/modules/notifications/outbox";
import { recordJobRun } from "@/modules/operations/jobs";
import { purgeExpiredRecords } from "@/modules/privacy/retention.service";
import { purgeWebhookEvents } from "@/modules/whatsapp/webhook.service";

/**
 * Deletes expired sessions, used or expired one-time tokens, expired
 * idempotency records and idle rate-limit counters (see retention.service.ts), and
 * delivered emails, handled events and WhatsApp webhooks past their retention.
 * Called daily by a scheduler with `Authorization: Bearer <CRON_SECRET>`
 * (GET for Vercel Cron, POST otherwise).
 */
/** Seconds the platform may run this request. */
export const maxDuration = 60;

async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  const purged = await recordJobRun("purge-expired", async () => ({
    ...(await purgeExpiredRecords()),
    // Delivered emails, handled events and stored webhooks past their retention.
    outbox: await purgeOutbox(),
    events: await purgeEvents(),
    webhookEvents: await purgeWebhookEvents(),
  }));
  log.info("retention.purged", { requestId, ...purged });
  return success(requestId, purged, { message: "Expired records deleted." });
}

export const GET = handle;
export const POST = handle;
