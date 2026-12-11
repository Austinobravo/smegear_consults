import { z } from "@/lib/zod";

export const stagedUploadSchema = z
  .strictObject({
    id: z.uuid().meta({ description: "Reference this id in the form's file field." }),
    filename: z.string(),
    bytes: z.number().int(),
    mime: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    documentType: z.string(),
    applicationId: z.uuid().nullable(),
    expiresAt: z.iso.datetime().meta({ description: "Unattached files are deleted after this time." }),
  })
  .meta({ id: "StagedUpload" });

export const uploadIdParams = z.object({ id: z.uuid().meta({ description: "Upload id." }) });
export const documentIdParams = z.object({ id: z.uuid().meta({ description: "Document id." }) });

/** Documents the multipart body (validation happens in readUploadForm). */
export const uploadFormSchema = (withApplicationId: boolean) =>
  z.object({
    file: z.string().meta({ format: "binary", description: "PDF, JPG, PNG or WebP; at most 8 MB by default. The format is checked from the file's contents." }),
    documentType: z.string().meta({ description: "A documentType from the service definition, e.g. nin_slip.", example: "nin_slip" }),
    ...(withApplicationId ? { applicationId: z.uuid().optional().meta({ description: "The draft this file is for (recommended)." }) } : {}),
  });
