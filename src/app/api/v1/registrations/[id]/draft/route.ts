import { readJson } from "@/lib/api/body";
import { defineRoute, registrationActor } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { registrationError } from "@/modules/registrations/api-errors";
import { loadDraft, saveDraft } from "@/modules/registrations/applications.service";
import { idParams, saveDraftBody } from "@/modules/registrations/contracts";

/** The saved answers of the caller's own draft (unmasked: they are the caller's own input). */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_READ", permission: "registrations.create_on_behalf", params: idParams },
  async ({ requestId, actor, params }) => {
    const draft = await loadDraft(registrationActor(actor), params.id);
    if (!draft.ok) throw registrationError(draft);
    return success(requestId, {
      applicationId: draft.applicationId,
      reference: draft.reference,
      serviceSlug: draft.serviceSlug,
      status: draft.status,
      version: draft.version,
      savedAt: draft.savedAt?.toISOString() ?? null,
      data: draft.values,
      progress: draft.progress,
    });
  },
);

/** Replaces the draft's answers. Lenient: partial answers are fine until submission. */
export const PUT = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_WRITE", permission: "registrations.create_on_behalf", params: idParams },
  async ({ request, requestId, actor, params }) => {
    const body = await readJson(request, saveDraftBody);
    const saved = await saveDraft(registrationActor(actor), { applicationId: params.id, version: body.version, values: body.data });
    if (!saved.ok) throw registrationError(saved);
    return success(requestId, { version: saved.version, savedAt: saved.savedAt.toISOString(), progress: saved.progress }, { message: "Draft saved" });
  },
);
