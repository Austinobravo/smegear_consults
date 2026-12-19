import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateIdParams } from "@/modules/whatsapp/contracts";
import { templateError } from "@/modules/whatsapp/http";
import { submitTemplate } from "@/modules/whatsapp/templates.service";

/** Sends a draft to Meta for review. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings", params: templateIdParams }, async ({ requestId, actor, meta, params }) => {
  const result = await submitTemplate({ adminId: actor.adminId }, params.id, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, result.template, { message: "Sent to Meta for review." });
});
