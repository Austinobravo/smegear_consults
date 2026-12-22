import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { log } from "@/lib/log";
import { processDueEvents } from "@/modules/events/handlers";
import { runFollowUps } from "@/modules/follow-ups/engine";
import { runManagement } from "@/modules/management/summary.service";
import { processOutbox } from "@/modules/notifications/outbox";
import { recordJobRun } from "@/modules/operations/jobs";
import { processWhatsAppOutbox } from "@/modules/whatsapp/outbox.service";
import { processWebhookEvents } from "@/modules/whatsapp/webhook.service";

/** Seconds the platform may run this request; every stage stops claiming work well before it. */
export const maxDuration = 60;
/** No stage starts new work after this long, leaving room for one slow send in flight. */
const RUN_BUDGET_MS = 35_000;

/**
 * Handles stored WhatsApp webhook deliveries, due domain events (staff notices, WhatsApp updates), follow-ups
 * (reminders and escalations), management alerts and summaries, then delivers queued emails and WhatsApp
 * messages and retries failures whose backoff has passed. Called by a scheduler every 5 minutes with
 * `Authorization: Bearer <CRON_SECRET>` (GET for Vercel Cron, POST otherwise). Old rows are deleted by
 * the daily purge-expired job.
 *
 * Each stage has its own time budget and its own error handling: a stage that fails or is slow (a
 * silent mail server, say) never stops the ones after it, and whatever is left waits for the next run.
 */
async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  const started = Date.now();
  const failed: string[] = [];
  const until = (ms: number) => Math.min(Date.now() + ms, started + RUN_BUDGET_MS);
  async function stage<T>(name: string, work: () => Promise<T>): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      failed.push(name);
      log.error("cron.stage_failed", { requestId, stage: name, errorClass: error instanceof Error ? error.name : "unknown" });
      return null;
    }
  }

  const result = await recordJobRun("process-outbox", async () => {
    // WhatsApp deliveries first (they publish events), then events, then follow-ups and
    // management alerts (all queue emails and WhatsApp messages), then sending.
    const webhooks = await stage("webhooks", () => processWebhookEvents({ limit: 100, deadline: until(8_000) }));
    const events = await stage("events", () => processDueEvents({ limit: 100, deadline: until(6_000) }));
    const followUps = await stage("follow_ups", () => runFollowUps({ limit: 100, deadline: until(6_000) }));
    const management = await stage("management", () => runManagement());
    const delivery = await stage("email", () => processOutbox({ limit: 100, deadline: until(10_000) }));
    const whatsapp = await stage("whatsapp", () => processWhatsAppOutbox({ limit: 100, deadline: until(8_000) }));
    // Reported as a failed run (on the operations page) while still letting every stage run.
    if (failed.length > 0) throw new StagesFailed(failed);
    return { ...delivery, events, whatsapp, webhooks, followUps, management };
  }).catch((error: unknown) => {
    if (error instanceof StagesFailed) return { failedStages: error.stages };
    throw error;
  });
  return success(requestId, result, { message: failed.length ? "Outbox processed, with failures." : "Outbox processed." });
}

class StagesFailed extends Error {
  override name = "StagesFailed";
  constructor(readonly stages: string[]) {
    super(`Stages failed: ${stages.join(", ")}`);
  }
}

export const GET = handle;
export const POST = handle;
