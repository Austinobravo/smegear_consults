import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { createRecipientBody } from "@/modules/management/contracts";
import { managementError } from "@/modules/management/http";
import { createRecipient, listRecipients } from "@/modules/management/recipients.service";

/** Who receives management alerts and summaries (management.alerts). Numbers are masked. */
export const GET = defineRoute({ auth: ["admin"], permission: "management.alerts" }, async ({ requestId }) => success(requestId, await listRecipients()));

/** Adds a recipient. With a WhatsApp number, returns the code to send from it. Audited. */
export const POST = defineRoute({ auth: ["admin"], permission: "management.alerts" }, async ({ request, requestId, actor, meta }) => {
  const body = await readJson(request, createRecipientBody);
  const result = await createRecipient({ adminId: actor.adminId }, body, { meta, requestId });
  if (!result.ok) throw managementError(result);
  return success(requestId, { recipient: result.recipient, code: result.code }, { status: 201, message: "Recipient added." });
});
