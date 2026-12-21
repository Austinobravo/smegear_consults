import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { escalationsQuery } from "@/modules/follow-ups/contracts";
import { listEscalations } from "@/modules/follow-ups/tasks.service";

/** Escalations of overdue work, open first by level (followups.manage). */
export const GET = defineRoute({ auth: ["admin"], permission: "followups.manage" }, async ({ request, requestId }) => {
  const result = await listEscalations(readQuery(request, escalationsQuery));
  return success(requestId, result.items, { meta: result.meta });
});
