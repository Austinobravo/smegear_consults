import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/registrations/contracts";
import { issueError } from "@/modules/registrations/issued-errors";
import { issueDocument } from "@/modules/registrations/issued.service";
import { readUploadForm } from "@/modules/uploads/http";

/**
 * Attaches a document SME GEAR issues (certificate, status report…) to an
 * approved or completed application (registrations.issue_documents). Multipart:
 * `file` and `documentType`. A new file of the same type replaces the current one.
 */
export const POST = defineRoute(
  { auth: ["admin"], permission: "registrations.issue_documents", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const form = await readUploadForm(request, { allowApplicationId: false });
    const result = await issueDocument(
      { adminId: actor.adminId },
      { applicationId: params.id, documentType: form.documentType, filename: form.filename, declaredType: form.declaredType, data: form.data, meta, requestId },
    );
    if (!result.ok) throw issueError(result);
    return success(requestId, result.document, { status: 201, message: result.replaced ? "Document replaced." : "Document attached." });
  },
);
