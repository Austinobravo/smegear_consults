import "server-only";

import type { ApplicationStatus, Prisma } from "@/generated/prisma/client";
import { type ApplicationEvent, queueApplicationEmails } from "@/modules/notifications/application-emails";

import { type EventActor, publishEvent } from "./events.service";
import { WAITING_ON_BY_STATUS } from "./waiting-on";

/**
 * Everything that follows an application status change, inside its transaction:
 * the applicant's emails and notice (unchanged), whose move it now is, and the
 * domain event that staff notices (and later WhatsApp and follow-ups) are driven by.
 */
export async function recordApplicationEvent(
  tx: Prisma.TransactionClient,
  input: {
    applicationId: string;
    reference: string;
    /** The status-history row: makes emails and the event unique. */
    historyId: string;
    from: ApplicationStatus;
    event: ApplicationEvent;
    actor: EventActor;
    correlationId?: string | null;
  },
): Promise<void> {
  const { applicationId, event } = input;
  await queueApplicationEmails(tx, applicationId, input.historyId, event);

  const to: ApplicationStatus | null =
    event.kind === "submitted" ? (event.resubmitted ? "RESUBMITTED" : "SUBMITTED") : event.kind === "status" ? event.status : null;
  if (!to) return;

  // The clock restarts only when it becomes someone else's move.
  const waitingOn = WAITING_ON_BY_STATUS[to];
  await tx.registrationApplication.updateMany({
    where: { id: applicationId, waitingOn: { not: waitingOn } },
    data: { waitingOn, waitingOnSince: waitingOn === "NONE" ? null : new Date() },
  });

  const common = { key: `history:${input.historyId}`, applicationId, actor: input.actor, correlationId: input.correlationId };
  if (event.kind === "submitted") {
    await publishEvent(tx, {
      ...common,
      type: event.resubmitted ? "application.resubmitted" : "application.submitted",
      payload: { reference: input.reference, channel: event.channel },
    });
  } else {
    await publishEvent(tx, { ...common, type: "application.status_changed", payload: { reference: input.reference, from: input.from, to } });
  }
}
