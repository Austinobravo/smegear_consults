import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { whatsappOverview } from "@/modules/whatsapp/admin.service";

/** WhatsApp configuration (what is missing, never values), queue and webhook health (notifications.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.manage" }, async ({ requestId }) => {
  return success(requestId, await whatsappOverview());
});
