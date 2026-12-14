import { notFound } from "@/lib/api/errors";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { readQuery } from "@/lib/api/body";
import { documentsQuery, idParams } from "@/modules/registrations/contracts";
import { type ApplicationScope, listDocuments } from "@/modules/registrations/queries";
import { readUploadForm, uploadError } from "@/modules/uploads/http";
import { stageUpload } from "@/modules/uploads/uploads.service";

/**
 * Documents attached to the application, the applicant's and those SME GEAR
 * issued on completion (`source`): its owner, or staff with documents.read.
 */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_READ", permission: "documents.read", params: idParams },
  async ({ request, requestId, actor, params }) => {
    const query = readQuery(request, documentsQuery);
    const scope: ApplicationScope = actor.kind === "admin" ? { kind: "staff" } : { kind: "owner", actor: registrationActor(actor) };
    const documents = await listDocuments(scope, params.id, query);
    if (!documents) throw notFound();
    return success(requestId, documents);
  },
);

/**
 * Uploads one file for this draft (multipart: `file`, `documentType`). The
 * returned upload id goes into the draft's file field; the file is attached when
 * the application is submitted.
 */
export const POST = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "UPLOADS_WRITE", permission: "registrations.create_on_behalf", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const form = await readUploadForm(request, { allowApplicationId: false });
    const result = await stageUpload(registrationActor(actor), { ...form, applicationId: params.id, meta });
    if (!result.ok) throw uploadError(result);
    return success(requestId, { ...result.upload, expiresAt: result.upload.expiresAt.toISOString() }, { status: 201, message: "File uploaded." });
  },
);
