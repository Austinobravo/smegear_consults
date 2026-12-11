import { ApiError, notFound, validationFailed } from "@/lib/api/errors";

import type { StaffFailure } from "./staff-management.service";

/** Maps a staff-management failure to the API error it is reported as. */
export function staffError(reason: StaffFailure): ApiError {
  switch (reason) {
    case "not_found":
      return notFound();
    case "email_taken":
      return validationFailed([{ path: "email", message: "A staff account with this email already exists." }]);
    case "unknown_role":
      return validationFailed([{ path: "roleKey", message: "This role does not exist." }]);
    case "self":
      return new ApiError(403, "SELF_CHANGE_NOT_ALLOWED", "Ask another administrator to change your own account.");
    case "escalation":
      return new ApiError(403, "PERMISSION_ESCALATION", "You cannot give permissions you do not have yourself.");
    case "last_manager":
      return new ApiError(409, "LAST_STAFF_MANAGER", "At least one active account must be able to manage staff.");
  }
}
