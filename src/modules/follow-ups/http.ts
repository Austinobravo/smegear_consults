import "server-only";

import { ApiError, notFound, validationFailed } from "@/lib/api/errors";

import type { AuthorityFailure, TaskFailure } from "./tasks.service";

/** Maps follow-up failures to API errors. */
export function followUpError(result: TaskFailure | AuthorityFailure): ApiError {
  switch (result.reason) {
    case "not_found":
      return notFound();
    case "forbidden":
      return new ApiError(403, "FORBIDDEN", "Only its owner, or someone who manages follow-ups, can change this.");
    case "closed":
      return new ApiError(409, "FOLLOW_UP_CLOSED", "This follow-up is already closed.");
    case "not_manual":
      return new ApiError(409, "NOT_MANUAL", "Automatic follow-ups follow the application: reassign the application, or change its timing in follow-up settings.");
    case "not_assignable":
      return validationFailed([{ path: "assigneeId", message: "Choose an active staff member." }]);
    case "application_closed":
      return new ApiError(409, "APPLICATION_CLOSED", "Follow-ups can only be added to submitted applications that are still open.");
    case "invalid_status":
      return new ApiError(409, "INVALID_STATUS", "Only applications under review or approved can be filed with an agency.");
    case "not_waiting":
      return new ApiError(409, "NOT_WAITING", "This application is not waiting on an agency.");
  }
}
