import "server-only";

import { randomUUID } from "node:crypto";

import { getEnv } from "@/lib/env";

import { checkWhatsAppConfig } from "./config";
import { classifyProviderError, WhatsAppProviderError } from "./errors";

export { WhatsAppProviderError } from "./errors";

/**
 * The WhatsApp channel behind one interface, so another official Business Solution Provider
 * can replace Meta's Cloud API without touching the queue, webhook or inbox code.
 * A successful send means the provider accepted the message, nothing more: delivery and
 * reading are known only from status webhooks.
 */

export type SendResult = { providerMessageId: string };
export type ProviderTemplate = { id: string; name: string; language: string; status: string; category: string; rejectedReason: string | null };

export interface WhatsAppProvider {
  /** `to`: international number without the plus, e.g. 2348031234567. */
  sendText(to: string, body: string, options?: { replyTo?: string }): Promise<SendResult>;
  sendTemplate(to: string, template: { name: string; language: string; params: string[] }): Promise<SendResult>;
  /** Meta fetches the file from `link` (a short-lived signed URL). */
  sendMedia(to: string, media: { kind: "image" | "document"; link: string; filename?: string; caption?: string }): Promise<SendResult>;
  fetchMedia(mediaId: string, maxBytes: number): Promise<{ data: Uint8Array; mime: string }>;
  listTemplates(): Promise<ProviderTemplate[]>;
  createTemplate(template: { name: string; language: string; category: string; body: string; examples: string[] }): Promise<{ id: string; status: string; category: string }>;
  /**
   * Subscribes this app to the WhatsApp Business Account's webhooks, then lists the apps that are.
   * Without it Meta verifies the webhook address but never sends it messages.
   */
  subscribeWebhooks(): Promise<{ apps: string[] }>;
}

const TIMEOUT_MS = 10_000;

async function request(url: string, init: RequestInit & { token: string }): Promise<unknown> {
  const { token, ...rest } = init;
  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers: { authorization: `Bearer ${token}`, ...(rest.body ? { "content-type": "application/json" } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const name = (error as Error)?.name;
    throw new WhatsAppProviderError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", true);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw classifyProviderError(response.status, body);
  return body;
}

/** Reads a body, stopping as soon as it passes the limit (a declared length is checked first). */
async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new WhatsAppProviderError("media_too_large", false);
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new WhatsAppProviderError("media_too_large", false);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof WhatsAppProviderError) throw error;
    throw new WhatsAppProviderError("media_download_failed", true);
  }
  const data = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return data;
}

