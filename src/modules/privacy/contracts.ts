import { z } from "@/lib/zod";

import { paginationQuery } from "@/lib/api/pagination";

const STATUSES = ["OPEN", "IN_PROGRESS", "COMPLETED", "REJECTED"] as const;
const reference = z.string().meta({ description: "Short request reference, e.g. DSR-1A2B3C4D." });

export const deletionRequestSchema = z
  .strictObject({
    id: z.uuid(),
    reference,
    status: z.enum(STATUSES),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    notes: z.string().nullable().meta({ description: "Our reply, once the request is closed." }),
  })
  .meta({ id: "DeletionRequest" });

export const privacyRequestsQuery = z.strictObject({ ...paginationQuery, status: z.enum(STATUSES).optional() });

export const privacyRequestSchema = z
  .strictObject({
    id: z.uuid(),
    reference,
    type: z.enum(["ACCESS", "RECTIFICATION", "DELETION"]),
    status: z.enum(STATUSES),
    email: z.string().meta({ description: "Where replies go. Replaced once the request is completed." }),
    customerName: z.string().nullable(),
    notes: z.string().nullable(),
    handledBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    applications: z.strictObject({
      active: z.number().int().meta({ description: "In progress: these must be finished or cancelled before deletion." }),
      drafts: z.number().int().meta({ description: "Erased on deletion." }),
      closed: z.number().int().meta({ description: "Kept for the legal retention period." }),
    }),
  })
  .meta({ id: "PrivacyRequest" });

export const privacyRequestIdParams = z.object({ id: z.uuid().meta({ description: "Privacy request id." }) });

export const completeDeletionBody = z
  .strictObject({ notes: z.string().trim().max(1000).optional().meta({ description: "Staff only." }) })
  .meta({ id: "CompleteDeletionRequest" });

export const completedDeletionSchema = z
  .strictObject({ erasedDrafts: z.number().int(), keptApplications: z.number().int() })
  .meta({ id: "CompletedDeletion" });

export const declineDeletionBody = z
  .strictObject({ reason: z.string().trim().min(10).max(1000).meta({ description: "Emailed to the customer. Never include identity or bank numbers." }) })
  .meta({ id: "DeclineDeletionRequest" });
