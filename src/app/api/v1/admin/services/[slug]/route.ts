import { readJson } from "@/lib/api/body";
import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { recordAudit } from "@/modules/audit/audit.service";
import { serviceUpdateBody, slugParams } from "@/modules/services/contracts";
import { updateService } from "@/modules/services/services.service";

/** Switches a service on or off, or changes its display order. Audited. */
export const PATCH = defineRoute(
  { auth: ["admin"], permission: "services.manage", params: slugParams },
  async ({ request, requestId, actor, params, meta }) => {
    const body = await readJson(request, serviceUpdateBody);
    const service = await updateService(params.slug, body);
    if (!service) throw notFound();
    await recordAudit({
      actorType: "ADMIN",
      actorId: actor.adminId,
      action: "service.updated",
      entityType: "RegistrationService",
      entityId: params.slug,
      meta,
      requestId,
      metadata: body,
    });
    return success(requestId, service, { message: "Service updated" });
  },
);
