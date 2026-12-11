import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { privacyError } from "@/modules/privacy/api-errors";
import { completeDeletionBody, privacyRequestIdParams } from "@/modules/privacy/contracts";
import { completeDeletion } from "@/modules/privacy/privacy.service";

/** Erases the customer's account and drafts, keeps closed applications for the legal period, and emails them. Audited. */
export const POST = defineRoute(
  { auth: ["admin"], permission: "privacy.manage", params: privacyRequestIdParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, completeDeletionBody);
    const result = await completeDeletion(actor, params.id, { notes: body.notes, meta, httpRequestId: requestId });
    if (!result.ok) throw privacyError(result.reason);
    return success(requestId, { erasedDrafts: result.erasedDrafts, keptApplications: result.keptApplications }, { message: "Account deleted." });
  },
);
