import { readJson, readQuery } from "@/lib/api/body";
import { validationFailed } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { policiesQuery, updatePoliciesBody } from "@/modules/follow-ups/contracts";
import { reassessOpenKinds } from "@/modules/follow-ups/engine";
import type { PolicyChange } from "@/modules/follow-ups/settings.service";
import { listPolicies, updatePolicies } from "@/modules/follow-ups/settings.service";

/** Follow-up timings for all services, or as they apply to one (followups.settings). */
export const GET = defineRoute({ auth: ["admin"], permission: "followups.settings" }, async ({ request, requestId }) => {
  const query = readQuery(request, policiesQuery);
  return success(requestId, await listPolicies(query.serviceId ?? null));
});

/** Changes timings for all services (serviceId null) or one service. Audited. */
export const PUT = defineRoute({ auth: ["admin"], permission: "followups.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, updatePoliciesBody);
  const result = await updatePolicies({ adminId: actor.adminId }, { serviceId: body.serviceId, changes: body.changes as PolicyChange[] }, { meta, requestId });
  if (!result.ok) throw validationFailed([{ path: "serviceId", message: "Unknown service." }]);
  // A kind switched off (or reset, which may switch it off) closes its open follow-ups now.
  if (result.changed) await reassessOpenKinds(body.changes.filter((c) => c.enabled === false || c.reset).map((c) => c.kind as PolicyChange["kind"]), body.serviceId);
  return success(requestId, await listPolicies(body.serviceId), { message: result.changed ? "Timings saved." : "Nothing to change." });
});
