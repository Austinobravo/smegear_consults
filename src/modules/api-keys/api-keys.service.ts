import "server-only";

import { BlockList, isIP } from "node:net";

import type { ApiScope } from "@/generated/prisma/client";
import { keyed, maskApiKey, parseApiKey } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { consumeRateLimit } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";

/**
 * API clients (partner organisations) and their keys.
 *
 * Keys are accepted only as `Authorization: Bearer smg_live_…`. A key in the
 * query string is refused outright, because URLs end up in logs and history.
 * Only the prefix and an HMAC of the secret are stored; the key is shown once.
 */

export type { ApiScope } from "@/generated/prisma/client";

export const API_SCOPES = ["SERVICES_READ", "REGISTRATIONS_READ", "REGISTRATIONS_WRITE", "UPLOADS_WRITE"] as const satisfies readonly ApiScope[];

export const QUERY_KEY_PARAMS = ["api_key", "apikey", "key", "token", "access_token"];

/** Validates an IP allowlist entry: a single address or CIDR block, IPv4 or IPv6. */
export function parseCidr(entry: string): { address: string; prefix: number; family: "ipv4" | "ipv6" } | null {
  const [address, prefixText] = entry.trim().split("/");
  const version = isIP(address ?? "");
  if (!address || version === 0) return null;
  const max = version === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? max : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return null;
  return { address, prefix, family: version === 4 ? "ipv4" : "ipv6" };
}

export function ipAllowed(ip: string | null, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true;
  if (!ip) return false;
  const list = new BlockList();
  for (const entry of allowlist) {
    const cidr = parseCidr(entry);
    if (cidr) list.addSubnet(cidr.address, cidr.prefix, cidr.family);
  }
  return list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

// ─── Management (staff) ──────────────────────────────────────────────────────

export async function createApiClient(input: { name: string; contactEmail: string }, createdById: string) {
  const client = await getDb().apiClient.create({
    data: { name: input.name, contactEmail: input.contactEmail.toLowerCase(), createdById },
  });
  await recordAudit({ actorType: "ADMIN", actorId: createdById, action: "api_client.created", entityType: "ApiClient", entityId: client.id });
  return client;
}

export type IssueKeyInput = {
  apiClientId: string;
  name: string;
  scopes: ApiScope[];
  expiresAt?: Date | null;
  ipAllowlist?: string[];
  rateLimitPerMinute?: number;
};

/** Returns the full key exactly once. Store it now: it cannot be recovered. */
export async function issueApiKey(input: IssueKeyInput, createdById: string) {
  const invalid = (input.ipAllowlist ?? []).filter((entry) => !parseCidr(entry));
  if (invalid.length) throw new Error("Invalid IP allowlist entry");
  if (input.scopes.length === 0) throw new Error("Choose at least one scope");

  const generated = keyed.generateApiKey();
  const record = await getDb().apiKey.create({
    data: {
      apiClientId: input.apiClientId,
      name: input.name,
      prefix: generated.prefix,
      secretHash: generated.secretHash,
      scopes: [...new Set(input.scopes)],
      ipAllowlist: input.ipAllowlist ?? [],
      expiresAt: input.expiresAt ?? null,
      rateLimitPerMinute: input.rateLimitPerMinute ?? 60,
      createdById,
    },
  });
  await recordAudit({
    actorType: "ADMIN",
    actorId: createdById,
    action: "api_key.issued",
    entityType: "ApiKey",
    entityId: record.id,
    metadata: { prefix: record.prefix, scopes: record.scopes },
  });
  return { id: record.id, key: generated.key, display: maskApiKey(record.prefix) };
}

export async function revokeApiKey(keyId: string, revokedById: string): Promise<void> {
  const { count } = await getDb().apiKey.updateMany({
    where: { id: keyId, revokedAt: null },
    data: { revokedAt: new Date(), revokedById },
  });
  if (count) {
    await recordAudit({ actorType: "ADMIN", actorId: revokedById, action: "api_key.revoked", entityType: "ApiKey", entityId: keyId });
  }
}

// ─── Authentication (every API request) ──────────────────────────────────────

export type ApiKeyActor = { kind: "apiClient"; clientId: string; keyId: string; scopes: ReadonlySet<ApiScope> };

export type ApiKeyFailure =
  | "missing"
  | "key_in_query" // 400
  | "malformed"
  | "invalid"
  | "revoked"
  | "expired"
  | "client_inactive"
  | "ip_not_allowed" // 403
  | "rate_limited"; // 429

export type ApiKeyAuthResult =
  | { ok: true; actor: ApiKeyActor; rateLimit: { remaining: number } }
  | {
      ok: false;
      failure: ApiKeyFailure;
      retryAfterSeconds?: number;
      /** Set once the key itself was recognised (revoked, expired, wrong IP, rate limited…), for the request log. */
      key?: { clientId: string; keyId: string };
    };

export async function authenticateApiKey(
  request: { headers: Headers; url: string },
  meta: RequestMeta,
): Promise<ApiKeyAuthResult> {
  const url = new URL(request.url);
  if (QUERY_KEY_PARAMS.some((param) => url.searchParams.has(param))) return { ok: false, failure: "key_in_query" };

  const header = request.headers.get("authorization");
  if (!header) return { ok: false, failure: "missing" };
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const parsed = match ? parseApiKey(match[1]!) : null;
  if (!parsed) return { ok: false, failure: "malformed" };

  const db = getDb();
  const key = await db.apiKey.findUnique({
    where: { prefix: parsed.prefix },
    include: { apiClient: { select: { id: true, isActive: true, deletedAt: true } } },
  });
  // Unknown prefix and wrong secret look the same to the caller.
  if (!key || !keyed.verifyApiKeySecret(parsed.secret, key.secretHash)) return { ok: false, failure: "invalid" };

  const fail = async (failure: ApiKeyFailure) => {
    await recordAudit({ actorType: "API_CLIENT", actorId: key.apiClientId, action: `api_key.rejected.${failure}`, entityType: "ApiKey", entityId: key.id, meta });
    return { ok: false as const, failure, key: { clientId: key.apiClientId, keyId: key.id } };
  };
  if (key.revokedAt) return fail("revoked");
  if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) return fail("expired");
  if (!key.apiClient.isActive || key.apiClient.deletedAt) return fail("client_inactive");
  if (!ipAllowed(meta.ip, key.ipAllowlist)) return fail("ip_not_allowed");

  const limit = await consumeRateLimit(`api-key:${key.id}`, { limit: key.rateLimitPerMinute, windowSeconds: 60 });
  if (!limit.allowed) {
    return { ok: false, failure: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds, key: { clientId: key.apiClientId, keyId: key.id } };
  }

  await db.apiKey.update({
    where: { id: key.id },
    data: { lastUsedAt: new Date(), lastUsedIpHash: meta.ip ? keyed.hashIp(meta.ip) : null, usageCount: { increment: 1 } },
  });
  return {
    ok: true,
    actor: { kind: "apiClient", clientId: key.apiClientId, keyId: key.id, scopes: new Set(key.scopes) },
    rateLimit: { remaining: limit.remaining },
  };
}

export function hasScope(actor: ApiKeyActor, scope: ApiScope): boolean {
  return actor.scopes.has(scope);
}
