import { defineRoute, registrationActor } from "@/lib/api/route";
import { formFileParams } from "@/modules/registrations/contracts";
import { uploadError } from "@/modules/uploads/http";
import { viewFormFile } from "@/modules/uploads/uploads.service";
import { ApiError } from "@/lib/api/errors";

/**
 * One file from an application's form, served inline from this origin so the
 * form can preview it: the applicant's own files, or (documents.read) any file
 * attached to the application. Views of attached files are audited.
 */
export const GET = defineRoute(
  { auth: ["customer", "admin"], permission: "documents.read", params: formFileParams },
  async ({ actor, params, meta }) => {
    const viewer = actor.kind === "admin" ? ({ kind: "staff", adminId: actor.adminId } as const) : ({ kind: "owner", actor: registrationActor(actor) } as const);
    const file = await viewFormFile(viewer, params.id, params.uploadId, meta);
    if (!file.ok) {
      if (file.reason === "storage_failed") throw new ApiError(502, "STORAGE_FAILED", "We could not load the file. Please try again.");
      throw uploadError(file);
    }
    const name = encodeURIComponent(file.filename);
    return new Response(file.body, {
      headers: {
        "Content-Type": file.mime,
        "Content-Disposition": `inline; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
        // Personal documents: kept only in this browser, briefly, so a form re-render does not fetch again.
        "Cache-Control": "private, max-age=300",
      },
    });
  },
);
