import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { slugParams } from "@/modules/services/contracts";
import { getService } from "@/modules/services/services.service";

/** One active service with its published form definition. */
export const GET = defineRoute(
  { auth: ["customer", "apiClient", "admin"], scope: "SERVICES_READ", params: slugParams },
  async ({ requestId, params }) => {
    const service = await getService(params.slug);
    if (!service) throw notFound();
    return success(requestId, service);
  },
);
