import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { purgeEvents } from "@/modules/events/events.service";
import { processDueEvents } from "@/modules/events/handlers";
import { runFollowUps } from "@/modules/follow-ups/engine";
import { runManagement } from "@/modules/management/summary.service";
import { processOutbox, purgeOutbox } from "@/modules/notifications/outbox";
import { recordJobRun } from "@/modules/operations/jobs";
import { processWhatsAppOutbox } from "@/modules/whatsapp/outbox.service";
import { processWebhookEvents, purgeWebhookEvents } from "@/modules/whatsapp/webhook.service";

/**
 * Handles stored WhatsApp webhook deliveries, due domain events (staff notices, WhatsApp updates), follow-ups
 * (reminders and escalations), management alerts and summaries, delivers
 * queued emails and WhatsApp messages, retries failures whose backoff has passed, and deletes old records. Called by a scheduler every few minutes with
 * `Authorization: Bearer <CRON_SECRET>` (GET for Vercel Cron, POST otherwise).
 */
async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  // WhatsApp deliveries first (they publish events), then events, then follow-ups and
  // management alerts (all queue emails and WhatsApp messages), then sending.
  const result = await recordJobRun("process-outbox", async () => {
    const webhooks = await processWebhookEvents({ limit: 100 });
    const events = await processDueEvents({ limit: 100 });
    const followUps = await runFollowUps({ limit: 100 });
    const management = await runManagement();
    const delivery = await processOutbox({ limit: 100 });
    const whatsapp = await processWhatsAppOutbox({ limit: 100 });
    const purged = await purgeOutbox();
    const eventsPurged = await purgeEvents();
    const webhooksPurged = await purgeWebhookEvents();
    return { ...delivery, purged, events, eventsPurged, whatsapp, webhooks, webhooksPurged, followUps, management };
  });
  return success(requestId, result, { message: "Outbox processed." });
}

export const GET = handle;
export const POST = handle;
