import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateBody, templateIdParams } from "@/modules/whatsapp/contracts";
import { templateError } from "@/modules/whatsapp/http";
import { updateTemplate } from "@/modules/whatsapp/templates.service";

/** Changes a draft or rejected template (a rejected one becomes a draft again). Audited. */
export const PUT = defineRoute({ auth: ["admin"], permission: "notifications.settings", params: templateIdParams }, async ({ request, requestId, actor, meta, params }) => {
  const body = await readJson(request, templateBody);
  const result = await updateTemplate({ adminId: actor.adminId }, params.id, body, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, result.template, { message: "Draft saved." });
});
