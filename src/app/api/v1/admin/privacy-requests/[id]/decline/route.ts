import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { noContent } from "@/lib/http/responses";
import { privacyError } from "@/modules/privacy/api-errors";
import { declineDeletionBody, privacyRequestIdParams } from "@/modules/privacy/contracts";
import { declineDeletion } from "@/modules/privacy/privacy.service";

/** Declines the request with a reason the customer is emailed (for example a legal hold). Audited. */
export const POST = defineRoute(
  { auth: ["admin"], permission: "privacy.manage", params: privacyRequestIdParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, declineDeletionBody);
    const result = await declineDeletion(actor, params.id, { reason: body.reason, meta, httpRequestId: requestId });
    if (!result.ok) throw privacyError(result.reason);
    return noContent(requestId);
  },
);
