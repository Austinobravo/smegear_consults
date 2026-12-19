import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listCustomerNotices } from "@/modules/notifications/customer-notices";
import { noticesQuery } from "@/modules/notifications/settings-contracts";

/** The signed-in customer's notices, newest first. `meta.unread` is the unread total. */
export const GET = defineRoute({ auth: ["customer"] }, async ({ request, requestId, actor }) => {
  const query = readQuery(request, noticesQuery);
  const result = await listCustomerNotices(actor.userId, query);
  return success(requestId, result.notices, { meta: { ...result.meta, unread: result.unread } });
});
