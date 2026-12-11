import { defineRoute, registrationActor } from "@/lib/api/route";
import { redirectToSignedUrl } from "@/lib/http/responses";
import { documentIdParams } from "@/modules/uploads/contracts";
import { uploadError } from "@/modules/uploads/http";
import { documentLink } from "@/modules/uploads/uploads.service";

/**
 * Redirects (303) to a short-lived signed link for a document attached to an
 * application: for its owner, or for staff with documents.read. Audited.
 */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "REGISTRATIONS_READ", permission: "documents.read", params: documentIdParams },
  async ({ requestId, actor, params, meta }) => {
    const link = await documentLink(
      actor.kind === "admin"
        ? { kind: "staff", adminId: actor.adminId, permissions: actor.permissions }
        : { kind: "owner", actor: registrationActor(actor) },
      params.id,
      meta,
    );
    if (!link.ok) throw uploadError(link);
    return redirectToSignedUrl(requestId, link.url);
  },
);
