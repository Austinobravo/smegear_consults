import { notFound } from "@/lib/api/errors";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams } from "@/modules/registrations/contracts";
import { type ApplicationScope, listHistory } from "@/modules/registrations/queries";

/** Status history. Staff also see internal notes. */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_READ", permission: "registrations.read", params: idParams },
  async ({ requestId, actor, params }) => {
    const scope: ApplicationScope = actor.kind === "admin" ? { kind: "staff" } : { kind: "owner", actor: registrationActor(actor) };
    const history = await listHistory(scope, params.id);
    if (!history) throw notFound();
    return success(requestId, history);
  },
);
