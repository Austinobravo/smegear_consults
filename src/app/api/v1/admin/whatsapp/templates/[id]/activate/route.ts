import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateIdParams } from "@/modules/whatsapp/contracts";
import { templateError } from "@/modules/whatsapp/http";
import { activateTemplate } from "@/modules/whatsapp/templates.service";

/** Makes an approved template the one sent for its purpose. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings", params: templateIdParams }, async ({ requestId, actor, meta, params }) => {
  const result = await activateTemplate({ adminId: actor.adminId }, params.id, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, result.template, { message: "Now in use." });
});
