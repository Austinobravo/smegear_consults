import "server-only";

import { z } from "@/lib/zod";

import { zodErrors } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { getEnv } from "@/lib/env";
import { MULTIPART_OVERHEAD_BYTES, readMultipart } from "@/lib/http/body";

import type { LinkFailure, UploadFailure } from "./uploads.service";

/** Maps upload service failures to API errors. */
export function uploadError(result: UploadFailure | LinkFailure): ApiError {
  switch (result.reason) {
    case "storage_unavailable":
      return new ApiError(503, "STORAGE_UNAVAILABLE", "Document storage is not available right now.");
    case "storage_failed":
      return new ApiError(502, "STORAGE_FAILED", "We could not store the file. Please try again.");
    case "rate_limited":
      return new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait and try again.", {
        headers: { "Retry-After": String(result.retryAfterSeconds) },
      });
    case "too_many_staged":
      return new ApiError(409, "TOO_MANY_STAGED_UPLOADS", "You have too many files waiting to be submitted.");
    case "not_found":
      return new ApiError(404, "NOT_FOUND", "Not found.");
    case "forbidden":
      return new ApiError(403, "FORBIDDEN", "You do not have permission to do that.");
    case "invalid_status":
      return new ApiError(409, "INVALID_STATUS", "This application no longer accepts files.");
    case "invalid_document_type":
      return new ApiError(422, "VALIDATION_FAILED", "Check the document type.", {
        errors: [{ path: "documentType", message: "This document type is not part of the form." }],
      });
    case "invalid_file":
      return new ApiError(422, "INVALID_FILE", result.message, { errors: [{ path: "file", message: result.message }] });
  }
}

const uploadFields = z.strictObject({
  documentType: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "Choose a valid document type."),
  applicationId: z.uuid("Invalid application id.").optional(),
});

/** Reads the multipart upload form: one `file`, a `documentType` and an optional `applicationId`. */
export async function readUploadForm(request: Request, { allowApplicationId }: { allowApplicationId: boolean }) {
  const body = await readMultipart(request, getEnv().UPLOAD_MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES);
  if (!body.ok) throw new ApiError(body.status, body.code, body.message);

  const file = body.form.getAll("file");
  const text = Object.fromEntries([...body.form.entries()].filter(([key, value]) => key !== "file" && typeof value === "string"));
  const fields = (allowApplicationId ? uploadFields : uploadFields.omit({ applicationId: true })).safeParse(text);
  const errors = [
    ...(file.length === 1 && file[0] instanceof File ? [] : [{ path: "file", message: "Send exactly one file." }]),
    ...(fields.success ? [] : zodErrors(fields.error)),
  ];
  if (errors.length > 0 || !fields.success) throw new ApiError(422, "VALIDATION_FAILED", "Check the upload and try again.", { errors });
  const upload = file[0] as File;
  return {
    filename: upload.name,
    declaredType: upload.type,
    data: new Uint8Array(await upload.arrayBuffer()),
    documentType: fields.data.documentType,
    applicationId: "applicationId" in fields.data ? (fields.data.applicationId as string | undefined) : undefined,
  };
}
