import { beforeAll, describe, expect, it } from "vitest";

import { createAdminAccount } from "@/modules/administration/staff.service";
import {
  authenticateApiKey,
  createApiClient,
  hasScope,
  issueApiKey,
  revokeApiKey,
} from "@/modules/api-keys/api-keys.service";

import { uniqueEmail, uniqueMeta, setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
let adminId: string;
let clientId: string;

beforeAll(async () => {
  ({ id: adminId } = await createAdminAccount({
    email: uniqueEmail("keys-admin"),
    fullName: "Key Admin",
    roleKey: "SUPER_ADMIN",
    password: "staff password phrase",
  }));
  ({ id: clientId } = await createApiClient({ name: "Partner Ltd", contactEmail: "API@Partner.example" }, adminId));
});

const URL = "https://smegear.example/api/v1/services";
const request = (key?: string, url = URL) => ({
  url,
  headers: new Headers(key === undefined ? {} : { authorization: `Bearer ${key}` }),
});

async function newKey(overrides: Partial<Parameters<typeof issueApiKey>[0]> = {}) {
  return issueApiKey({ apiClientId: clientId, name: "Test key", scopes: ["SERVICES_READ"], ...overrides }, adminId);
}

describe("issuing keys", () => {
  it("returns the key once and stores only its prefix and a hash", async () => {
    const { id, key, display } = await newKey();
    expect(key).toMatch(/^smg_live_[a-z2-7]{12}_[A-Za-z0-9_-]{43}$/);
    expect(display).toMatch(/^smg_live_[a-z2-7]{12}_••••$/);
    const row = await t.prisma.apiKey.findUniqueOrThrow({ where: { id } });
    const secret = key.split("_").slice(3).join("_");
    expect(row.secretHash).not.toContain(secret);
    expect(JSON.stringify(row, (_, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(secret);
  });

  it("rejects invalid allowlist entries and empty scopes", async () => {
    await expect(newKey({ ipAllowlist: ["not-an-ip"] })).rejects.toThrow(/allowlist/);
    await expect(newKey({ ipAllowlist: ["10.0.0.0/33"] })).rejects.toThrow(/allowlist/);
    await expect(newKey({ scopes: [] })).rejects.toThrow(/scope/);
  });
});

describe("authenticating requests", () => {
  it("accepts a valid Bearer key, exposes its scopes and records usage", async () => {
    const { id, key } = await newKey({ scopes: ["SERVICES_READ", "REGISTRATIONS_READ"] });
    const result = await authenticateApiKey(request(key), uniqueMeta());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actor).toMatchObject({ kind: "apiClient", clientId, keyId: id });
    expect(hasScope(result.actor, "REGISTRATIONS_READ")).toBe(true);
    expect(hasScope(result.actor, "REGISTRATIONS_WRITE")).toBe(false);
    const row = await t.prisma.apiKey.findUniqueOrThrow({ where: { id } });
    expect(row.usageCount).toBe(BigInt(1));
    expect(row.lastUsedAt).not.toBeNull();
  });

  it("refuses keys in the query string, even alongside a valid header", async () => {
    const { key } = await newKey();
    for (const param of ["api_key", "apikey", "key", "token", "access_token"]) {
      const result = await authenticateApiKey(request(key, `${URL}?${param}=${key}`), uniqueMeta());
      expect(result).toEqual({ ok: false, failure: "key_in_query" });
    }
  });

  it("rejects missing, malformed and wrong keys without saying which part was wrong", async () => {
    const { key } = await newKey();
    expect(await authenticateApiKey(request(), uniqueMeta())).toEqual({ ok: false, failure: "missing" });
    expect(await authenticateApiKey({ url: URL, headers: new Headers({ authorization: `Basic ${key}` }) }, uniqueMeta())).toEqual({
      ok: false,
      failure: "malformed",
    });
    expect(await authenticateApiKey(request("smg_live_short"), uniqueMeta())).toEqual({ ok: false, failure: "malformed" });

    const tamperedSecret = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    expect(await authenticateApiKey(request(tamperedSecret), uniqueMeta())).toEqual({ ok: false, failure: "invalid" });
    const unknownPrefix = key.replace(/^smg_live_[a-z2-7]{12}/, "smg_live_aaaaaaaaaaaa");
    expect(await authenticateApiKey(request(unknownPrefix), uniqueMeta())).toEqual({ ok: false, failure: "invalid" });
  });

  it("rejects revoked and expired keys", async () => {
    const revoked = await newKey();
    await revokeApiKey(revoked.id, adminId);
    // The key is named in the result (for the request log) once it was recognised.
    expect(await authenticateApiKey(request(revoked.key), uniqueMeta())).toEqual({ ok: false, failure: "revoked", key: { clientId, keyId: revoked.id } });

    const expired = await newKey({ expiresAt: new Date(Date.now() - 1000) });
    expect(await authenticateApiKey(request(expired.key), uniqueMeta())).toEqual({ ok: false, failure: "expired", key: { clientId, keyId: expired.id } });
  });

  it("rejects keys of a deactivated client", async () => {
    const other = await createApiClient({ name: "Old Partner", contactEmail: "old@partner.example" }, adminId);
    const { key, id } = await issueApiKey({ apiClientId: other.id, name: "k", scopes: ["SERVICES_READ"] }, adminId);
    await t.prisma.apiClient.update({ where: { id: other.id }, data: { isActive: false } });
    expect(await authenticateApiKey(request(key), uniqueMeta())).toEqual({ ok: false, failure: "client_inactive", key: { clientId: other.id, keyId: id } });
  });

  it("enforces the IP allowlist (IPv4 and IPv6 CIDR)", async () => {
    const { key, id } = await newKey({ ipAllowlist: ["203.0.113.0/24", "2001:db8::/32"] });
    expect((await authenticateApiKey(request(key), { ip: "203.0.113.77", userAgent: null })).ok).toBe(true);
    expect((await authenticateApiKey(request(key), { ip: "2001:db8::1", userAgent: null })).ok).toBe(true);
    expect(await authenticateApiKey(request(key), { ip: "198.51.100.1", userAgent: null })).toEqual({
      ok: false,
      failure: "ip_not_allowed",
      key: { clientId, keyId: id },
    });
    expect(await authenticateApiKey(request(key), { ip: null, userAgent: null })).toEqual({
      ok: false,
      failure: "ip_not_allowed",
      key: { clientId, keyId: id },
    });
  });

  it("applies the per-key rate limit", async () => {
    const { key } = await newKey({ rateLimitPerMinute: 3 });
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await authenticateApiKey(request(key), uniqueMeta()));
    expect(results.slice(0, 3).every((r) => r.ok)).toBe(true);
    expect(results[3]).toMatchObject({ ok: false, failure: "rate_limited" });
  });

  it("writes rejected attempts with a known key to the audit log", async () => {
    const { id, key } = await newKey();
    await revokeApiKey(id, adminId);
    await authenticateApiKey(request(key), uniqueMeta());
    expect(await t.prisma.auditLog.count({ where: { entityId: id, action: "api_key.rejected.revoked" } })).toBe(1);
  });
});
