import type { DeliveryStatus } from "@/generated/prisma/enums";
import { z } from "@/lib/zod";

/**
 * The parts of Meta's webhook payload we use. The envelope must match; each message and
 * status inside is checked on its own, so one odd item never blocks the rest of a delivery.
 * Ids in the payload are Meta's (message ids, phone numbers), never ours: nothing here
 * names a customer, application or staff member.
 */

export const webhookEnvelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        id: z.string(),
        changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
      }),
    )
    .min(1),
});

const changeValue = z.object({
  messaging_product: z.literal("whatsapp"),
  metadata: z.object({ phone_number_id: z.string() }),
  contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string().max(256) }).optional() })).optional(),
  messages: z.array(z.unknown()).optional(),
  statuses: z.array(z.unknown()).optional(),
});

const media = z.object({ id: z.string().min(1).max(256), mime_type: z.string().max(255).optional(), caption: z.string().max(4096).optional() });

export const inboundMessage = z.object({
  from: z.string().regex(/^\d{8,15}$/),
  id: z.string().min(1).max(256),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string().max(64),
  text: z.object({ body: z.string().max(65_536) }).optional(),
  image: media.optional(),
  document: media.extend({ filename: z.string().max(255).optional() }).optional(),
  button: z.object({ text: z.string().max(1024) }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ title: z.string().max(1024) }).optional(),
      list_reply: z.object({ title: z.string().max(1024) }).optional(),
    })
    .optional(),
  /** The message this one replies to (quoted), when there is one. */
  context: z.object({ id: z.string().max(256) }).optional(),
});
export type InboundMessage = z.infer<typeof inboundMessage>;

export const statusUpdate = z.object({
  id: z.string().min(1).max(256),
  status: z.string().max(32),
  timestamp: z.string().regex(/^\d{1,12}$/),
  recipient_id: z.string().max(32).optional(),
  errors: z.array(z.object({ code: z.number(), title: z.string().max(512).optional() })).optional(),
});
export type StatusUpdate = z.infer<typeof statusUpdate>;

export type ParsedChange = {
  phoneNumberId: string;
  profiles: Map<string, string>;
  messages: InboundMessage[];
  statuses: StatusUpdate[];
  /** Items that did not match the expected shape (counted, not stored). */
  skipped: number;
};

/** The message changes in a delivery. Other fields (account updates, template reviews) are ignored here. */
export function parseWebhook(body: unknown): { ok: true; changes: ParsedChange[] } | { ok: false } {
  const envelope = webhookEnvelope.safeParse(body);
  if (!envelope.success) return { ok: false };
  const changes: ParsedChange[] = [];
  for (const entry of envelope.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const value = changeValue.safeParse(change.value);
      if (!value.success) return { ok: false };
      let skipped = 0;
      const messages: InboundMessage[] = [];
      for (const item of value.data.messages ?? []) {
        const parsed = inboundMessage.safeParse(item);
        if (parsed.success) messages.push(parsed.data);
        else skipped++;
      }
      const statuses: StatusUpdate[] = [];
      for (const item of value.data.statuses ?? []) {
        const parsed = statusUpdate.safeParse(item);
        if (parsed.success) statuses.push(parsed.data);
        else skipped++;
      }
      changes.push({
        phoneNumberId: value.data.metadata.phone_number_id,
        profiles: new Map((value.data.contacts ?? []).filter((c) => c.profile).map((c) => [c.wa_id, c.profile!.name])),
        messages,
        statuses,
        skipped,
      });
    }
  }
  return { ok: true, changes };
}

/** Meta's status words, mapped without inventing anything: unknown words are ignored. */
export function mapStatus(word: string): DeliveryStatus | null {
  switch (word) {
    case "sent":
      return "SENT";
    case "delivered":
      return "DELIVERED";
    case "read":
      return "READ";
    case "failed":
      return "FAILED";
    default:
      return null;
  }
}

const RANK: Record<DeliveryStatus, number> = {
  QUEUED: 0,
  PROCESSING: 1,
  ACCEPTED: 2,
  SENT: 3,
  DELIVERED: 4,
  READ: 5,
  FAILED: 6,
  REJECTED: 6,
  CANCELLED: 6,
};

/**
 * Whether a reported status may replace the current one. Statuses only move forward, so a
 * late "sent" never overwrites "read". A failure counts only before the message was delivered,
 * and nothing replaces a final failure.
 */
export function advances(current: DeliveryStatus, next: DeliveryStatus): boolean {
  if (current === "FAILED" || current === "REJECTED" || current === "CANCELLED") return false;
  if (next === "FAILED") return RANK[current] < RANK.DELIVERED;
  return RANK[next] > RANK[current];
}

/** The statuses `next` may replace: for conditional updates, so a slower writer never moves a status back. */
export function replaceableBy(next: DeliveryStatus): DeliveryStatus[] {
  return (Object.keys(RANK) as DeliveryStatus[]).filter((current) => advances(current, next));
}
