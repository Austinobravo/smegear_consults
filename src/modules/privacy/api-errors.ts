import { ApiError, notFound } from "@/lib/api/errors";

import type { PrivacyFailure } from "./privacy.service";

export function privacyError(reason: PrivacyFailure): ApiError {
  switch (reason) {
    case "not_found":
      return notFound();
    case "already_closed":
      return new ApiError(409, "REQUEST_CLOSED", "This request has already been completed or declined.");
    case "active_applications":
      return new ApiError(409, "ACTIVE_APPLICATIONS", "The customer has applications in progress. Finish or cancel them first, or decline the request with a reason.");
  }
}
