import "server-only";

import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import type { StoredEvent } from "@/modules/events/events.service";
import { loadRules } from "@/modules/notifications/settings.service";

import { isConnected } from "./contacts.service";
import { queueTemplateMessage } from "./outbox.service";
import { isTemplatePurpose } from "./template-rules";

/**
 * WhatsApp copies of applicant updates, driven by domain events (after the change committed,
 * never inside its transaction). Sent only when WhatsApp is on, the rule for the event is on,
 * and the applicant applied on smegear.com with an account and connected WhatsApp to it.
 * Partner applicants never get WhatsApp from us: the partner talks to them. One message per
 * event, however often the event is handled.
 */

/** The rule (and template purpose) an application event maps to; null when it has none. */
export function whatsappPurposeFor(event: StoredEvent): string | null {
  switch (event.type) {
    case "application.submitted": {
      const payload = event.payload as StoredEvent<"application.submitted">["payload"];
      return payload.channel === "customer" ? "application.submitted" : null;
    }
    case "application.resubmitted":
      return "application.resubmitted";
    case "application.status_changed": {
      const payload = event.payload as StoredEvent<"application.status_changed">["payload"];
      return `application.${payload.to.toLowerCase()}`;
    }
    default:
      return null;
  }
}

/** Queues the template for an applicant update, when every condition holds. */
export async function notifyApplicantOnWhatsApp(event: StoredEvent, purpose: string | null = whatsappPurposeFor(event), dedupeKey = `${event.id}:whatsapp`): Promise<boolean> {
  if (!purpose || !isTemplatePurpose(purpose) || !event.applicationId) return false;
  if (!checkWhatsAppConfig(getEnv()).ready) return false;
  const db = getDb();
  if (!(await loadRules(db)).allows(purpose, "APPLICANT", "WHATSAPP")) return false;
  const app = await db.registrationApplication.findUnique({
    where: { id: event.applicationId },
    select: {
      id: true,
      reference: true,
      apiClientId: true,
      deletedAt: true,
      service: { select: { name: true } },
      applicant: { select: { fullName: true, deletedAt: true, whatsAppContact: { select: { id: true, userId: true, verifiedAt: true, optedOutAt: true } } } },
    },
  });
  if (!app || app.deletedAt || app.apiClientId || !app.applicant || app.applicant.deletedAt) return false;
  const contact = app.applicant.whatsAppContact;
  if (!contact || !isConnected(contact)) return false;
  await queueTemplateMessage(db, {
    contactId: contact.id,
    applicationId: app.id,
    purpose,
    values: { customerName: app.applicant.fullName || "there", serviceName: app.service.name, applicationReference: app.reference },
    dedupeKey,
  });
  return true;
}
