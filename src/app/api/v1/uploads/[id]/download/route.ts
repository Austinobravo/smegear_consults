import { defineRoute, registrationActor } from "@/lib/api/route";
import { redirectToSignedUrl } from "@/lib/http/responses";
import { uploadIdParams } from "@/modules/uploads/contracts";
import { uploadError } from "@/modules/uploads/http";
import { uploadLink } from "@/modules/uploads/uploads.service";

/** Redirects (303) the owner to a short-lived signed link for one of their own uploads. */
export const GET = defineRoute(
  { auth: ["customer", "apiClient"], scope: "UPLOADS_WRITE", params: uploadIdParams },
  async ({ requestId, actor, params }) => {
    const link = await uploadLink(registrationActor(actor), params.id);
    if (!link.ok) throw uploadError(link);
    return redirectToSignedUrl(requestId, link.url);
  },
);
