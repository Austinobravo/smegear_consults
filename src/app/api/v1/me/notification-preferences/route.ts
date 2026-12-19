import { readJson } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { preferencesBody } from "@/modules/notifications/settings-contracts";
import { getPreferences, setPreferences } from "@/modules/notifications/settings.service";

/** The signed-in customer's optional emails. Status updates are service emails and always sent. */
export const GET = defineRoute({ auth: ["customer"] }, async ({ requestId, actor }) => {
  return success(requestId, await getPreferences({ userId: actor.userId }));
});

export const PUT = defineRoute({ auth: ["customer"] }, async ({ request, requestId, actor }) => {
  const body = await readJson(request, preferencesBody);
  const result = await setPreferences({ userId: actor.userId }, body.changes);
  if (!result.ok) throw new ApiError(422, "VALIDATION_FAILED", "Check your choices.", { errors: [{ path: `changes.${result.index}.topic`, message: "Unknown topic." }] });
  return success(requestId, await getPreferences({ userId: actor.userId }), { message: "Saved." });
});
