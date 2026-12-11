import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { getDb } from "@/lib/db/client";
import { noContent } from "@/lib/http/responses";
import { keyIdParams } from "@/modules/administration/contracts";
import { revokeApiKey } from "@/modules/api-keys/api-keys.service";

/** Revokes a key immediately. Revoking twice is harmless. */
export const DELETE = defineRoute(
  { auth: ["admin"], permission: "api_keys.manage", params: keyIdParams },
  async ({ requestId, actor, params }) => {
    const key = await getDb().apiKey.findUnique({ where: { id: params.id }, select: { id: true } });
    if (!key) throw notFound();
    await revokeApiKey(params.id, actor.adminId);
    return noContent(requestId);
  },
);
