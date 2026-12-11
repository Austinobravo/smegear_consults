import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
// connection() needs a real Next.js request scope; outside one it only marks the route as request-time.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as analyticsGet } from "@/app/api/v1/admin/analytics/route";
import { DELETE as keyDelete } from "@/app/api/v1/admin/api-keys/[id]/route";
import { GET as keysGet, POST as keysPost } from "@/app/api/v1/admin/api-keys/route";
import { GET as auditGet } from "@/app/api/v1/admin/audit-logs/route";
import { GET as adminRegistrationsGet } from "@/app/api/v1/admin/registrations/route";
import { PATCH as servicePatch } from "@/app/api/v1/admin/services/[slug]/route";
import { GET as adminServicesGet } from "@/app/api/v1/admin/services/route";
import { GET as usersGet } from "@/app/api/v1/admin/users/route";
import { GET as docsGet } from "@/app/api/docs/route";
import { GET as healthGet } from "@/app/api/v1/health/route";
import { GET as openapiGet } from "@/app/api/v1/openapi.json/route";
import { GET as historyGet } from "@/app/api/v1/registrations/[id]/history/route";
import { DELETE as registrationDelete, GET as registrationGet, PATCH as registrationPatch } from "@/app/api/v1/registrations/[id]/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { GET as servicesGet } from "@/app/api/v1/services/route";
import { analyticsSchema, apiClientSchema, auditEntrySchema, customerSchema, issuedKeySchema } from "@/modules/administration/contracts";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { applicationDetail, historyEntry, staffApplicationSummary } from "@/modules/registrations/contracts";
import { submitApplication } from "@/modules/registrations/applications.service";

import { call, createApiKey, createCustomer, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };

/** A submitted trademark application owned by a fresh customer. */
async function submittedApplication() {
  const customer = await createCustomer(t.prisma);
  session.customer = customer;
  session.admin = null;
  const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
  const { values, uploads } = registrationFixture("trademark");
  await stageFixtureUploads(t.prisma, { userId: customer.userId }, uploads);
  const submitted = await submitApplication({ type: "USER", id: customer.userId }, { applicationId: created.body!.data.id, version: created.body!.data.version, values });
  if (!submitted.ok) throw new Error(`fixture submit failed: ${submitted.reason}`);
  return { customer, id: created.body!.data.id as string, version: submitted.version };
}

function asStaff(staff: SessionState["admin"]) {
  session.admin = staff;
  session.customer = null;
}

