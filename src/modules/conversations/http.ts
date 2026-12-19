import "server-only";

import type { z } from "@/lib/zod";

import { readJson, zodErrors } from "@/lib/api/body";
import { ApiError, validationFailed } from "@/lib/api/errors";
import { getEnv } from "@/lib/env";
import { MULTIPART_OVERHEAD_BYTES, readMultipart } from "@/lib/http/body";

import { MESSAGE_MAX_LENGTH } from "./cursor";
import type { MessageFile, MessagingFailure } from "./messaging.service";

const WHATSAPP_REASONS = {
  not_configured: "WhatsApp is not switched on.",
  not_connected: "The applicant has not connected WhatsApp to their account.",
  opted_out: "The applicant has turned WhatsApp messages off.",
  window_closed: "The applicant has not written on WhatsApp in the last 24 hours, so only the portal reply is possible. They get a WhatsApp alert to read it.",
} as const;

/** Maps messaging failures to API errors. */
export function messagingError(result: MessagingFailure): ApiError {
  switch (result.reason) {
    case "not_found":
      return new ApiError(404, "NOT_FOUND", "Not found.");
    case "forbidden":
      return new ApiError(403, "FORBIDDEN", "You do not have permission to do that.");
    case "draft":
      return new ApiError(409, "INVALID_STATUS", "Submit your application first. For questions before then, use the contact page.");
    case "no_customer":
      return new ApiError(409, "NO_CUSTOMER_CHANNEL", "This applicant cannot receive messages here. Add an internal note instead.");
    case "empty":
      return validationFailed([{ path: "body", message: "Write a message or attach a file." }]);
    case "too_long":
      return validationFailed([{ path: "body", message: `Keep messages under ${MESSAGE_MAX_LENGTH} characters.` }]);
    case "key_conflict":
      return new ApiError(409, "CONFLICT", "This client key was already used for a different message. Send a new key.");
    case "storage_unavailable":
      return new ApiError(503, "STORAGE_UNAVAILABLE", "File storage is not available right now. Send the message without the file, or try later.");
    case "storage_failed":
      return new ApiError(502, "STORAGE_FAILED", "We could not store the file. Please try again.");
    case "rate_limited":
      return new ApiError(429, "RATE_LIMITED", "Too many files. Please wait and try again.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
    case "invalid_file":
      return new ApiError(422, "INVALID_FILE", result.message, { errors: [{ path: "file", message: result.message }] });
    case "whatsapp_unavailable":
      return new ApiError(409, "WHATSAPP_UNAVAILABLE", WHATSAPP_REASONS[result.detail], { errors: [{ path: "whatsapp", message: WHATSAPP_REASONS[result.detail] }] });
    case "whatsapp_caption_too_long":
      return validationFailed([{ path: "body", message: "WhatsApp allows 1024 characters with a file. Shorten the message, or send the file separately." }]);
  }
}

/**
 * A message from the request: JSON, or multipart when it carries one file (`file`, with
 * the other fields as text). The body is checked in full by the service.
 */
export async function readMessageInput<S extends z.ZodType<{ body: string; clientKey?: string }>>(
  request: Request,
  { json, fields }: { json: S; fields: z.ZodType<z.output<S>> },
): Promise<z.output<S> & { file: MessageFile | null }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\b/i.test(contentType)) return { ...(await readJson(request, json)), file: null };

  const body = await readMultipart(request, getEnv().UPLOAD_MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES);
  if (!body.ok) throw new ApiError(body.status, body.code, body.message);
  const files = body.form.getAll("file");
  const text = Object.fromEntries([...body.form.entries()].filter(([key, value]) => key !== "file" && typeof value === "string"));
  const parsed = fields.safeParse(text);
  const errors = [
    ...(files.length <= 1 && files.every((f) => f instanceof File) ? [] : [{ path: "file", message: "Attach one file at a time." }]),
    ...(parsed.success ? [] : zodErrors(parsed.error)),
  ];
  if (errors.length > 0 || !parsed.success) throw validationFailed(errors);
  const upload = files[0] as File | undefined;
  return {
    ...parsed.data,
    file: upload && upload.size > 0 ? { filename: upload.name, declaredType: upload.type, data: new Uint8Array(await upload.arrayBuffer()) } : null,
  };
}
