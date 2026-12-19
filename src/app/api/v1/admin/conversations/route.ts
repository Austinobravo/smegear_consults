import { readQuery } from "@/lib/api/body";
import { pageMeta } from "@/lib/api/pagination";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { inboxQuery } from "@/modules/conversations/contracts";
import { listInbox } from "@/modules/conversations/messaging.service";

/**
 * The staff inbox: conversations you can see (assigned to you, or all of them with
 * conversations.read_all), filtered by tab and searchable by reference, name or email.
 */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read" }, async ({ request, requestId, actor }) => {
  const query = readQuery(request, inboxQuery);
  const result = await listInbox({ adminId: actor.adminId, permissions: actor.permissions }, query);
  return success(requestId, result.items, { meta: pageMeta(query.page, query.pageSize, result.total) });
});
