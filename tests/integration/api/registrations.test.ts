import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as cancelRoute } from "@/app/api/v1/registrations/[id]/cancel/route";
import { GET as documentsGet, POST as documentsPost } from "@/app/api/v1/registrations/[id]/documents/route";
import { GET as draftGet, PUT as draftPut } from "@/app/api/v1/registrations/[id]/draft/route";
import { GET as historyGet } from "@/app/api/v1/registrations/[id]/history/route";
import { DELETE as registrationDelete, GET as registrationGet, PATCH as registrationPatch } from "@/app/api/v1/registrations/[id]/route";
import { POST as submitRoute } from "@/app/api/v1/registrations/[id]/submit/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/registrations/route";
import { GET as servicesGet } from "@/app/api/v1/services/route";
import { GET as serviceGet } from "@/app/api/v1/services/[slug]/route";
import { POST as uploadsPost } from "@/app/api/v1/uploads/route";
import { setDocumentStorage } from "@/lib/storage";
import { revokeApiKey } from "@/modules/api-keys/api-keys.service";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import {
  applicationDetail,
  applicationSummary,
  draftSaved,
  draftView,
  historyEntry,
  registrationDocument,
} from "@/modules/registrations/contracts";
import { serviceDetailSchema, serviceSchema } from "@/modules/services/contracts";
import { stagedUploadSchema } from "@/modules/uploads/contracts";

import { call, createApiKey, createCustomer, createStaff, stageFixtureUploads } from "../../support/api";
import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };
const applicant = { fullName: "Amina Bello", email: "Amina.Bello@example.com", phone: "+2348031234567" };

beforeAll(() => setDocumentStorage(memory.storage));
afterAll(() => setDocumentStorage(undefined));

function asCustomer(customer: SessionState["customer"]) {
  session.customer = customer;
  session.admin = null;
}
function signedOut() {
  session.customer = null;
  session.admin = null;
}

