import { getEnv } from "@/lib/env";
import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { log } from "@/lib/log";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { webhookEnvelope } from "@/lib/whatsapp/payload";
import { verifyMetaSignature, verifySubscription } from "@/lib/whatsapp/signature";
import { storeWebhook } from "@/modules/whatsapp/webhook.service";

/**
 * Meta's WhatsApp webhook. GET answers Meta's subscription check; POST receives messages and
 * delivery statuses. A POST is accepted only with a valid X-Hub-Signature-256 over the exact
 * bytes received, is stored once, and is answered at once; the work happens afterwards (and
 * from the scheduled job if that fails). Not under /api/v1: Meta calls it, not our clients.
 */

/** Meta's deliveries are small (media comes by id); anything bigger is not from Meta. */
const MAX_BODY_BYTES = 1024 * 1024;

export async function GET(request: Request) {
  const requestId = requestIdFrom(request);
  const env = getEnv();
  if (!env.WHATSAPP_ENABLED || !env.WHATSAPP_VERIFY_TOKEN) return failure(requestId, 404, "NOT_FOUND", "Not found.");
  const challenge = verifySubscription(new URL(request.url).searchParams, env.WHATSAPP_VERIFY_TOKEN);
  if (!challenge) return failure(requestId, 403, "FORBIDDEN", "Verification failed.");
  return new Response(challenge, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

async function readRaw(request: Request): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return raw;
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request);
  const env = getEnv();
  if (!env.WHATSAPP_ENABLED) return failure(requestId, 404, "NOT_FOUND", "Not found.");
  if (!checkWhatsAppConfig(env).ready || !env.WHATSAPP_APP_SECRET) return failure(requestId, 503, "NOT_CONFIGURED", "WhatsApp is not configured.");

  const raw = await readRaw(request);
  if (!raw) return failure(requestId, 413, "PAYLOAD_TOO_LARGE", "Too large.");
  if (!verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), env.WHATSAPP_APP_SECRET)) {
    log.warn("whatsapp.webhook_bad_signature", { requestId, bytes: raw.byteLength });
    return failure(requestId, 401, "INVALID_SIGNATURE", "Invalid signature.");
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return failure(requestId, 400, "MALFORMED", "Malformed payload.");
  }
  if (!webhookEnvelope.safeParse(body).success) return failure(requestId, 400, "MALFORMED", "Malformed payload.");

  const stored = await storeWebhook(raw);
  if (!stored.duplicate) await scheduleWebhookProcessing();
  return success(requestId, { received: true }, { message: "Received." });
}

/** Handles the delivery after the response: stored deliveries, then the events and sends they cause. */
async function scheduleWebhookProcessing(): Promise<void> {
  let after: (task: () => Promise<void>) => void;
  try {
    ({ after } = await import("next/server"));
  } catch {
    return;
  }
  const step = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      log.warn(name, { errorClass: (error as Error)?.name ?? "Error" });
    }
  };
  try {
    after(async () => {
      await step("whatsapp.immediate_webhook_failed", async () => (await import("@/modules/whatsapp/webhook.service")).processWebhookEvents({ limit: 10 }));
      // Staff notices for new messages, then replies such as the connection confirmation.
      await step("events.immediate_processing_failed", async () => (await import("@/modules/events/handlers")).processDueEvents({ limit: 10 }));
      await step("outbox.immediate_delivery_failed", async () => (await import("@/modules/notifications/outbox")).processOutbox({ limit: 10 }));
      await step("whatsapp.immediate_delivery_failed", async () => (await import("@/modules/whatsapp/outbox.service")).processWhatsAppOutbox({ limit: 10 }));
    });
  } catch {
    // Outside a request (tests, scripts): the scheduled job does the work.
  }
}
