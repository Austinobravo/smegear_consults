import { ApiError } from "@/lib/api/errors";

import type { Failure } from "./applications.service";

/** Maps a registration service failure to the API error it is reported as. */
export function registrationError(failure: Failure): ApiError {
  switch (failure.reason) {
    case "not_found":
      return new ApiError(404, "NOT_FOUND", "Not found.");
    case "service_unavailable":
      return new ApiError(409, "SERVICE_UNAVAILABLE", "This service is not accepting applications at the moment.");
    case "duplicate_external_reference":
      return new ApiError(409, "DUPLICATE_EXTERNAL_REFERENCE", "An application with this externalReference already exists.");
    case "invalid_status":
      return new ApiError(409, "INVALID_STATUS_TRANSITION", "The application's status does not allow this.");
    case "conflict":
      return new ApiError(409, "VERSION_CONFLICT", "The application changed since you loaded it. Reload and try again.");
    case "too_large":
      return new ApiError(413, "PAYLOAD_TOO_LARGE", "The draft is too large.");
    case "invalid_draft":
      return new ApiError(422, "VALIDATION_FAILED", "The draft data is not in the expected shape.", {
        errors: [{ path: "data", message: "Send an object of answers keyed by field." }],
      });
    case "invalid":
      return new ApiError(422, "VALIDATION_FAILED", "Validation failed", { errors: failure.issues ?? [] });
    case "email_not_verified":
      return new ApiError(403, "EMAIL_NOT_VERIFIED", "Confirm your email address before submitting. We sent you a link when you signed up.");
    case "unknown_customer":
      return new ApiError(422, "VALIDATION_FAILED", "Validation failed", {
        errors: [{ path: "customerId", message: "No customer account has this id." }],
      });
    case "invalid_uploads":
      return new ApiError(422, "INVALID_UPLOADS", "Some files cannot be attached.", { errors: failure.issues ?? [] });
  }
}
