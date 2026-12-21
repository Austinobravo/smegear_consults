import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { requestEscalation } from "@/modules/management/alerts.service";
import { idParams, requestEscalationBody } from "@/modules/management/contracts";
import { managementError } from "@/modules/management/http";

/**
 * Asks management to look at an application. It waits for an approver (management.approve,
 * not you) before anything is sent to management's WhatsApp or email. Audited.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, requestEscalationBody);
  const result = await requestEscalation({ ...actor, meta, requestId }, params.id, body.reason);
  if (!result.ok) throw managementError(result);
  return success(requestId, { id: result.id, status: "PENDING_APPROVAL" as const }, { status: 201, message: "Sent for approval." });
});
