import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { emailsQuery } from "@/modules/notifications/contracts";
import { listOutbox } from "@/modules/notifications/outbox";

/** Notification emails and their delivery state, newest first (staff with notifications.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.manage" }, async ({ request, requestId }) => {
  const result = await listOutbox(readQuery(request, emailsQuery));
  return success(requestId, result.items, { meta: result.meta });
});
