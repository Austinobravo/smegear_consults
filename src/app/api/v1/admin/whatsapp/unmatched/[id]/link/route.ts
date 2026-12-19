import { readJson } from "@/lib/api/body";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { scheduleOutboxDelivery } from "@/modules/notifications/outbox";
import { linkUnmatched } from "@/modules/whatsapp/admin.service";
import { linkUnmatchedBody, whatsappMessageParams } from "@/modules/whatsapp/contracts";

/**
 * Files an unmatched message under an application's conversation. The sender gains no access
 * to anything. Needs conversations.read_all and conversations.reply. Audited.
 */
export const POST = defineRoute({ auth: ["admin"], permission: "conversations.read_all", params: whatsappMessageParams }, async ({ request, requestId, actor, meta, params }) => {
  if (!actor.permissions.has("conversations.reply")) throw new ApiError(403, "FORBIDDEN", "You do not have permission to do that.");
  const body = await readJson(request, linkUnmatchedBody);
  const result = await linkUnmatched(actor.adminId, params.id, body.reference, { meta, requestId });
  if (!result.ok) {
    if (result.reason === "application_not_found") throw new ApiError(422, "VALIDATION_FAILED", "Check the reference.", { errors: [{ path: "reference", message: "No application has this reference." }] });
    throw notFound();
  }
  await scheduleOutboxDelivery();
  return success(requestId, { conversationId: result.conversationId }, { message: "Filed under the application." });
});