describe("API clients", () => {
  it("upload, then create and submit in one idempotent call; a retry replays the result", async () => {
    signedOut();
    const { key, clientId } = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE", "REGISTRATIONS_READ", "UPLOADS_WRITE"]);

    // Upload one real file through the API, and stage the rest directly.
    const form = new FormData();
    form.set("documentType", "cac_document");
    form.set("file", new File([SAMPLE_FILES.pdf], "cac.pdf", { type: "application/pdf" }));
    const uploaded = await call(uploadsPost, { method: "POST", body: form, key, sameOrigin: false });
    expect(uploaded.status).toBe(201);
    stagedUploadSchema.parse(uploaded.body!.data);
    expect(uploaded.headers.get("ratelimit-remaining")).toMatch(/^\d+$/);

    const { values, uploads } = registrationFixture("scuml", (v) => {
      v.cacDocument = [uploaded.body!.data.id];
    });
    await stageFixtureUploads(t.prisma, { apiClientId: clientId }, uploads.filter((u) => u.id !== (values.cacDocument as string[])[0]));
    const body = { serviceSlug: "scuml", submit: true, externalReference: "PARTNER-0001", applicant, consent, data: values };
    const headers = { "idempotency-key": "partner-req-0001" };

    const created = await call(createRoute, { method: "POST", json: body, key, headers, sameOrigin: false });
    expect(created.status).toBe(201);
    const detail = applicationDetail.parse(created.body!.data);
    expect(detail).toMatchObject({ status: "SUBMITTED", externalReference: "PARTNER-0001", applicant: { kind: "guest", email: "amina.bello@example.com" } });
    // Personal data is masked in every response.
    expect(detail.persons[0]!.nin).toBe("•••••••8901");
    expect(detail.persons[0]!.birthYear).toBe(1985);
    expect(detail.bankAccount!.accountNumber).toBe("••••••6789");
    expect(detail.business!.tin).toMatch(/^•+0001$/);
    expect(JSON.stringify(created.body)).not.toContain("12345678901");

    const replay = await call(createRoute, { method: "POST", json: body, key, headers, sameOrigin: false });
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.body!.data.id).toBe(detail.id);
    expect(await t.prisma.registrationApplication.count({ where: { apiClientId: clientId } })).toBe(1);

    const reused = await call(createRoute, { method: "POST", json: { ...body, submit: false }, key, headers, sameOrigin: false });
    expect(reused).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_KEY_REUSED" } });

    const duplicate = await call(createRoute, {
      method: "POST",
      json: { ...body, submit: false, data: undefined },
      key,
      headers: { "idempotency-key": "partner-req-0002" },
      sameOrigin: false,
    });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "DUPLICATE_EXTERNAL_REFERENCE" } });

    const consentRow = await t.prisma.consentRecord.findFirst({ where: { applicationId: detail.id } });
    expect(consentRow?.policyVersion).toBe(PRIVACY_POLICY_VERSION);
  });

  it("creates nothing when a one-step submission is invalid, and stores that answer for the key", async () => {
    signedOut();
    const { key, clientId } = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    const { values } = registrationFixture("scuml", (v) => {
      v.nin = "123";
    });
    const body = { serviceSlug: "scuml", submit: true, applicant, consent, data: values };
    const headers = { "idempotency-key": "invalid-0001" };
    const result = await call(createRoute, { method: "POST", json: body, key, headers, sameOrigin: false });
    expect(result).toMatchObject({ status: 422, body: { code: "VALIDATION_FAILED", errors: [{ path: "nin" }] } });
    expect(await t.prisma.registrationApplication.count({ where: { apiClientId: clientId } })).toBe(0);

    const replay = await call(createRoute, { method: "POST", json: body, key, headers, sameOrigin: false });
    expect(replay.status).toBe(422);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");

    // Files not owned by the caller: rolled back and soft-deleted, nothing visible.
    const { values: good } = registrationFixture("scuml");
    const unowned = await call(createRoute, {
      method: "POST",
      json: { ...body, data: good },
      key,
      headers: { "idempotency-key": "invalid-0002" },
      sameOrigin: false,
    });
    expect(unowned).toMatchObject({ status: 422, body: { code: "INVALID_UPLOADS" } });
    const listed = await call(listRoute, { key: (await createApiKey(t.prisma, ["REGISTRATIONS_READ"])).key, sameOrigin: false });
    expect(listed.body!.data).toEqual([]);
  });

  it("requires an Idempotency-Key and the applicant for API clients", async () => {
    signedOut();
    const { key } = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE"]);
    const body = { serviceSlug: "trademark", applicant, consent };
    expect(await call(createRoute, { method: "POST", json: body, key, sameOrigin: false })).toMatchObject({
      status: 400,
      body: { code: "IDEMPOTENCY_KEY_REQUIRED" },
    });
    expect(
      await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent }, key, headers: { "idempotency-key": "missing-applicant" }, sameOrigin: false }),
    ).toMatchObject({ status: 422, body: { errors: [{ path: "applicant" }] } });
    expect(
      await call(createRoute, { method: "POST", json: body, key, headers: { "idempotency-key": "bad key!" }, sameOrigin: false }),
    ).toMatchObject({ status: 400, body: { code: "INVALID_IDEMPOTENCY_KEY" } });
  });

  it("sees only its own applications, and needs the right scope", async () => {
    signedOut();
    const first = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE", "REGISTRATIONS_READ"]);
    const second = await createApiKey(t.prisma, ["REGISTRATIONS_READ"]);
    const created = await call(createRoute, {
      method: "POST",
      json: { serviceSlug: "trademark", applicant, consent },
      key: first.key,
      headers: { "idempotency-key": "own-apps-0001" },
      sameOrigin: false,
    });
    expect(created.status).toBe(201);
    const id = created.body!.data.id;

    const mine = await call(listRoute, { key: first.key, sameOrigin: false });
    expect(mine.body!.data.map((a: { id: string }) => a.id)).toEqual([id]);
    mine.body!.data.forEach((item: unknown) => applicationSummary.parse(item));
    expect(mine.body!.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });

    expect((await call(registrationGet, { key: second.key, params: { id }, sameOrigin: false })).status).toBe(404);
    expect((await call(listRoute, { key: second.key, sameOrigin: false })).body!.data).toEqual([]);
    expect(
      await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", applicant, consent }, key: second.key, headers: { "idempotency-key": "noscope-0001" }, sameOrigin: false }),
    ).toMatchObject({ status: 403, body: { code: "INSUFFICIENT_SCOPE" } });
  });

  it("rejects keys in the URL, malformed, unknown, revoked keys, and keys on staff-only operations", async () => {
    signedOut();
    const { key, keyId } = await createApiKey(t.prisma, ["REGISTRATIONS_READ", "REGISTRATIONS_WRITE"]);
    expect(await call(listRoute, { path: `/api/v1/registrations?api_key=${key}`, sameOrigin: false })).toMatchObject({
      status: 400,
      body: { code: "API_KEY_IN_QUERY" },
    });
    expect((await call(listRoute, { key: "not-a-key", sameOrigin: false })).status).toBe(401);
    expect((await call(listRoute, { key: `${key.slice(0, -4)}AAAA`, sameOrigin: false })).status).toBe(401);
    const id = "0194f3a2-7c1e-7d4b-9a6f-000000000001";
    expect(await call(registrationPatch, { method: "PATCH", key, params: { id }, json: { version: 0, status: "APPROVED" }, sameOrigin: false })).toMatchObject({
      status: 403,
    });
    expect((await call(registrationDelete, { method: "DELETE", key, params: { id }, sameOrigin: false })).status).toBe(403);

    const staff = await createStaff(t.prisma);
    await revokeApiKey(keyId, staff.adminId);
    expect(await call(listRoute, { key, sameOrigin: false })).toMatchObject({ status: 401, body: { code: "API_KEY_REVOKED" } });
  });
});

