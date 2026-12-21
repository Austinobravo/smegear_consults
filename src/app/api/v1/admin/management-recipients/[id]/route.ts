import { readJson } from "@/lib/api/body";
import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams, updateRecipientBody } from "@/modules/management/contracts";
import { managementError } from "@/modules/management/http";
import { removeRecipient, updateRecipient } from "@/modules/management/recipients.service";

/** Changes a recipient. A new number must be confirmed again (a new code is returned). Audited. */
export const PATCH = defineRoute({ auth: ["admin"], permission: "management.alerts", params: idParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, updateRecipientBody);
  const result = await updateRecipient({ adminId: actor.adminId }, params.id, body, { meta, requestId });
  if (!result.ok) throw managementError(result);
  return success(requestId, { recipient: result.recipient, code: result.code }, { message: "Recipient saved." });
});

/** Removes a recipient. Audited. */
export const DELETE = defineRoute({ auth: ["admin"], permission: "management.alerts", params: idParams }, async ({ requestId, actor, meta, params }) => {
  if (!(await removeRecipient({ adminId: actor.adminId }, params.id, { meta, requestId }))) throw notFound();
  return success(requestId, { removed: true }, { message: "Recipient removed." });
});
