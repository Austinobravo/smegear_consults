import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/registrations/contracts";
import { readUploadForm, uploadError } from "@/modules/uploads/http";
import { stageUpload } from "@/modules/uploads/uploads.service";

/**
 * Staff (registrations.update): uploads a replacement file for a submitted
 * application, while amending its answers. The returned upload id replaces the
 * old file's id in the answers; it is attached when the amendment is saved, and
 * the old file is kept as superseded history.
 */
export const POST = defineRoute(
  { auth: ["admin"], permission: "registrations.update", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const form = await readUploadForm(request, { allowApplicationId: false });
    const result = await stageUpload(registrationActor(actor), { ...form, applicationId: params.id, meta, staffReplacement: true });
    if (!result.ok) throw uploadError(result);
    return success(requestId, { ...result.upload, expiresAt: result.upload.expiresAt.toISOString() }, { status: 201, message: "File uploaded." });
  },
);
