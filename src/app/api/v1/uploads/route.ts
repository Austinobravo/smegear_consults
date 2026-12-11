import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { readUploadForm, uploadError } from "@/modules/uploads/http";
import { stageUpload } from "@/modules/uploads/uploads.service";

/**
 * Uploads one file and stages it. Prefer POST /registrations/{id}/documents,
 * which ties the file to the draft; this endpoint also accepts files before an
 * application exists (for a one-step POST /registrations).
 */
export const POST = defineRoute(
  { auth: ["customer", "apiClient"], scope: "UPLOADS_WRITE" },
  async ({ request, requestId, actor, meta }) => {
    const form = await readUploadForm(request, { allowApplicationId: true });
    const result = await stageUpload(registrationActor(actor), { ...form, meta });
    if (!result.ok) throw uploadError(result);
    return success(requestId, { ...result.upload, expiresAt: result.upload.expiresAt.toISOString() }, { status: 201, message: "File uploaded." });
  },
);
