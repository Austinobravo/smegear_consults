import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { dismissUnmatched } from "@/modules/whatsapp/admin.service";
import { whatsappMessageParams } from "@/modules/whatsapp/contracts";

/** Hides an unmatched message (spam, or nothing to act on); its text is deleted. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "conversations.read_all", params: whatsappMessageParams }, async ({ requestId, actor, meta, params }) => {
  if (!actor.permissions.has("conversations.reply")) throw new ApiError(403, "FORBIDDEN", "You do not have permission to do that.");
  if (!(await dismissUnmatched(actor.adminId, params.id, { meta, requestId }))) throw notFound();
  return success(requestId, { id: params.id }, { message: "Dismissed." });
});