function messageId(body: unknown): string {
  const id = (body as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
  if (typeof id !== "string" || !id) throw new WhatsAppProviderError("unexpected_response", true);
  return id;
}

export function createMetaProvider(config: { graphUrl: string; apiVersion: string; token: string; phoneNumberId: string; businessAccountId: string }): WhatsAppProvider {
  const base = `${config.graphUrl.replace(/\/$/, "")}/${config.apiVersion}`;
  const send = async (payload: Record<string, unknown>) =>
    messageId(
      await request(`${base}/${config.phoneNumberId}/messages`, {
        method: "POST",
        token: config.token,
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
      }),
    );

  return {
    async sendText(to, body, options) {
      return { providerMessageId: await send({ to, type: "text", text: { body, preview_url: false }, ...(options?.replyTo ? { context: { message_id: options.replyTo } } : {}) }) };
    },
    async sendTemplate(to, template) {
      const components = template.params.length > 0 ? [{ type: "body", parameters: template.params.map((text) => ({ type: "text", text })) }] : [];
      return { providerMessageId: await send({ to, type: "template", template: { name: template.name, language: { code: template.language }, components } }) };
    },
    async sendMedia(to, media) {
      const object = media.kind === "image" ? { link: media.link, caption: media.caption } : { link: media.link, filename: media.filename, caption: media.caption };
      return { providerMessageId: await send({ to, type: media.kind, [media.kind]: object }) };
    },
    async fetchMedia(mediaId, maxBytes) {
      if (!/^\d{1,64}$/.test(mediaId)) throw new WhatsAppProviderError("media_invalid", false);
      const info = (await request(`${base}/${mediaId}`, { method: "GET", token: config.token })) as { url?: unknown; mime_type?: unknown; file_size?: unknown } | null;
      if (typeof info?.url !== "string" || !info.url.startsWith("https://")) throw new WhatsAppProviderError("media_unavailable", false);
      if (typeof info.file_size === "number" && info.file_size > maxBytes) throw new WhatsAppProviderError("media_too_large", false);
      let response: Response;
      try {
        response = await fetch(info.url, { headers: { authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(TIMEOUT_MS * 3), cache: "no-store" });
      } catch {
        throw new WhatsAppProviderError("media_download_failed", true);
      }
      if (!response.ok) throw new WhatsAppProviderError("media_download_failed", response.status >= 500);
      const data = await readCapped(response, maxBytes);
      return { data, mime: typeof info.mime_type === "string" ? info.mime_type : "application/octet-stream" };
    },
    async listTemplates() {
      const templates: ProviderTemplate[] = [];
      let url: string | null = `${base}/${config.businessAccountId}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=100`;
      for (let page = 0; url && page < 10; page++) {
        const body = (await request(url, { method: "GET", token: config.token })) as { data?: Record<string, unknown>[]; paging?: { next?: unknown } } | null;
        for (const row of body?.data ?? []) {
          if (typeof row.name !== "string" || typeof row.language !== "string") continue;
          templates.push({
            id: String(row.id ?? ""),
            name: row.name,
            language: row.language,
            status: String(row.status ?? ""),
            category: String(row.category ?? ""),
            rejectedReason: typeof row.rejected_reason === "string" && row.rejected_reason !== "NONE" ? row.rejected_reason : null,
          });
        }
        const next = body?.paging?.next;
        // Follow Meta's own paging link only.
        url = typeof next === "string" && next.startsWith(base) ? next : null;
      }
      return templates;
    },
    async createTemplate(template) {
      const component: Record<string, unknown> = { type: "BODY", text: template.body };
      if (template.examples.length > 0) component.example = { body_text: [template.examples] };
      const body = (await request(`${base}/${config.businessAccountId}/message_templates`, {
        method: "POST",
        token: config.token,
        body: JSON.stringify({ name: template.name, language: template.language, category: template.category, components: [component] }),
      })) as { id?: unknown; status?: unknown; category?: unknown } | null;
      if (typeof body?.id !== "string") throw new WhatsAppProviderError("unexpected_response", false);
      return { id: body.id, status: String(body.status ?? "PENDING"), category: String(body.category ?? template.category) };
    },
    async subscribeWebhooks() {
      // Idempotent on Meta's side: subscribing again changes nothing.
      const subscribed = (await request(`${base}/${config.businessAccountId}/subscribed_apps`, { method: "POST", token: config.token })) as { success?: unknown } | null;
      if (subscribed?.success !== true) throw new WhatsAppProviderError("unexpected_response", false);
      const body = (await request(`${base}/${config.businessAccountId}/subscribed_apps`, { method: "GET", token: config.token })) as {
        data?: { whatsapp_business_api_data?: { name?: unknown } }[];
      } | null;
      return { apps: (body?.data ?? []).map((row) => String(row.whatsapp_business_api_data?.name ?? "")).filter(Boolean).slice(0, 20) };
    },
  };
}

/**
 * Development stand-in (WHATSAPP_MODE=mock; refused in production): nothing leaves the
 * server. Sends are accepted with made-up ids, except to numbers ending in 0000, which fail
 * as undeliverable so failure handling can be tried. Submitted templates are approved on
 * the next sync.
 */
export function createMockProvider(listSubmitted: () => Promise<{ name: string; language: string; category: string }[]>): WhatsAppProvider {
  const accept = (to: string): SendResult => {
    if (to.endsWith("0000")) throw new WhatsAppProviderError("undeliverable", false, 131026);
    return { providerMessageId: `wamid.mock.${randomUUID()}` };
  };
  return {
    sendText: async (to) => accept(to),
    sendTemplate: async (to) => accept(to),
    sendMedia: async (to) => accept(to),
    async fetchMedia() {
      throw new WhatsAppProviderError("media_unavailable", false);
    },
    async listTemplates() {
      return (await listSubmitted()).map((t) => ({ id: `mock-${t.name}-${t.language}`, name: t.name, language: t.language, status: "APPROVED", category: t.category, rejectedReason: null }));
    },
    async createTemplate(template) {
      return { id: `mock-${template.name}-${template.language}`, status: "PENDING", category: template.category };
    },
    subscribeWebhooks: async () => ({ apps: ["Mock app"] }),
  };
}

let override: WhatsAppProvider | null | undefined;
let cached: WhatsAppProvider | undefined;

/** The configured provider, or null when WhatsApp is off or not fully configured. */
export function getWhatsAppProvider(): WhatsAppProvider | null {
  if (override !== undefined) return override;
  const env = getEnv();
  if (!checkWhatsAppConfig(env).ready) return null;
  if (env.WHATSAPP_MODE === "mock") {
    cached ??= createMockProvider(async () => {
      const { getDb } = await import("@/lib/db/client");
      return getDb().whatsAppTemplate.findMany({ where: { status: "SUBMITTED" }, select: { name: true, language: true, category: true } });
    });
    return cached;
  }
  cached ??= createMetaProvider({
    graphUrl: env.WHATSAPP_GRAPH_URL,
    apiVersion: env.WHATSAPP_API_VERSION,
    token: env.WHATSAPP_ACCESS_TOKEN!,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
    businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID!,
  });
  return cached;
}

/** Tests replace the provider; pass `undefined` to restore the configured one. */
export function setWhatsAppProvider(provider: WhatsAppProvider | null | undefined): void {
  override = provider;
}
