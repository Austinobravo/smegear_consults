import { z } from "@/lib/zod";

import { paginationQuery } from "@/lib/api/pagination";

export const notificationRuleView = z
  .strictObject({
    event: z.string().meta({ description: "e.g. application.under_review" }),
    audience: z.enum(["APPLICANT", "TEAM_MAILBOX"]),
    channel: z.enum(["EMAIL", "WHATSAPP"]),
    label: z.string(),
    description: z.string(),
    locked: z.boolean().meta({ description: "Essential service email: always sent, cannot be turned off." }),
    defaultEnabled: z.boolean(),
    enabled: z.boolean(),
    changedAt: z.iso.datetime().nullable(),
    changedBy: z.string().nullable(),
  })
  .meta({ id: "NotificationRule" });

export const notificationRulesBody = z
  .strictObject({
    changes: z
      .array(
        z.strictObject({
          event: z.string().max(80),
          audience: z.enum(["APPLICANT", "TEAM_MAILBOX"]),
          channel: z.enum(["EMAIL", "WHATSAPP"]).default("EMAIL"),
          enabled: z.boolean(),
        }),
      )
      .min(1)
      .max(50),
  })
  .meta({ id: "UpdateNotificationRulesRequest" });

export const preferenceView = z
  .strictObject({ topic: z.string(), label: z.string(), description: z.string(), channel: z.enum(["EMAIL"]), enabled: z.boolean() })
  .meta({ id: "NotificationPreference" });

export const preferencesBody = z
  .strictObject({
    changes: z
      .array(z.strictObject({ topic: z.string().max(40), enabled: z.boolean() }))
      .min(1)
      .max(20),
  })
  .meta({ id: "UpdateNotificationPreferencesRequest" });

export const noticeView = z
  .strictObject({
    id: z.uuid(),
    applicationId: z.uuid().nullable(),
    type: z.string(),
    title: z.string(),
    body: z.string(),
    readAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Notice" });

export const noticesQuery = z.strictObject({
  ...paginationQuery,
  unread: z.enum(["true", "false"]).optional().transform((v) => v === "true").meta({ description: "`true` for unread notices only." }),
});

export const failedEventView = z
  .strictObject({
    id: z.uuid(),
    type: z.string(),
    status: z.enum(["FAILED", "DEAD"]).meta({ description: "FAILED is still retrying; DEAD was abandoned after six attempts." }),
    attempts: z.number().int(),
    lastError: z.string().nullable().meta({ description: "The error class only." }),
    nextAttemptAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    application: z.strictObject({ id: z.uuid(), reference: z.string() }).nullable(),
  })
  .meta({ id: "FailedEvent" });

export const eventIdParams = z.object({ id: z.uuid().meta({ description: "Event id." }) });
export const failedEventsQuery = z.strictObject({ ...paginationQuery });
