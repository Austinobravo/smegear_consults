import "server-only";

import { ApiError, notFound, validationFailed } from "@/lib/api/errors";

import type { EscalationFailure } from "./alerts.service";
import type { RecipientFailure } from "./recipients.service";

/** Maps management failures to API errors. */
export function managementError(result: RecipientFailure | EscalationFailure | { ok: false; reason: "no_phone" }): ApiError {
  switch (result.reason) {
    case "not_found":
      return notFound();
    case "invalid_phone":
      return validationFailed([{ path: "phone", message: "Enter a valid phone number, e.g. 0803 123 4567 or +234 803 123 4567." }]);
    case "no_channel":
      return validationFailed([{ path: "email", message: "Give a WhatsApp number, an email address, or both." }]);
    case "phone_taken":
      return new ApiError(409, "PHONE_TAKEN", "That number is already a management recipient.");
    case "no_phone":
      return new ApiError(409, "NO_PHONE", "This recipient has no WhatsApp number.");
    case "sensitive":
      return validationFailed([{ path: "reason", message: "Leave out identity, account and phone numbers: management messages go to WhatsApp and email." }]);
    case "forbidden":
      return new ApiError(403, "FORBIDDEN", "Approving escalations needs permission to approve management messages.");
    case "decided":
      return new ApiError(409, "ALREADY_DECIDED", "Someone has already decided on this escalation.");
    case "own":
      return new ApiError(403, "OWN_ESCALATION", "Someone else must approve an escalation you wrote.");
  }
}
