import type { z } from "@/lib/zod";

import { readBody } from "@/lib/http/body";

import { ApiError, validationFailed } from "./errors";

/** JSON bodies are small: registration answers reference uploads by id, never inline files. */
export const MAX_JSON_BYTES = 512 * 1024;

export const zodErrors = (error: z.ZodError) =>
  error.issues.map((issue) => ({ path: issue.path.map(String).join(".") || "body", message: issue.message }));

/**
 * Reads and validates a JSON body. Every failure is a structured client error:
 * wrong content type 415, too large 413, empty 400, malformed JSON 400,
 * schema mismatch 422. Nothing here can surface as a 500.
 */
export async function readJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(contentType)) {
    // An empty POST with no content type is reported as a missing body, which is the more useful message.
    if (!request.body && !request.headers.get("content-length")) {
      throw new ApiError(400, "EMPTY_BODY", "Request body is required.");
    }
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Send the body as application/json.");
  }
  const body = await readBody(request, MAX_JSON_BYTES);
  if (!body.ok) throw new ApiError(body.status, body.code, body.message);

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body.bytes);
  } catch {
    throw new ApiError(400, "MALFORMED_JSON", "The request body is not valid UTF-8 JSON.");
  }
  if (!text.trim()) throw new ApiError(400, "EMPTY_BODY", "Request body is required.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "MALFORMED_JSON", "The request body is not valid JSON.");
  }
  const result = schema.safeParse(parsed);
  if (!result.success) throw validationFailed(zodErrors(result.error));
  return result.data;
}

/** Validates query parameters (repeated keys become arrays). */
export function readQuery<S extends z.ZodType>(request: Request, schema: S): z.output<S> {
  const params = new URL(request.url).searchParams;
  const raw: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    raw[key] = values.length > 1 ? values : values[0]!;
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw validationFailed(zodErrors(result.error), "Invalid query parameters");
  return result.data;
}
