import type { FieldError } from "@/lib/http/responses";

/** An expected failure with a stable code; thrown inside API handlers and turned into the error envelope. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly options: { errors?: FieldError[]; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");
export const forbidden = (message = "You do not have permission to do that.") => new ApiError(403, "FORBIDDEN", message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const validationFailed = (errors: FieldError[], message = "Validation failed") =>
  new ApiError(422, "VALIDATION_FAILED", message, { errors });
