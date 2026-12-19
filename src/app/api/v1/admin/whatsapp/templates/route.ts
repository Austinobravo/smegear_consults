import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { templateBody } from "@/modules/whatsapp/contracts";
import { templateError } from "@/modules/whatsapp/http";
import { createTemplate, listTemplates } from "@/modules/whatsapp/templates.service";

/** Every WhatsApp template, with its review status (notifications.settings). */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ requestId }) => {
  return success(requestId, await listTemplates());
});

/** A new draft. Submit it to Meta for review before it can be used. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, templateBody);
  const result = await createTemplate({ adminId: actor.adminId }, body, { meta, requestId });
  if (!result.ok) throw templateError(result);
  return success(requestId, result.template, { status: 201, message: "Draft saved." });
});