describe("staff registration API", () => {
  it("moves an application through review; internal notes stay with staff", async () => {
    const { customer, id, version } = await submittedApplication();
    const staff = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    asStaff(staff);

    const listed = await call(adminRegistrationsGet, { path: "/api/v1/admin/registrations?status=SUBMITTED&q=" });
    expect(listed.body!.data.map((a: { id: string }) => a.id)).toContain(id);
    listed.body!.data.forEach((a: unknown) => staffApplicationSummary.parse(a));

    const review = await call(registrationPatch, {
      method: "PATCH",
      params: { id },
      json: { version, status: "UNDER_REVIEW", internalNote: "Name search pending at CAC" },
    });
    expect(review.status).toBe(200);
    expect(review.body!.data.status).toBe("UNDER_REVIEW");

    const skip = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version: review.body!.data.version, status: "COMPLETED" } });
    expect(skip).toMatchObject({ status: 409, body: { code: "INVALID_STATUS_TRANSITION" } });
    const stale = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "APPROVED" } });
    expect(stale).toMatchObject({ status: 409, body: { code: "VERSION_CONFLICT" } });

    const approved = await call(registrationPatch, {
      method: "PATCH",
      params: { id },
      json: { version: review.body!.data.version, status: "APPROVED", reason: "All documents verified." },
    });
    expect(approved.status).toBe(200);
    const detail = applicationDetail.parse((await call(registrationGet, { params: { id } })).body!.data);
    expect(detail.status).toBe("APPROVED");
    expect(detail.decidedAt).not.toBeNull();

    const staffHistory = await call(historyGet, { params: { id } });
    staffHistory.body!.data.forEach((h: unknown) => historyEntry.parse(h));
    const reviewEntry = staffHistory.body!.data.find((h: { toStatus: string }) => h.toStatus === "UNDER_REVIEW");
    expect(reviewEntry).toMatchObject({ internalNote: "Name search pending at CAC", changedBy: "staff" });

    session.customer = customer;
    session.admin = null;
    const ownerHistory = await call(historyGet, { params: { id } });
    expect(JSON.stringify(ownerHistory.body)).not.toContain("Name search pending");
    expect(ownerHistory.body!.data.find((h: { toStatus: string }) => h.toStatus === "APPROVED")).toMatchObject({ reason: "All documents verified." });

    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.status_changed", entityId: id } });
    expect(audit?.actorId).toBe(staff.adminId);
  });

  it("enforces staff permissions", async () => {
    const { id, version } = await submittedApplication();
    asStaff(await createStaff(t.prisma, "SUPPORT"));
    expect((await call(registrationGet, { params: { id } })).status).toBe(200);
    expect(await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "UNDER_REVIEW" } })).toMatchObject({
      status: 403,
      body: { code: "FORBIDDEN" },
    });
    expect((await call(registrationDelete, { method: "DELETE", params: { id } })).status).toBe(403);
    expect((await call(keysGet)).status).toBe(403);
    expect((await call(auditGet)).status).toBe(403);
    expect((await call(analyticsGet)).status).toBe(403);
    expect((await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "UNDER_REVIEW" }, sameOrigin: false })).status).toBe(403);
  });

  it("soft-deletes an application: gone for the owner, audited", async () => {
    const { customer, id } = await submittedApplication();
    const staff = await createStaff(t.prisma, "SUPER_ADMIN");
    asStaff(staff);
    const deleted = await call(registrationDelete, { method: "DELETE", params: { id } });
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeNull();
    expect((await call(registrationGet, { params: { id } })).status).toBe(404);
    session.customer = customer;
    session.admin = null;
    expect((await call(registrationGet, { params: { id } })).status).toBe(404);
    expect(await t.prisma.registrationApplication.findUnique({ where: { id }, select: { deletedAt: true } })).toMatchObject({
      deletedAt: expect.any(Date),
    });
    expect(await t.prisma.auditLog.count({ where: { action: "registration.deleted", entityId: id } })).toBe(1);
  });

  it("refuses API keys and customers on staff endpoints", async () => {
    session.customer = null;
    session.admin = null;
    const { key } = await createApiKey(t.prisma, ["REGISTRATIONS_READ", "REGISTRATIONS_WRITE", "SERVICES_READ", "UPLOADS_WRITE"]);
    for (const handler of [adminRegistrationsGet, usersGet, keysGet, analyticsGet, auditGet, adminServicesGet]) {
      expect(await call(handler, { key, sameOrigin: false })).toMatchObject({ status: 403, body: { code: "API_KEY_NOT_ALLOWED" } });
    }
    session.customer = await createCustomer(t.prisma);
    for (const handler of [adminRegistrationsGet, usersGet, keysGet]) {
      expect((await call(handler)).status).toBe(401);
    }
  });
});

describe("API key management", () => {
  it("issues a key once, lists it masked, and revokes it", async () => {
    const staff = await createStaff(t.prisma, "ADMIN");
    asStaff(staff);
    const issued = await call(keysPost, {
      method: "POST",
      json: {
        client: { name: "Acme Partners", contactEmail: "Dev@Acme.example" },
        name: "Production server",
        scopes: ["REGISTRATIONS_READ"],
        ipAllowlist: ["203.0.113.0/24"],
      },
    });
    expect(issued.status).toBe(201);
    const { key, keyId, apiClientId } = issuedKeySchema.parse(issued.body!.data);

    // The new key works for its scope only.
    session.admin = null;
    expect((await call(servicesGet, { key, sameOrigin: false, headers: { "x-forwarded-for": "203.0.113.9" } })).status).toBe(403);
    asStaff(staff);

    const listed = await call(keysGet);
    const client = listed.body!.data.map((c: unknown) => apiClientSchema.parse(c)).find((c: { id: string }) => c.id === apiClientId);
    expect(client).toMatchObject({ contactEmail: "dev@acme.example", keys: [{ id: keyId, scopes: ["REGISTRATIONS_READ"] }] });
    expect(JSON.stringify(listed.body)).not.toContain(key);
    expect(await t.prisma.apiKey.findUniqueOrThrow({ where: { id: keyId } })).not.toHaveProperty("key");

    expect(
      await call(keysPost, { method: "POST", json: { apiClientId, name: "Bad", scopes: ["REGISTRATIONS_READ"], ipAllowlist: ["not-an-ip"] } }),
    ).toMatchObject({ status: 422 });
    expect(
      await call(keysPost, { method: "POST", json: { apiClientId, name: "Old", scopes: ["REGISTRATIONS_READ"], expiresAt: "2020-01-01T00:00:00Z" } }),
    ).toMatchObject({ status: 422 });
    expect(await call(keysPost, { method: "POST", json: { name: "Neither", scopes: ["REGISTRATIONS_READ"] } })).toMatchObject({ status: 422 });
    expect(await call(keysPost, { method: "POST", json: { apiClientId, name: "Admin", scopes: ["ADMIN"] } })).toMatchObject({ status: 422 });

    expect((await call(keyDelete, { method: "DELETE", params: { id: keyId } })).status).toBe(204);
    // Revoking twice is harmless; an unknown key is not found.
    expect((await call(keyDelete, { method: "DELETE", params: { id: keyId } })).status).toBe(204);
    expect((await call(keyDelete, { method: "DELETE", params: { id: "0194f3a2-7c1e-7d4b-9a6f-0000000000ff" } })).status).toBe(404);
    session.admin = null;
    expect(await call(servicesGet, { key, sameOrigin: false })).toMatchObject({ status: 401, body: { code: "API_KEY_REVOKED" } });
    expect(await t.prisma.auditLog.count({ where: { entityId: keyId } })).toBeGreaterThanOrEqual(2);
  });
});

