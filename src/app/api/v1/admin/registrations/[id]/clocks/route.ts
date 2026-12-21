import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { getDb } from "@/lib/db/client";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/follow-ups/contracts";
import { applicationClocks } from "@/modules/follow-ups/waiting";

/** How long the application has waited on our team, the applicant and agencies, separately. */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, params }) => {
  const exists = await getDb().registrationApplication.findFirst({ where: { id: params.id, deletedAt: null }, select: { id: true } });
  if (!exists) throw notFound();
  return success(requestId, await applicationClocks(params.id));
});
