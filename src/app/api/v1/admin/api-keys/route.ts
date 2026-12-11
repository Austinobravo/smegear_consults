import { readJson, readQuery } from "@/lib/api/body";
import { notFound, validationFailed } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { getDb } from "@/lib/db/client";
import { success } from "@/lib/http/responses";
import { listApiClients } from "@/modules/administration/admin-api.service";
import { apiClientsQuery, issueKeyBody } from "@/modules/administration/contracts";
import { createApiClient, issueApiKey, parseCidr } from "@/modules/api-keys/api-keys.service";

/** API clients and their keys (masked). Staff with api_keys.manage. */
export const GET = defineRoute({ auth: ["admin"], permission: "api_keys.manage" }, async ({ request, requestId }) => {
  const result = await listApiClients(readQuery(request, apiClientsQuery));
  return success(requestId, result.items, { meta: result.meta });
});

/** Issues a key, for an existing client or a new one. The full key is in this response only. */
export const POST = defineRoute({ auth: ["admin"], permission: "api_keys.manage" }, async ({ request, requestId, actor }) => {
  const body = await readJson(request, issueKeyBody);
  const badIps = (body.ipAllowlist ?? []).map((entry, index) => ({ entry, index })).filter(({ entry }) => !parseCidr(entry));
  if (badIps.length) {
    throw validationFailed(badIps.map(({ index }) => ({ path: `ipAllowlist.${index}`, message: "Enter an IP address or CIDR block." })));
  }
  if (body.expiresAt && new Date(body.expiresAt).getTime() <= Date.now()) {
    throw validationFailed([{ path: "expiresAt", message: "Choose a time in the future." }]);
  }

  let clientId = body.apiClientId;
  if (clientId) {
    const client = await getDb().apiClient.findFirst({ where: { id: clientId, deletedAt: null }, select: { id: true } });
    if (!client) throw notFound();
  } else {
    clientId = (await createApiClient(body.client!, actor.adminId)).id;
  }
  const issued = await issueApiKey(
    {
      apiClientId: clientId,
      name: body.name,
      scopes: body.scopes,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      ipAllowlist: body.ipAllowlist,
      rateLimitPerMinute: body.rateLimitPerMinute,
    },
    actor.adminId,
  );
  return success(
    requestId,
    { apiClientId: clientId, keyId: issued.id, key: issued.key, display: issued.display },
    { status: 201, message: "API key issued. Copy it now: it will not be shown again." },
  );
});