describe("customers", () => {
  it("draft → save → upload → submit → history, documents and download", async () => {
    const customer = await createCustomer(t.prisma);
    asCustomer(customer);

    const created = await call(createRoute, { method: "POST", json: { serviceSlug: "cac-business-name", consent } });
    expect(created.status).toBe(201);
    const id = created.body!.data.id as string;
    const version = created.body!.data.version as number;

    // Files uploaded through the draft's documents endpoint.
    const upload = async (documentType: string, file: Uint8Array<ArrayBuffer>, name: string, type: string) => {
      const form = new FormData();
      form.set("documentType", documentType);
      form.set("file", new File([file], name, { type }));
      const response = await call(documentsPost, { method: "POST", params: { id }, body: form });
      expect(response.status).toBe(201);
      return response.body!.data.id as string;
    };
    const { values } = registrationFixture("cac-business-name");
    values.ninSlip = [await upload("nin_slip", SAMPLE_FILES.pdf, "nin.pdf", "application/pdf")];
    values.passportPhoto = [await upload("passport_photograph", SAMPLE_FILES.png, "me.png", "image/png")];
    values.signature = [await upload("signature", SAMPLE_FILES.png, "sig.png", "image/png")];

    const saved = await call(draftPut, { method: "PUT", params: { id }, json: { version, data: values } });
    expect(saved.status).toBe(200);
    draftSaved.parse(saved.body!.data);
    expect(saved.body!.data.progress.percent).toBe(100);

    const draft = await call(draftGet, { params: { id } });
    draftView.parse(draft.body!.data);
    expect(draft.body!.data.data.surname).toBe("bello");

    const stale = await call(submitRoute, { method: "POST", params: { id }, json: { version } });
    expect(stale).toMatchObject({ status: 409, body: { code: "VERSION_CONFLICT" } });
    const submitted = await call(submitRoute, { method: "POST", params: { id }, json: { version: saved.body!.data.version } });
    expect(submitted.status).toBe(200);
    expect(applicationDetail.parse(submitted.body!.data).status).toBe("SUBMITTED");

    const history = await call(historyGet, { params: { id } });
    expect(history.body!.data.map((h: { toStatus: string }) => h.toStatus)).toEqual(["DRAFT", "SUBMITTED"]);
    history.body!.data.forEach((entry: unknown) => historyEntry.parse(entry));
    expect(history.body!.data[0]).not.toHaveProperty("internalNote");

    const documents = await call(documentsGet, { params: { id } });
    expect(documents.body!.data).toHaveLength(3);
    documents.body!.data.forEach((doc: unknown) => registrationDocument.parse(doc));

    const cancelled = await call(cancelRoute, { method: "POST", params: { id }, json: { version: submitted.body!.data.version, reason: "Changed my mind" } });
    expect(cancelled).toMatchObject({ status: 200, body: { data: { status: "CANCELLED" } } });
  });

  it("cannot change or delete applications, or see someone else's", async () => {
    const owner = await createCustomer(t.prisma);
    asCustomer(owner);
    const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
    const id = created.body!.data.id as string;
    expect(await call(registrationPatch, { method: "PATCH", params: { id }, json: { version: 0, status: "APPROVED" } })).toMatchObject({
      status: 403,
      body: { code: "FORBIDDEN" },
    });
    expect((await call(registrationDelete, { method: "DELETE", params: { id } })).status).toBe(403);

    asCustomer(await createCustomer(t.prisma));
    for (const handler of [registrationGet, draftGet, historyGet, documentsGet]) {
      expect((await call(handler, { params: { id } })).status).toBe(404);
    }
    expect((await call(draftPut, { method: "PUT", params: { id }, json: { version: 0, data: {} } })).status).toBe(404);
  });

  it("saves as the customer when the browser is also signed in to the staff portal", async () => {
    const customer = await createCustomer(t.prisma);
    asCustomer(customer);
    const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
    const id = created.body!.data.id as string;
    const version = created.body!.data.version as number;

    // Same browser, both cookies: without the header the staff session wins, and the customer's draft is not theirs.
    session.admin = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    expect((await call(draftPut, { method: "PUT", params: { id }, json: { version, data: {} } })).status).toBe(404);

    const customerPage = { "x-smegear-session": "customer" };
    const saved = await call(draftPut, { method: "PUT", params: { id }, headers: customerPage, json: { version, data: {} } });
    expect(saved.status).toBe(200);
    expect((await call(draftGet, { params: { id }, headers: customerPage })).status).toBe(200);

    // The header only picks between sessions the browser holds: it grants nothing on its own.
    session.customer = null;
    expect(await call(draftPut, { method: "PUT", params: { id }, headers: customerPage, json: { version: saved.body!.data.version, data: {} } })).toMatchObject({
      status: 401,
    });
    session.customer = customer;
    session.admin = null;
    expect((await call(listRoute, { headers: { "x-smegear-session": "staff" } })).status).toBe(401);
  });

  it("refuses customer-only fields, cross-site writes and anonymous calls", async () => {
    asCustomer(await createCustomer(t.prisma));
    expect(
      await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent, externalReference: "X-1" } }),
    ).toMatchObject({ status: 422, body: { errors: [{ path: "externalReference" }] } });
    expect((await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent }, sameOrigin: false })).status).toBe(403);
    signedOut();
    expect(await call(listRoute)).toMatchObject({ status: 401, body: { code: "UNAUTHENTICATED" } });
  });
});

