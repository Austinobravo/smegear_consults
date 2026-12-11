import "server-only";

import { siteConfig } from "@/config/site";
import { keyed } from "@/lib/crypto";
import { deliverNow } from "@/lib/mailer";
import { contactMessageEmail } from "@/lib/mailer/templates";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { getServiceBySlug } from "@/registration-engine/catalogue";

import type { ContactInput } from "./contact.schema";

export type ContactResult = { ok: true } | { ok: false; reason: "rate_limited" | "send_failed" };

/**
 * Emails a contact-form message to the business inbox, with the sender as
 * reply-to. Nothing is stored and the message is never logged. Bots that fill
 * the honeypot get the same success response, so they learn nothing.
 */
export async function sendContactMessage(input: ContactInput, meta: RequestMeta): Promise<ContactResult> {
  const limit = await consumeRateLimit(
    `contact:ip:${meta.ip ? keyed.hashIp(meta.ip) : "unknown"}`,
    RATE_LIMITS.contactIp,
  );
  if (!limit.allowed) return { ok: false, reason: "rate_limited" };
  if (input.website) return { ok: true };

  // Sent directly rather than through the outbox, so the visitor's message is never stored.
  const sent = await deliverNow(
    {
      to: siteConfig.contact.email,
      replyTo: input.email,
      ...contactMessageEmail({
        name: input.name,
        email: input.email,
        phone: input.phone,
        service: input.service ? getServiceBySlug(input.service)?.name : undefined,
        message: input.message,
      }),
    },
    { label: "contact message" },
  );
  return sent.ok ? { ok: true } : { ok: false, reason: "send_failed" };
}
