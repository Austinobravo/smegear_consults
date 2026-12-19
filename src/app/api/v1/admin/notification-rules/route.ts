import { readJson } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { notificationRulesBody } from "@/modules/notifications/settings-contracts";
import { listRules, updateRules } from "@/modules/notifications/settings.service";

/** Which events email applicants and the team mailbox (notifications.settings). */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ requestId }) => {
  return success(requestId, await listRules());
});

/** Turns rules on or off. Essential service emails are locked on (422). Audited. */
export const PUT = defineRoute({ auth: ["admin"], permission: "notifications.settings" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, notificationRulesBody);
  const result = await updateRules({ adminId: actor.adminId }, body.changes, { meta, requestId });
  if (!result.ok) {
    const message = result.reason === "locked_rule" ? "This email is essential and always sent." : "There is no such notification rule.";
    throw new ApiError(422, "VALIDATION_FAILED", "Check the rules and try again.", { errors: [{ path: `changes.${result.index}`, message }] });
  }
  return success(requestId, await listRules(), { message: result.changed === 0 ? "No change." : "Notification settings saved." });
});
