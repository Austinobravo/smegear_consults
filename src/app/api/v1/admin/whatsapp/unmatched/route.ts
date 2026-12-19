import { readQuery } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { listUnmatched } from "@/modules/whatsapp/admin.service";
import { unmatchedQuery } from "@/modules/whatsapp/contracts";

/** Incoming WhatsApp messages that could not be matched to an application (conversations.read_all). */
export const GET = defineRoute({ auth: ["admin"], permission: "conversations.read_all" }, async ({ request, requestId }) => {
  const query = readQuery(request, unmatchedQuery);
  const result = await listUnmatched(query);
  return success(requestId, result.items, { meta: result.meta });
});