describe("request bodies", () => {
  it("answers structured errors for empty, malformed, mistyped, oversized and unexpected bodies", async () => {
    asCustomer(await createCustomer(t.prisma));
    expect(await call(createRoute, { method: "POST" })).toMatchObject({ status: 400, body: { success: false, code: "EMPTY_BODY" } });
    expect(await call(createRoute, { method: "POST", body: "", headers: { "content-type": "application/json" } })).toMatchObject({
      status: 400,
      body: { code: "EMPTY_BODY" },
    });
    expect(await call(createRoute, { method: "POST", body: "{not json", headers: { "content-type": "application/json" } })).toMatchObject({
      status: 400,
      body: { code: "MALFORMED_JSON" },
    });
    expect(await call(createRoute, { method: "POST", body: "serviceSlug=x", headers: { "content-type": "application/x-www-form-urlencoded" } })).toMatchObject({
      status: 415,
    });
    expect(
      await call(createRoute, { method: "POST", body: "{}", headers: { "content-type": "application/json", "content-length": String(10 * 1024 * 1024) } }),
    ).toMatchObject({ status: 413 });
    const unexpected = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent, isAdmin: true } });
    expect(unexpected).toMatchObject({ status: 422, body: { code: "VALIDATION_FAILED" } });
    expect(await call(createRoute, { method: "POST", json: [] })).toMatchObject({ status: 422 });
    expect(await call(createRoute, { method: "POST", json: { serviceSlug: "nope", consent } })).toMatchObject({
      status: 422,
      body: { errors: [{ path: "serviceSlug" }] },
    });
    expect(await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent: { accepted: false, policyVersion: "old" } } })).toMatchObject({
      status: 422,
    });
    expect(await call(listRoute, { path: "/api/v1/registrations?pageSize=1000" })).toMatchObject({ status: 422 });
    expect(await call(registrationGet, { params: { id: "not-a-uuid" } })).toMatchObject({ status: 404 });
  });
});

describe("services", () => {
  it("lists active services and returns a definition", async () => {
    asCustomer(await createCustomer(t.prisma));
    const list = await call(servicesGet);
    expect(list.body!.data).toHaveLength(8);
    list.body!.data.forEach((s: unknown) => serviceSchema.parse(s));
    const one = await call(serviceGet, { params: { slug: "cac-company" } });
    const service = serviceDetailSchema.parse(one.body!.data);
    expect((service.definition as { steps: unknown[] }).steps.length).toBeGreaterThan(0);
    expect((await call(serviceGet, { params: { slug: "unknown" } })).status).toBe(404);
  });
});
