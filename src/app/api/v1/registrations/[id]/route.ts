import { readJson } from "@/lib/api/body";
import { forbidden, notFound } from "@/lib/api/errors";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { noContent, success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { softDeleteApplication, transitionApplication } from "@/modules/registrations/applications.service";
import { idParams, staffUpdateBody } from "@/modules/registrations/contracts";
import { type ApplicationScope, getApplication } from "@/modules/registrations/queries";

/** One application, with personal data masked: its owner, or staff with registrations.read. */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_READ", permission: "registrations.read", params: idParams },
  async ({ requestId, actor, params }) => {
    const scope: ApplicationScope = actor.kind === "admin" ? { kind: "staff" } : { kind: "owner", actor: registrationActor(actor) };
    const application = await getApplication(scope, params.id);
    if (!application) throw notFound();
    return success(requestId, application);
  },
);

const STAFF_ONLY = "Only SME GEAR staff can change or delete applications.";

/** Staff only (registrations.transition): moves the application to a new status. */
export const PATCH = defineRoute(
  { auth: ["customer", "apiClient", "admin"], permission: "registrations.transition", params: idParams },
  async ({ request, requestId, actor, params, meta }) => {
    if (actor.kind !== "admin") throw forbidden(STAFF_ONLY);
    const body = await readJson(request, staffUpdateBody);
    const result = await transitionApplication(
      { adminId: actor.adminId },
      {
        applicationId: params.id,
        version: body.version,
        to: body.status,
        reason: body.reason,
        internalNote: body.internalNote,
        corrections: body.corrections,
        registrationNumber: body.registrationNumber,
        meta,
        requestId,
      },
    );
    if (!result.ok) throw registrationError(result);
    return success(requestId, { version: result.version, status: result.status }, { message: "Status updated" });
  },
);

/** Staff only (registrations.delete): soft-deletes the application. */
export const DELETE = defineRoute(
  { auth: ["customer", "apiClient", "admin"], permission: "registrations.delete", params: idParams },
  async ({ requestId, actor, params, meta }) => {
    if (actor.kind !== "admin") throw forbidden(STAFF_ONLY);
    const result = await softDeleteApplication({ adminId: actor.adminId }, { applicationId: params.id, meta, requestId });
    if (!result.ok) throw registrationError(result);
    return noContent(requestId);
  },
);
