import { z } from "@/lib/zod";

export const assigneeBody = z
  .strictObject({
    adminId: z.uuid().nullable().meta({ description: "The staff member to assign, or null to move it to the unassigned queue." }),
    note: z.string().trim().max(500).optional().meta({ description: "Why (staff only)." }),
  })
  .meta({ id: "AssignApplicationRequest" });

export const assigneeResponse = z
  .strictObject({
    assignee: z.strictObject({ id: z.uuid(), fullName: z.string() }).nullable(),
    changed: z.boolean().meta({ description: "False when it was already assigned that way." }),
  })
  .meta({ id: "AssignApplicationResponse" });

export const markNoticesReadBody = z
  .strictObject({
    ids: z.array(z.uuid()).min(1).max(100).optional().meta({ description: "The notices to mark read; leave out to mark all of them read." }),
  })
  .meta({ id: "MarkNoticesReadRequest" });

export const markNoticesReadResponse = z.strictObject({ marked: z.number().int() }).meta({ id: "MarkNoticesReadResponse" });
