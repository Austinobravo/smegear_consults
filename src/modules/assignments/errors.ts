import { ApiError } from "@/lib/api/errors";

import type { AssignFailure } from "./assignment.service";

/** Maps an assignment failure to its API error. */
export function assignmentError(failure: AssignFailure): ApiError {
  switch (failure.reason) {
    case "not_found":
      return new ApiError(404, "NOT_FOUND", "Not found.");
    case "closed":
      return new ApiError(409, "INVALID_STATUS", "Completed, rejected and cancelled applications cannot be reassigned.");
    case "not_assignable":
      return new ApiError(422, "VALIDATION_FAILED", "Check the staff member.", {
        errors: [{ path: "adminId", message: "Choose an active staff member who can open applications." }],
      });
    case "conflict":
      return new ApiError(409, "CONFLICT", "Someone else changed the assignment just now. Reload and try again.");
  }
}
