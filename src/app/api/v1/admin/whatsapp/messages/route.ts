import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { deliveriesQuery } from "@/modules/whatsapp/contracts";
import { listWhatsAppDeliveries } from "@/modules/whatsapp/outbox.service";

/** Outgoing WhatsApp messages and their delivery status, newest first (notifications.manage). Numbers are masked. */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.manage" }, async ({ request, requestId }) => {
  const query = readQuery(request, deliveriesQuery);
  const result = await listWhatsAppDeliveries(query);
  return success(requestId, result.items, { meta: { ...result.meta, counts: result.counts } });
});
