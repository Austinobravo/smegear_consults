import { ApiError } from "@/lib/api/errors";

import type { IssueFailure } from "./issued.service";

/** Maps an issued-document failure to its API error. */
export function issueError(failure: IssueFailure | { ok: false; reason: "not_found" | "invalid_status" }): ApiError {
  switch (failure.reason) {
    case "not_found":
      return new ApiError(404, "NOT_FOUND", "Not found.");
    case "invalid_status":
      return new ApiError(409, "INVALID_STATUS", "Issued documents can be attached only to approved or completed applications.");
    case "invalid_document_type":
      return new ApiError(422, "VALIDATION_FAILED", "Check the document type.", {
        errors: [{ path: "documentType", message: "This service does not issue that type of document." }],
      });
    case "storage_unavailable":
      return new ApiError(503, "STORAGE_UNAVAILABLE", "Document storage is not available right now.");
    case "storage_failed":
      return new ApiError(502, "STORAGE_FAILED", "We could not store the file. Please try again.");
    case "rate_limited":
      return new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait and try again.", {
        headers: { "Retry-After": String(failure.retryAfterSeconds) },
      });
    case "invalid_file":
      return new ApiError(422, "INVALID_FILE", failure.message, { errors: [{ path: "file", message: failure.message }] });
  }
}
