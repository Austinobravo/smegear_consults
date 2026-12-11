import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { privacyRequestsQuery } from "@/modules/privacy/contracts";
import { listPrivacyRequests } from "@/modules/privacy/privacy.service";

/** Customers' data requests, newest first (privacy.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "privacy.manage" }, async ({ request, requestId }) => {
  const result = await listPrivacyRequests(readQuery(request, privacyRequestsQuery));
  return success(requestId, result.items, { meta: result.meta });
});
