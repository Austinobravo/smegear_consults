import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { PATCH as documentReview } from "@/app/api/v1/admin/documents/[id]/route";
import { DELETE as withdrawRoute } from "@/app/api/v1/admin/registrations/[id]/issued-documents/[documentId]/route";
import { POST as issueRoute } from "@/app/api/v1/admin/registrations/[id]/issued-documents/route";
import { PUT as numberRoute } from "@/app/api/v1/admin/registrations/[id]/registration-number/route";
import { GET as documentDownload } from "@/app/api/v1/documents/[id]/download/route";
import { GET as documentsGet } from "@/app/api/v1/registrations/[id]/documents/route";
import { GET as registrationGet, PATCH as registrationPatch } from "@/app/api/v1/registrations/[id]/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { setDocumentStorage } from "@/lib/storage";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { applicationDetail, registrationDocument } from "@/modules/registrations/contracts";

import { call, createApiKey, createStaff, stageFixtureUploads } from "../../support/api";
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

function as(admin: SessionState["admin"]) {
  session.customer = null;
  session.admin = admin;
}

const pdf = (name = "certificate.pdf") => new File([SAMPLE_FILES.pdf], name, { type: "application/pdf" });

function issueForm(documentType: string, file: File = pdf()) {
  const form = new FormData();
  form.set("documentType", documentType);
  form.set("file", file);
  return form;
}

/** A business-name registration submitted by an API partner, moved by staff to `to`. */
async function partnerApplication(to: "UNDER_REVIEW" | "APPROVED") {
  session.customer = null;
  session.admin = null;
  const partner = await createApiKey(t.prisma, ["REGISTRATIONS_WRITE", "REGISTRATIONS_READ"]);
  const { values, uploads } = registrationFixture("cac-business-name");
  await stageFixtureUploads(t.prisma, { apiClientId: partner.clientId }, uploads);
  const created = await call(createRoute, {
    method: "POST",
    json: { serviceSlug: "cac-business-name", submit: true, applicant, consent, data: values },
    headers: { "idempotency-key": `issued-${partner.clientId}` },
    key: partner.key,
    sameOrigin: false,
  });
  expect(created.status).toBe(201);
  const id = created.body!.data.id as string;
  let version = created.body!.data.version as number;
  const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
  as(officer);
  for (const status of to === "APPROVED" ? (["UNDER_REVIEW", "APPROVED"] as const) : (["UNDER_REVIEW"] as const)) {
    const moved = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status } });
    expect(moved.status).toBe(200);
    version = moved.body!.data.version;
  }
  return { id, version, partner, officer };
}

