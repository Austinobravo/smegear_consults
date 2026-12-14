import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as adminListRoute } from "@/app/api/v1/admin/registrations/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/registrations/route";
import { GET as servicesGet } from "@/app/api/v1/services/route";
import { POST as uploadsPost } from "@/app/api/v1/uploads/route";
import { setDocumentStorage } from "@/lib/storage";
import { apiClientOverview } from "@/modules/administration/admin-api.service";
import { revokeApiKey } from "@/modules/api-keys/api-keys.service";
import { listRequestLogs, requestSummary } from "@/modules/api-keys/request-log";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { purgeExpiredRecords } from "@/modules/privacy/retention.service";

import { call, createApiKey, createCustomer, createStaff, stageFixtureUploads } from "../../support/api";
import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };
const applicant = { fullName: "Amina Bello", email: "amina.bello@example.com" };

beforeAll(() => setDocumentStorage(memory.storage));
afterAll(() => setDocumentStorage(undefined));

function signedOut() {
  session.customer = null;
  session.admin = null;
}

const logsFor = (apiClientId: string) => t.prisma.apiRequestLog.findMany({ where: { apiClientId }, orderBy: { createdAt: "asc" } });

describe("partner request log", () => {
  it("records each API-key request with its outcome, never the query string or body", async () => {
    signedOut();
    const { key, clientId, keyId } = await createApiKey(t.prisma, ["SERVICES_READ", "REGISTRATIONS_WRITE", "UPLOADS_WRITE"]);

    expect((await call(servicesGet, { key, path: "/api/v1/services?email=someone@example.com", sameOrigin: false })).status).toBe(200);
    // No Idempotency-Key.
    const noKey = await call(createRoute, { method: "POST", json: { serviceSlug: "scuml", applicant, consent }, key, sameOrigin: false });
    expect(noKey.status).toBe(400);
    // Invalid answers on a one-step submission: nothing is created, the failing fields are recorded.
    const invalid = await call(createRoute, {
      method: "POST",
      json: { serviceSlug: "scuml", submit: true, applicant: { fullName: "A", email: "not-an-email" }, consent },
      headers: { "idempotency-key": "partner-log-0001" },
      key,
      sameOrigin: false,
    });
    expect(invalid.status).toBe(422);
    // A scope the key does not have.
    expect((await call(listRoute, { key, path: "/api/v1/registrations", sameOrigin: false })).status).toBe(403);

    const logs = await logsFor(clientId);
    expect(logs.map((l) => [l.method, l.status, l.errorCode])).toEqual([
      ["GET", 200, null],
      ["POST", 400, "IDEMPOTENCY_KEY_REQUIRED"],
      ["POST", 422, "VALIDATION_FAILED"],
      ["GET", 403, "INSUFFICIENT_SCOPE"],
    ]);
    expect(logs.every((l) => l.apiKeyId === keyId)).toBe(true);
    expect(logs[0]!.path).toBe("/api/v1/services");
    expect(logs[2]!.errorFields).toEqual(expect.arrayContaining(["applicant.fullName", "applicant.email"]));
    // Field paths only: no submitted values anywhere in the log.
    expect(JSON.stringify(logs)).not.toMatch(/not-an-email|someone@example\.com|Amina/);
    expect(logs.every((l) => l.requestId.length >= 8 && l.durationMs >= 0)).toBe(true);

    const summary = await requestSummary(clientId);
    expect(summary).toMatchObject({ total: 4, failed: 3 });
    expect(summary.topErrors.map((e) => e.code)).toEqual(expect.arrayContaining(["IDEMPOTENCY_KEY_REQUIRED", "VALIDATION_FAILED", "INSUFFICIENT_SCOPE"]));
    const failures = await listRequestLogs(clientId, { page: 1, pageSize: 20, outcome: "errors" });
    expect(failures.meta.total).toBe(3);
    expect(failures.items[0]).toMatchObject({ status: 403, keyName: "test" });
  });

  it("records a replayed idempotent failure with its code, and requests on a revoked key", async () => {
    signedOut();
    const { key, clientId, keyId } = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    const request = {
      method: "POST",
      json: { serviceSlug: "scuml", submit: true, applicant, consent, data: {} },
      headers: { "idempotency-key": "partner-log-replay" },
      key,
      sameOrigin: false,
    };
    expect((await call(createRoute, request)).status).toBe(422);
    const replay = await call(createRoute, request);
    expect(replay.status).toBe(422);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");

    const staff = await createStaff(t.prisma);
    await revokeApiKey(keyId, staff.adminId);
    expect((await call(createRoute, request)).status).toBe(401);

    const logs = await logsFor(clientId);
    expect(logs.map((l) => [l.status, l.errorCode])).toEqual([
      [422, "VALIDATION_FAILED"],
      [422, "VALIDATION_FAILED"],
      [401, "API_KEY_REVOKED"],
    ]);
    expect(logs[1]!.errorFields.length).toBeGreaterThan(0);
  });

  it("does not log customer requests or unknown keys", async () => {
    const before = await t.prisma.apiRequestLog.count();
    session.customer = await createCustomer(t.prisma);
    session.admin = null;
    expect((await call(servicesGet)).status).toBe(200);
    signedOut();
    expect((await call(servicesGet, { key: "smg_live_abcdefgh_notarealsecretnotarealsecret", sameOrigin: false })).status).toBe(401);
    expect(await t.prisma.apiRequestLog.count()).toBe(before);
  });

  it("is purged after 30 days", async () => {
    const { clientId } = await createApiKey(t.prisma, ["SERVICES_READ"]);
    const now = new Date();
    await t.prisma.apiRequestLog.createMany({
      data: [
        { apiClientId: clientId, method: "GET", path: "/api/v1/services", status: 200, requestId: "old-request-1", durationMs: 5, createdAt: new Date(now.getTime() - 31 * 86_400_000) },
        { apiClientId: clientId, method: "GET", path: "/api/v1/services", status: 200, requestId: "new-request-1", durationMs: 5, createdAt: new Date(now.getTime() - 29 * 86_400_000) },
      ],
    });
    const purged = await purgeExpiredRecords(now);
    expect(purged.apiRequestLogs).toBeGreaterThanOrEqual(1);
    expect((await logsFor(clientId)).map((l) => l.requestId)).toEqual(["new-request-1"]);
  });
});

