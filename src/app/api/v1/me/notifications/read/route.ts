import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { markNoticesReadBody } from "@/modules/assignments/contracts";
import { markCustomerNoticesRead } from "@/modules/notifications/customer-notices";

/** Marks the given notices read, or all of them when `ids` is left out. Only the customer's own. */
export const POST = defineRoute({ auth: ["customer"] }, async ({ request, requestId, actor }) => {
  const body = await readJson(request, markNoticesReadBody);
  const marked = await markCustomerNoticesRead(actor.userId, body.ids);
  return success(requestId, { marked });
});