describe("issued documents and completion", () => {
  it("staff attach the certificate, complete with the BN number, and the partner downloads it", async () => {
    const { id, version, partner, officer } = await partnerApplication("APPROVED");

    const attached = await call(issueRoute, { method: "POST", params: { id }, body: issueForm("cac_certificate") });
    expect(attached.status).toBe(201);
    const certificate = registrationDocument.parse(attached.body!.data);
    expect(certificate).toMatchObject({ documentType: "cac_certificate", source: "issued", reviewStatus: "ACCEPTED" });
    expect((await call(issueRoute, { method: "POST", params: { id }, body: issueForm("status_report", pdf("status.pdf")) })).status).toBe(201);

    // Completing needs the number.
    const missing = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "COMPLETED" } });
    expect(missing.status).toBe(422);
    expect(missing.body!.errors).toEqual([expect.objectContaining({ path: "registrationNumber", message: expect.stringContaining("BN number") })]);
    const completed = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "COMPLETED", registrationNumber: " bn 1234567 " } });
    expect(completed.status).toBe(200);

    // The completion email carries the number; the status history and audit log record it.
    const email = await t.prisma.emailOutbox.findFirstOrThrow({ where: { template: "application.status_changed", toEmail: applicant.email }, orderBy: { createdAt: "desc" } });
    expect(email.payload).toMatchObject({ status: "COMPLETED", registrationNumber: "BN 1234567" });
    expect(await t.prisma.auditLog.count({ where: { entityId: id, action: "registration.document_issued", actorId: officer.adminId } })).toBe(2);

    // The partner sees the number and the issued documents, and can download them.
    session.admin = null;
    const detail = await call(registrationGet, { params: { id }, key: partner.key, sameOrigin: false });
    expect(applicationDetail.parse(detail.body!.data)).toMatchObject({ status: "COMPLETED", registrationNumber: "BN 1234567" });
    const issued = await call(documentsGet, { params: { id }, path: `/api/v1/registrations/${id}/documents?source=issued`, key: partner.key, sameOrigin: false });
    expect(issued.status).toBe(200);
    expect(issued.body!.data.map((d: { documentType: string }) => d.documentType).sort()).toEqual(["cac_certificate", "status_report"]);
    const theirs = await call(documentsGet, { params: { id }, path: `/api/v1/registrations/${id}/documents?source=applicant`, key: partner.key, sameOrigin: false });
    expect(theirs.body!.data.every((d: { source: string }) => d.source === "applicant")).toBe(true);
    expect(theirs.body!.data.length).toBeGreaterThan(0);
    // A full URL, built from APP_BASE_URL, that partners can use as given.
    expect(certificate.downloadUrl).toBe(`http://localhost:3000/api/v1/documents/${certificate.id}/download`);
    const download = await call(documentDownload, { params: { id: certificate.id }, key: partner.key, sameOrigin: false });
    expect(download.status).toBe(303);
  });

  it("replaces a document of the same type, allows several others, and withdraws by mistake", async () => {
    const { id } = await partnerApplication("APPROVED");
    const first = await call(issueRoute, { method: "POST", params: { id }, body: issueForm("cac_certificate", pdf("draft.pdf")) });
    const second = await call(issueRoute, { method: "POST", params: { id }, body: issueForm("cac_certificate", pdf("final.pdf")) });
    expect(second.status).toBe(201);
    expect(second.body!.message).toBe("Document replaced.");
    await call(issueRoute, { method: "POST", params: { id }, body: issueForm("other_document", pdf("a.pdf")) });
    await call(issueRoute, { method: "POST", params: { id }, body: issueForm("other_document", pdf("b.pdf")) });

    const list = async () => (await call(documentsGet, { params: { id }, path: `/api/v1/registrations/${id}/documents?source=issued` })).body!.data as { id: string; filename: string; documentType: string }[];
    expect((await list()).map((d) => d.filename).sort()).toEqual(["a.pdf", "b.pdf", "final.pdf"]);
    expect((await t.prisma.registrationDocument.findUniqueOrThrow({ where: { id: first.body!.data.id } })).supersededById).toBe(second.body!.data.id);

    const other = (await list()).find((d) => d.filename === "a.pdf")!;
    const upload = await t.prisma.registrationDocument.findUniqueOrThrow({ where: { id: other.id }, select: { upload: true } });
    expect(memory.files.has(upload.upload.cloudinaryPublicId)).toBe(true);
    expect((await call(withdrawRoute, { method: "DELETE", params: { id, documentId: other.id } })).status).toBe(204);
    expect((await list()).map((d) => d.filename).sort()).toEqual(["b.pdf", "final.pdf"]);
    expect(memory.files.has(upload.upload.cloudinaryPublicId)).toBe(false);
    expect((await call(withdrawRoute, { method: "DELETE", params: { id, documentId: other.id } })).status).toBe(404);
    // The withdrawn document can no longer be downloaded.
    expect((await call(documentDownload, { params: { id: other.id } })).status).toBe(404);
  });

  it("is refused before approval, for unknown types and bad files, without the permission, and to API keys", async () => {
    const { id, partner } = await partnerApplication("UNDER_REVIEW");
    const early = await call(issueRoute, { method: "POST", params: { id }, body: issueForm("cac_certificate") });
    expect(early.status).toBe(409);
    expect(early.body!.code).toBe("INVALID_STATUS");

    const approved = await partnerApplication("APPROVED");
    const wrongType = await call(issueRoute, { method: "POST", params: { id: approved.id }, body: issueForm("nafdac_certificate") });
    expect(wrongType.status).toBe(422);
    expect(wrongType.body!.errors![0]!.path).toBe("documentType");
    const fake = await call(issueRoute, { method: "POST", params: { id: approved.id }, body: issueForm("cac_certificate", new File(["not a pdf"], "x.pdf", { type: "application/pdf" })) });
    expect(fake.status).toBe(422);
    expect(fake.body!.code).toBe("INVALID_FILE");

    as(await createStaff(t.prisma, "REVIEWER"));
    expect((await call(issueRoute, { method: "POST", params: { id: approved.id }, body: issueForm("cac_certificate") })).status).toBe(403);
    expect((await call(numberRoute, { method: "PUT", params: { id: approved.id }, json: { registrationNumber: "BN1" } })).status).toBe(403);

    session.admin = null;
    const viaKey = await call(issueRoute, { method: "POST", params: { id: approved.id }, body: issueForm("cac_certificate"), key: partner.key, sameOrigin: false });
    expect(viaKey.status).toBe(403);
    expect(viaKey.body!.code).toBe("API_KEY_NOT_ALLOWED");
  });

  it("the number is only accepted on completion, and can be corrected afterwards", async () => {
    const { id, version } = await partnerApplication("APPROVED");
    // Not with other statuses.
    const early = await partnerApplication("UNDER_REVIEW");
    const wrong = await call(registrationPatch, { method: "PATCH", params: { id: early.id }, json: { version: early.version, status: "APPROVED", registrationNumber: "BN1234567" } });
    expect(wrong.status).toBe(422);
    expect((await call(numberRoute, { method: "PUT", params: { id: early.id }, json: { registrationNumber: "BN1234567" } })).status).toBe(409);

    const invalid = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "COMPLETED", registrationNumber: "<script>" } });
    expect(invalid.status).toBe(422);
    expect((await call(registrationPatch, { method: "PATCH", params: { id }, json: { version, status: "COMPLETED", registrationNumber: "BN1234567" } })).status).toBe(200);

    const corrected = await call(numberRoute, { method: "PUT", params: { id }, json: { registrationNumber: "bn7654321" } });
    expect(corrected.status).toBe(200);
    expect(corrected.body!.data.registrationNumber).toBe("BN7654321");
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id } })).registrationNumber).toBe("BN7654321");
    expect(await t.prisma.auditLog.count({ where: { entityId: id, action: "registration.number_recorded" } })).toBe(1);
  });

  it("issued documents are not reviewed like the applicant's", async () => {
    const { id } = await partnerApplication("APPROVED");
    const attached = await call(issueRoute, { method: "POST", params: { id }, body: issueForm("cac_certificate") });
    const reviewed = await call(documentReview, { method: "PATCH", params: { id: attached.body!.data.id }, json: { status: "REJECTED", note: "x" } });
    expect(reviewed.status).toBe(404);
  });
});
