import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { recordAudit } from "@/modules/audit/audit.service";
import { assigneeFilter, exportQuery } from "@/modules/registrations/contracts";
import { EXPORT_LIMIT, exportApplications } from "@/modules/registrations/queries";
import { toCsv } from "@/modules/registrations/review.service";

/**
 * The applications matching the list filters as CSV (registrations.export), up
 * to 5,000 rows. No identity, tax or bank numbers are included. Audited.
 */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.export" }, async ({ request, requestId, actor, meta }) => {
  const query = readQuery(request, exportQuery);
  const { rows, truncated } = await exportApplications({
    ...query,
    createdFrom: query.createdFrom ? new Date(`${query.createdFrom}T00:00:00Z`) : undefined,
    createdTo: query.createdTo ? new Date(`${query.createdTo}T00:00:00Z`) : undefined,
    assignedAdminId: assigneeFilter(query.assignee, actor.adminId),
  });
  await recordAudit({
    actorType: "ADMIN",
    actorId: actor.adminId,
    action: "registration.exported",
    entityType: "RegistrationApplication",
    meta,
    requestId,
    metadata: { rows: rows.length, truncated, filters: { ...query, q: query.q ? "(search)" : undefined } },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="smegear-applications-${stamp}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Request-Id": requestId,
      "X-Export-Rows": String(rows.length),
      "X-Export-Truncated": truncated ? `true; limit=${EXPORT_LIMIT}` : "false",
    },
  });
});
