import { readJson } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { preferencesBody } from "@/modules/notifications/settings-contracts";
import { getPreferences, setPreferences } from "@/modules/notifications/settings.service";

/** Your own choice of email copies of staff notices. In-app notices are always on. */
export const GET = defineRoute({ auth: ["admin"] }, async ({ requestId, actor }) => {
  return success(requestId, await getPreferences({ adminId: actor.adminId }));
});

export const PUT = defineRoute({ auth: ["admin"] }, async ({ request, requestId, actor }) => {
  const body = await readJson(request, preferencesBody);
  const result = await setPreferences({ adminId: actor.adminId }, body.changes);
  if (!result.ok) throw new ApiError(422, "VALIDATION_FAILED", "Check your choices.", { errors: [{ path: `changes.${result.index}.topic`, message: "Unknown topic." }] });
  return success(requestId, await getPreferences({ adminId: actor.adminId }), { message: "Saved." });
});
