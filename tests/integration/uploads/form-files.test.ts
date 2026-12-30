import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { POST as staffDocumentsPost } from "@/app/api/v1/admin/registrations/[id]/documents/route";
import { PUT as answersPut } from "@/app/api/v1/admin/registrations/[id]/answers/route";
import { POST as documentsPost } from "@/app/api/v1/registrations/[id]/documents/route";
import { GET as formFile } from "@/app/api/v1/registrations/[id]/files/[uploadId]/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { setDocumentStorage } from "@/lib/storage";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { submitApplication } from "@/modules/registrations/applications.service";

import { call, createCustomer, createStaff, ORIGIN, stageFixtureUploads } from "../../support/api";
import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };
const realFetch = globalThis.fetch;

beforeAll(() => {
  setDocumentStorage(memory.storage);
  // The view route fetches the signed link; serve the in-memory files for it.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "storage.test") return realFetch(input, init);
    const publicId = url.pathname.replace(/^\/(raw|image)\//, "");
    const file = memory.files.get(publicId);
    return file ? new Response(file.data as Uint8Array<ArrayBuffer>, { headers: { "content-type": "application/octet-stream" } }) : new Response("missing", { status: 404 });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  setDocumentStorage(undefined);
});

function as(actor: { customer?: SessionState["customer"]; admin?: SessionState["admin"] }) {
  session.customer = actor.customer ?? null;
  session.admin = actor.admin ?? null;
}

/** The view route answers with the file itself, so it is called directly rather than through the JSON helper. */
const view = (id: string, uploadId: string, query = "") =>
  formFile(new Request(`${ORIGIN}/api/v1/registrations/${id}/files/${uploadId}${query}`), { params: Promise.resolve({ id, uploadId }) });

const pdfFile = (name = "cac.pdf") => new File([SAMPLE_FILES.pdf], name, { type: "application/pdf" });
const multipart = (documentType: string, file: File) => {
  const form = new FormData();
  form.set("documentType", documentType);
  form.set("file", file);
  return form;
};

/** A submitted trademark application whose files exist in storage. */
async function submittedTrademark() {
  const customer = await createCustomer(t.prisma);
  as({ customer });
  const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
  const id = created.body!.data.id as string;
  const { values, uploads } = registrationFixture("trademark");
  await stageFixtureUploads(t.prisma, { userId: customer.userId }, uploads);
  for (const upload of uploads) {
    memory.files.set(`test/${upload.id}`, { publicId: `test/${upload.id}`, resourceType: "RAW", format: "pdf", data: SAMPLE_FILES.pdf, mime: "application/pdf" });
  }
  const result = await submitApplication({ type: "USER", id: customer.userId }, { applicationId: id, version: created.body!.data.version, values });
  if (!result.ok) throw new Error(`fixture submit failed: ${result.reason}`);
  return { customer, id, version: result.version, values, cacDocument: (values.cacDocuments as string[])[0]! };
}

describe("viewing a form's files", () => {
  it("shows an attached file to its owner and to staff who may read documents, auditing each view", async () => {
    const { customer, id, cacDocument } = await submittedTrademark();
    const own = await view(id, cacDocument);
    expect(own.status).toBe(200);
    // The type checked when the file was uploaded, not what storage says (the stand-in answers octet-stream).
    const row = await t.prisma.upload.findUniqueOrThrow({ where: { id: cacDocument } });
    expect(own.headers.get("content-type")).toBe(row.detectedMime);
    expect(own.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(own.headers.get("x-content-type-options")).toBe("nosniff");
    expect(own.headers.get("cache-control")).toBe("private, max-age=300");
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(SAMPLE_FILES.pdf);

    as({ customer: await createCustomer(t.prisma) });
    expect((await view(id, cacDocument)).status).toBe(404);

    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    expect((await view(id, cacDocument)).status).toBe(200);
    const views = await t.prisma.auditLog.findMany({ where: { action: "document.viewed", metadata: { path: ["applicationId"], equals: id } }, orderBy: { createdAt: "asc" } });
    expect(views.map((v) => [v.actorType, v.actorId])).toEqual([
      ["USER", customer.userId],
      ["ADMIN", officer.adminId],
    ]);

    // Support staff cannot open identity documents.
    as({ admin: await createStaff(t.prisma, "SUPPORT") });
    expect((await view(id, cacDocument)).status).toBe(403);

    // The file's application must match: an id from another application finds nothing.
    as({ customer });
    const other = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
    const otherId = other.body!.data.id as string;
    expect((await view(otherId, cacDocument)).status).toBe(404);

    // Storage failing is a 502, not a broken file.
    memory.files.delete(`test/${cacDocument}`);
    const failed = await view(id, cacDocument);
    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({ code: "STORAGE_FAILED" });
  });

  it("shows a file not yet submitted only to whoever uploaded it, choosing the session by ?session=", async () => {
    const customer = await createCustomer(t.prisma);
    as({ customer });
    const created = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
    const id = created.body!.data.id as string;
    const uploaded = await call(documentsPost, { method: "POST", params: { id }, body: multipart("cac_document", pdfFile()) });
    expect(uploaded.status).toBe(201);
    const uploadId = uploaded.body!.data.id as string;

    expect((await view(id, uploadId)).status).toBe(200);
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    expect((await view(id, uploadId)).status).toBe(404);

    // Signed in to both portals: the staff session wins unless the link names the customer's.
    as({ customer, admin: officer });
    expect((await view(id, uploadId)).status).toBe(404);
    const chosen = await view(id, uploadId, "?session=customer");
    expect(chosen.status).toBe(200);
    // Nothing was attached, so nothing to audit.
    expect(await t.prisma.auditLog.count({ where: { action: "document.viewed", entityId: uploadId } })).toBe(0);
  });
});

describe("staff replacing a file while amending", () => {
  it("attaches the new file and keeps the old one as history; nothing is removed without a replacement", async () => {
    const { id, version, values, cacDocument } = await submittedTrademark();
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });

    const replacement = await call(staffDocumentsPost, { method: "POST", params: { id }, body: multipart("cac_document", pdfFile("better-scan.pdf")) });
    expect(replacement.status, JSON.stringify(replacement.body)).toBe(201);
    const newId = replacement.body!.data.id as string;
    // The new file can be previewed before it is saved, by the staff member who uploaded it.
    expect((await view(id, newId)).status).toBe(200);

    const amended = await call(answersPut, { method: "PUT", params: { id }, json: { version, data: { ...values, cacDocuments: [newId] } } });
    expect(amended.status, JSON.stringify(amended.body)).toBe(200);
    expect(amended.body!.data.changed).toEqual(["cacDocuments"]);

    const oldDoc = await t.prisma.registrationDocument.findFirstOrThrow({ where: { applicationId: id, uploadId: cacDocument } });
    const newDoc = await t.prisma.registrationDocument.findFirstOrThrow({ where: { applicationId: id, uploadId: newId } });
    expect(oldDoc.supersededById).toBe(newDoc.id);
    // The applicant's original is kept, not deleted.
    expect(await t.prisma.upload.findUniqueOrThrow({ where: { id: cacDocument } })).toMatchObject({ status: "ATTACHED", deletedAt: null });
    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.amended", entityId: id } });
    expect(audit?.metadata).toMatchObject({ documentsReplaced: 1 });

    // Adding a second file is fine; taking one away without a replacement is not.
    const extra = await call(staffDocumentsPost, { method: "POST", params: { id }, body: multipart("cac_document", pdfFile("status-report.pdf")) });
    const extraId = extra.body!.data.id as string;
    const added = await call(answersPut, { method: "PUT", params: { id }, json: { version: version + 1, data: { ...values, cacDocuments: [newId, extraId] } } });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const current = await t.prisma.registrationDocument.count({ where: { applicationId: id, supersededById: null } });
    const removed = await call(answersPut, { method: "PUT", params: { id }, json: { version: version + 2, data: { ...values, cacDocuments: [extraId] } } });
    expect(removed).toMatchObject({ status: 422, body: { code: "INVALID_UPLOADS" } });
    expect(JSON.stringify(removed.body)).toContain("removed without a replacement");
    expect(await t.prisma.registrationDocument.count({ where: { applicationId: id, supersededById: null } })).toBe(current);
  });

  it("is only for staff who may amend, and only while the application can be amended", async () => {
    const { id } = await submittedTrademark();
    as({ admin: await createStaff(t.prisma, "REVIEWER") });
    expect((await call(staffDocumentsPost, { method: "POST", params: { id }, body: multipart("cac_document", pdfFile()) })).status).toBe(403);

    // A draft is its owner's to change, not something staff amend.
    const customer = await createCustomer(t.prisma);
    as({ customer });
    const draft = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent } });
    as({ admin: await createStaff(t.prisma, "REGISTRATION_OFFICER") });
    const refused = await call(staffDocumentsPost, { method: "POST", params: { id: draft.body!.data.id as string }, body: multipart("cac_document", pdfFile()) });
    expect(refused).toMatchObject({ status: 409, body: { code: "INVALID_STATUS" } });
    // Customers have no such endpoint.
    as({ customer });
    expect((await call(staffDocumentsPost, { method: "POST", params: { id }, body: multipart("cac_document", pdfFile()) })).status).toBe(401);
  });
});
