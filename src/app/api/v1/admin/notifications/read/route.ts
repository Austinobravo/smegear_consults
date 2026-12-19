import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { markNoticesReadBody } from "@/modules/assignments/contracts";
import { markStaffNoticesRead } from "@/modules/notifications/staff-notices";

/** Marks the signed-in staff member's own notices read: the ones given, or all. */
export const POST = defineRoute({ auth: ["admin"] }, async ({ request, requestId, actor }) => {
  const body = await readJson(request, markNoticesReadBody);
  const marked = await markStaffNoticesRead(actor.adminId, body.ids);
  return success(requestId, { marked }, { message: marked === 1 ? "1 notice marked read." : `${marked} notices marked read.` });
});
