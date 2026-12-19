import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateIdParams } from "@/modules/whatsapp/contracts";
import { templateError } from "@/modules/whatsapp/http";
import { archiveTemplate } from "@/modules/whatsapp/templates.service";

/** Takes a template out of use. Kept, never deleted. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings", params: templateIdParams }, async ({ requestId, actor, meta, params }) => {
  const result = await archiveTemplate({ adminId: actor.adminId }, params.id, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, result.template, { message: "Archived." });
});
