import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { decideEscalation } from "@/modules/management/alerts.service";
import { decideAlertBody, idParams } from "@/modules/management/contracts";
import { managementError } from "@/modules/management/http";

/** Approves a staff escalation and sends it to management. Not your own. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "management.approve", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, decideAlertBody);
  const result = await decideEscalation({ ...actor, meta, requestId }, params.id, "approve", body.note);
  if (!result.ok) throw managementError(result);
  return success(requestId, { status: result.status }, { message: "Approved and sent." });
});
