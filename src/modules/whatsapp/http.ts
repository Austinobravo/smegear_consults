import "server-only";

import { ApiError, notFound, validationFailed } from "@/lib/api/errors";

import type { TemplateFailure } from "./templates.service";

/** Maps template failures to API errors. */
export function templateError(result: TemplateFailure): ApiError {
  switch (result.reason) {
    case "invalid":
      return validationFailed(result.errors);
    case "not_found":
      return notFound();
    case "name_taken":
      return validationFailed([{ path: "name", message: "A template with this name and language already exists." }]);
    case "not_editable":
      return new ApiError(409, "NOT_EDITABLE", "Only drafts and rejected templates can be changed. Create a new template instead.");
    case "not_submittable":
      return new ApiError(409, "NOT_SUBMITTABLE", "Only drafts can be submitted.");
    case "not_approved":
      return new ApiError(409, "NOT_APPROVED", "Only templates Meta approved can be used.");
    case "not_configured":
      return new ApiError(503, "WHATSAPP_UNAVAILABLE", "WhatsApp is not switched on or not fully configured.");
    case "provider":
      return new ApiError(502, "PROVIDER_ERROR", `WhatsApp refused the request (${result.code}).`);
  }
}
