import { z } from "@/lib/zod";

import { SERVICE_SLUGS } from "@/registration-engine/catalogue";

export const serviceSchema = z
  .strictObject({
    slug: z.enum(SERVICE_SLUGS),
    code: z.string().meta({ example: "COY" }),
    name: z.string(),
    agency: z.string().nullable(),
    summary: z.string(),
    idealFor: z.array(z.string()),
    requirements: z.array(z.strictObject({ title: z.string(), items: z.array(z.string()) })),
    isActive: z.boolean(),
    displayOrder: z.number().int(),
    definitionVersion: z.number().int(),
  })
  .meta({ id: "Service" });

export const serviceDetailSchema = serviceSchema
  .extend({
    definition: z
      .record(z.string(), z.unknown())
      .meta({ description: "The published form definition: steps, sections, fields, repeating groups, documents and conditions." }),
  })
  .meta({ id: "ServiceDetail" });

export const slugParams = z.object({ slug: z.enum(SERVICE_SLUGS) });

export const serviceUpdateBody = z
  .strictObject({
    isActive: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(1000).optional(),
  })
  .refine((v) => v.isActive !== undefined || v.displayOrder !== undefined, "Send isActive or displayOrder.")
  .meta({ id: "ServiceUpdateRequest" });
