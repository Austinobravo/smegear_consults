import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listAuditLogs } from "@/modules/administration/admin-api.service";
import { auditQuery } from "@/modules/administration/contracts";

/** The audit log, newest first (staff with audit.read). */
export const GET = defineRoute({ auth: ["admin"], permission: "audit.read" }, async ({ request, requestId }) => {
  const query = readQuery(request, auditQuery);
  const result = await listAuditLogs({
    ...query,
    from: query.from ? new Date(`${query.from}T00:00:00Z`) : undefined,
    to: query.to ? new Date(`${query.to}T00:00:00Z`) : undefined,
  });
  return success(requestId, result.items, { meta: result.meta });
});
