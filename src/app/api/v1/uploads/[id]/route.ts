import { ApiError } from "@/lib/api/errors";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { noContent } from "@/lib/http/responses";
import { uploadIdParams } from "@/modules/uploads/contracts";
import { uploadError } from "@/modules/uploads/http";
import { deleteUpload } from "@/modules/uploads/uploads.service";

/** Deletes one of the caller's staged files. Attached documents cannot be deleted. */
export const DELETE = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "UPLOADS_WRITE", permission: "registrations.create_on_behalf", params: uploadIdParams },
  async ({ requestId, actor, params }) => {
    const result = await deleteUpload(registrationActor(actor), params.id);
    if (!result.ok) {
      if (result.reason === "invalid_status") {
        throw new ApiError(409, "INVALID_STATUS", "This file is part of a submitted application and cannot be deleted.");
      }
      throw uploadError(result);
    }
    return noContent(requestId);
  },
);
