import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { siteConfig } from "@/config/site";
import { type ApplicationStatus, STATUS_META } from "@/registration-engine/status";

import { enqueueEmails, type OutboxEmail } from "./outbox";
import { loadRules } from "./settings.service";
import type { TemplateName } from "./templates";

type Tx = Prisma.TransactionClient;

export type ApplicationEvent =
  /** Submitted, or resubmitted after corrections. `channel` says who sent it. */
  | { kind: "submitted"; resubmitted: boolean; channel: "customer" | "partner" | "staff" }
  /** Any other status change; `reason` is the wording shown to the applicant. */
  | { kind: "status"; status: ApplicationStatus; reason?: string | null; registrationNumber?: string | null }
  /** Staff created the application on the applicant's behalf (also sent when staff submit it). */
  | { kind: "created_by_staff" };

/** Who hears about an application: its customer, the person a partner applied for, or the person staff applied for. */
async function recipient(tx: Tx, applicationId: string) {
  const app = await tx.registrationApplication.findUniqueOrThrow({
    where: { id: applicationId },
    select: {
      reference: true,
      onBehalfOfName: true,
      onBehalfOfEmail: true,
      service: { select: { name: true } },
      applicant: { select: { id: true, email: true, fullName: true, deletedAt: true } },
      guestApplicant: { select: { email: true, fullName: true } },
    },
  });
  const base = { reference: app.reference, serviceName: app.service.name };
  if (app.applicant) {
    return app.applicant.deletedAt
      ? { ...base, person: null }
      : { ...base, person: { email: app.applicant.email, name: app.applicant.fullName, audience: "account" as const, userId: app.applicant.id } };
  }
  if (app.guestApplicant) {
    return { ...base, person: { email: app.guestApplicant.email, name: app.guestApplicant.fullName, audience: "guest" as const, userId: null } };
  }
  if (app.onBehalfOfEmail) {
    return { ...base, person: { email: app.onBehalfOfEmail, name: app.onBehalfOfName ?? "", audience: "guest" as const, userId: null } };
  }
  return { ...base, person: null };
}

const STATUS_TEMPLATES: Partial<Record<ApplicationStatus, TemplateName>> = {
  ACTION_REQUIRED: "application.action_required",
  APPROVED: "application.approved",
  REJECTED: "application.rejected",
};

const STATUS_TITLES: Partial<Record<ApplicationStatus, string>> = {
  UNDER_REVIEW: "Your application is under review",
  ACTION_REQUIRED: "Action needed on your application",
  APPROVED: "Application approved",
  REJECTED: "Application not approved",
  COMPLETED: "Registration completed",
  CANCELLED: "Application cancelled",
};

/** The dashboard notice for an event: short, with no staff wording (that is shown on the application page). */
function notice(event: ApplicationEvent, reference: string, serviceName: string): { type: string; title: string; body: string } {
  const where = `${serviceName}, ${reference}`;
  switch (event.kind) {
    case "submitted":
      if (event.channel === "staff" && !event.resubmitted) {
        return { type: "application.created_by_staff", title: "We applied for you", body: `${where}: we will keep you updated.` };
      }
      return event.resubmitted
        ? { type: "application.resubmitted", title: "Corrections received", body: `${where}: we will review your changes shortly.` }
        : { type: "application.submitted", title: "Application received", body: `${where}: waiting for review.` };
    case "status":
      return {
        type: `application.${event.status.toLowerCase()}`,
        title: STATUS_TITLES[event.status] ?? `Status: ${STATUS_META[event.status].label}`,
        body: `${where}: ${STATUS_META[event.status].description}`,
      };
    case "created_by_staff":
      return { type: "application.created_by_staff", title: "We started an application for you", body: `${where}: we will keep you updated.` };
  }
}

/** The notification rule (see rules.ts) that governs an event's emails. */
function ruleEventFor(event: ApplicationEvent): string {
  switch (event.kind) {
    case "submitted":
      if (event.resubmitted) return "application.resubmitted";
      return event.channel === "staff" ? "application.created_by_staff" : "application.submitted";
    case "status":
      return `application.${event.status.toLowerCase()}`;
    case "created_by_staff":
      return "application.created_by_staff";
  }
}

/**
 * Queues the emails for an application event, inside the transaction that
 * records it. `eventId` (the status-history row, or the application for
 * creation) makes each email unique, so a retried transaction cannot queue it twice.
 */
export async function queueApplicationEmails(tx: Tx, applicationId: string, eventId: string, event: ApplicationEvent): Promise<void> {
  const { reference, serviceName, person } = await recipient(tx, applicationId);
  const rules = await loadRules(tx);
  const ruleEvent = ruleEventFor(event);
  const emails: OutboxEmail<TemplateName>[] = [];
  const toApplicant = <T extends TemplateName>(template: T, extra: object) => {
    if (!person || !rules.allows(ruleEvent, "APPLICANT")) return;
    emails.push({
      template,
      to: person.email,
      dedupeKey: `${eventId}:applicant`,
      payload: { name: person.name || "there", reference, serviceName, audience: person.audience, ...extra } as OutboxEmail<T>["payload"],
    });
  };

  switch (event.kind) {
    case "submitted":
      // Staff applying for someone tell them it was started for them; everyone else gets the receipt.
      if (event.channel === "staff" && !event.resubmitted) toApplicant("application.created_by_staff", {});
      else toApplicant("application.submitted", { resubmitted: event.resubmitted });
      // Every submission, whoever made it, counts as a new application for the team mailbox.
      if (siteConfig.contact.email && rules.allows(event.resubmitted ? "application.resubmitted" : "application.submitted", "TEAM_MAILBOX")) {
        emails.push({
          template: "staff.new_submission",
          to: siteConfig.contact.email,
          dedupeKey: `${eventId}:staff`,
          payload: { reference, serviceName, channel: event.channel, resubmitted: event.resubmitted },
        });
      }
      break;
    case "status": {
      const reason = event.reason?.trim() || undefined;
      const template = STATUS_TEMPLATES[event.status];
      if (template) toApplicant(template, { reason });
      else toApplicant("application.status_changed", { status: event.status, reason, ...(event.registrationNumber ? { registrationNumber: event.registrationNumber } : {}) });
      break;
    }
    case "created_by_staff":
      toApplicant("application.created_by_staff", {});
      break;
  }
  await enqueueEmails(tx, emails);
  // Account holders also see it on their dashboard.
  if (person?.userId) {
    await tx.notification.create({ data: { userId: person.userId, applicationId, ...notice(event, reference, serviceName) } });
  }
}
