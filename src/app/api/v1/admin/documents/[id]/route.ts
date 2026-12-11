import { readJson } from "@/lib/api/body";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { documentIdParam, documentReviewBody } from "@/modules/registrations/contracts";
import { reviewDocument } from "@/modules/registrations/review.service";

/** Records a document review: accepted, rejected, or back to pending (documents.review). */
export const PATCH = defineRoute({ auth: ["admin"], permission: "documents.review", params: documentIdParam }, async ({ request, requestId, actor, params, meta }) => {
  const body = await readJson(request, documentReviewBody);
  const result = await reviewDocument({ adminId: actor.adminId, meta, requestId }, params.id, body);
  if (!result.ok) {
    if (result.reason === "not_found") throw notFound();
    throw new ApiError(409, "DOCUMENT_SUPERSEDED", "This file was replaced by a newer one. Review the current file.");
  }
  return success(requestId, result.document, { message: "Review saved" });
});