describe("partner overview for staff", () => {
  it("shows waiting files (names only with documents.read) and applications by status", async () => {
    signedOut();
    const { key, clientId } = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE", "UPLOADS_WRITE"]);
    const form = new FormData();
    form.set("documentType", "cac_document");
    form.set("file", new File([SAMPLE_FILES.pdf], "Amina-Bello-CAC.pdf", { type: "application/pdf" }));
    expect((await call(uploadsPost, { method: "POST", body: form, key, sameOrigin: false })).status).toBe(201);

    const { values, uploads } = registrationFixture("scuml");
    await stageFixtureUploads(t.prisma, { apiClientId: clientId }, uploads);
    const created = await call(createRoute, {
      method: "POST",
      json: { serviceSlug: "scuml", submit: true, applicant, consent, data: values },
      headers: { "idempotency-key": "partner-overview-1" },
      key,
      sameOrigin: false,
    });
    expect(created.status).toBe(201);

    const withNames = await apiClientOverview(clientId, { withFileNames: true });
    expect(withNames).toMatchObject({ applicationTotal: 1, applications: { SUBMITTED: 1 }, stagedTotal: 1 });
    expect(withNames!.stagedFiles[0]).toMatchObject({ documentType: "cac_document", filename: "Amina-Bello-CAC.pdf", mime: "application/pdf" });
    const withoutNames = await apiClientOverview(clientId, { withFileNames: false });
    expect(withoutNames!.stagedFiles[0]!.filename).toBeNull();
    expect(await apiClientOverview("0194f3a2-7c1e-7d4b-9a6f-000000000000", { withFileNames: true })).toBeNull();
  });

  it("staff can list applications by channel and by partner", async () => {
    signedOut();
    const partnerA = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    const partnerB = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    for (const [partner, n] of [
      [partnerA, 2],
      [partnerB, 1],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const res = await call(createRoute, {
          method: "POST",
          json: { serviceSlug: "scuml", applicant, consent },
          headers: { "idempotency-key": `channel-${partner.clientId}-${i}` },
          key: partner.key,
          sameOrigin: false,
        });
        expect(res.status).toBe(201);
      }
    }
    session.customer = null;
    session.admin = await createStaff(t.prisma, "SUPPORT");

    const byPartner = await call(adminListRoute, { path: `/api/v1/admin/registrations?partner=${partnerA.clientId}` });
    expect(byPartner.status).toBe(200);
    expect(byPartner.body!.meta.total).toBe(2);
    expect(byPartner.body!.data.every((a: { channel: string }) => a.channel === "partner")).toBe(true);

    const partners = await call(adminListRoute, { path: "/api/v1/admin/registrations?channel=partner&pageSize=100" });
    expect(partners.body!.data.every((a: { channel: string }) => a.channel === "partner")).toBe(true);
    expect(partners.body!.meta.total).toBeGreaterThanOrEqual(3);
    const customers = await call(adminListRoute, { path: "/api/v1/admin/registrations?channel=customer&pageSize=100" });
    expect(customers.body!.data.every((a: { channel: string }) => a.channel === "customer")).toBe(true);

    expect((await call(adminListRoute, { path: "/api/v1/admin/registrations?channel=robots" })).status).toBe(422);
  });
});
