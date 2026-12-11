import { z } from "@/lib/zod";

import { paginationQuery } from "@/lib/api/pagination";

const EMAIL_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED", "DEAD"] as const;

export const emailsQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(EMAIL_STATUSES).optional(),
});

export const outboxEntrySchema = z
  .strictObject({
    id: z.uuid(),
    template: z.string(),
    to: z.string().meta({ description: "Masked recipient, e.g. a••••@example.com." }),
    status: z.enum(EMAIL_STATUSES),
    attempts: z.number().int(),
    lastError: z.string().nullable().meta({ description: "Error code and SMTP status only, e.g. `EAUTH 535`; never message text." }),
    nextAttemptAt: z.iso.datetime().nullable(),
    sentAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "OutboxEmail" });

export const mailStatusSchema = z
  .strictObject({
    transport: z.strictObject({
      ok: z.boolean(),
      mode: z.enum(["smtp", "file"]).nullable().meta({ description: "`file` means SMTP is not configured (development only)." }),
      error: z.string().nullable(),
    }),
    counts: z.record(z.enum(EMAIL_STATUSES), z.number().int()),
  })
  .meta({ id: "MailStatus" });

export const emailIdParams = z.object({ id: z.uuid().meta({ description: "Outbox email id." }) });

export const retriedEmailSchema = z.strictObject({ id: z.uuid(), status: z.literal("PENDING") }).meta({ id: "RetriedEmail" });