describe("services, users, analytics and audit", () => {
  it("hides a disabled service from customers and blocks new drafts for it", async () => {
    asStaff(await createStaff(t.prisma, "ADMIN"));
    expect((await call(servicePatch, { method: "PATCH", params: { slug: "scuml" }, json: { isActive: false } })).body!.data.isActive).toBe(false);
    expect((await call(adminServicesGet)).body!.data.find((s: { slug: string }) => s.slug === "scuml")).toMatchObject({ isActive: false });

    session.customer = await createCustomer(t.prisma);
    session.admin = null;
    expect((await call(servicesGet)).body!.data.map((s: { slug: string }) => s.slug)).not.toContain("scuml");
    expect(await call(createRoute, { method: "POST", json: { serviceSlug: "scuml", consent } })).toMatchObject({
      status: 409,
      body: { code: "SERVICE_UNAVAILABLE" },
    });

    asStaff(await createStaff(t.prisma, "ADMIN"));
    await call(servicePatch, { method: "PATCH", params: { slug: "scuml" }, json: { isActive: true } });
    expect(await call(servicePatch, { method: "PATCH", params: { slug: "scuml" }, json: {} })).toMatchObject({ status: 422 });
    expect(await t.prisma.auditLog.count({ where: { action: "service.updated" } })).toBeGreaterThanOrEqual(2);
  });

  it("lists customers without secrets, and reports analytics and the audit trail", async () => {
    await submittedApplication();
    asStaff(await createStaff(t.prisma, "SUPER_ADMIN"));
    const users = await call(usersGet, { path: "/api/v1/admin/users?q=api" });
    expect(users.body!.data.length).toBeGreaterThan(0);
    users.body!.data.forEach((u: unknown) => customerSchema.parse(u));
    expect(JSON.stringify(users.body)).not.toMatch(/passwordHash|"x"/);

    const analytics = analyticsSchema.parse((await call(analyticsGet)).body!.data);
    expect(analytics.total).toBeGreaterThan(0);
    expect(analytics.byStatus.SUBMITTED).toBeGreaterThan(0);
    expect(analytics.submissionsLast30Days).toHaveLength(30);

    const audit = await call(auditGet, { path: "/api/v1/admin/audit-logs?action=registration&pageSize=5" });
    expect(audit.body!.meta.pageSize).toBe(5);
    audit.body!.data.forEach((a: { action: string }) => {
      auditEntrySchema.parse(a);
      expect(a.action.startsWith("registration")).toBe(true);
    });
  });
});

describe("system endpoints", () => {
  it("reports health, serves the OpenAPI document and the docs page", async () => {
    session.customer = null;
    session.admin = null;
    expect(await call(healthGet)).toMatchObject({ status: 200, body: { data: { status: "ok", database: "ok" } } });

    const spec = await call(openapiGet);
    expect(spec.status).toBe(200);
    const doc = spec.body as unknown as { openapi: string; servers: { url: string }[]; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers[0]!.url).toBe("http://localhost:3000/api/v1");
    expect(Object.keys(doc.paths)).toContain("/registrations/{id}/draft");

    const docs = await docsGet();
    expect(docs.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(await docs.text()).toContain("/swagger-ui/swagger-ui-bundle.js");
  });
});
