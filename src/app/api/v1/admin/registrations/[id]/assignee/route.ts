import { readJson } from "@/lib/api/body";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { assignApplication } from "@/modules/assignments/assignment.service";
import { assigneeBody } from "@/modules/assignments/contracts";
import { assignmentError } from "@/modules/assignments/errors";
import { idParams } from "@/modules/registrations/contracts";

/** Assigns an application to a staff member, or moves it to the unassigned queue (registrations.assign). */
export const PUT = defineRoute(
  { auth: ["admin"], permission: "registrations.assign", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, assigneeBody);
    const result = await assignApplication({ adminId: actor.adminId, meta, requestId }, { applicationId: params.id, adminId: body.adminId, note: body.note });
    if (!result.ok) throw assignmentError(result);
    const message = !result.changed ? "No change." : result.assignee ? `Assigned to ${result.assignee.fullName}.` : "Moved to the unassigned queue.";
    return success(requestId, { assignee: result.assignee, changed: result.changed }, { message });
  },
);
