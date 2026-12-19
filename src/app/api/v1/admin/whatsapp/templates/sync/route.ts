import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateError } from "@/modules/whatsapp/http";
import { syncTemplates } from "@/modules/whatsapp/templates.service";

/** Fetches Meta's review results. The first approved template for a purpose goes into use. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ requestId, actor, meta }) => {
  const result = await syncTemplates({ adminId: actor.adminId }, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, { updated: result.updated }, { message: result.updated === 0 ? "Nothing changed." : "Templates updated." });
});
