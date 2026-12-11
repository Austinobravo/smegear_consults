import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setDocumentStorage } from "@/lib/storage";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, saveDraft, submitApplication } from "@/modules/registrations/applications.service";
import {
  cleanupUploads,
  deleteUpload,
  documentLink,
  MAX_STAGED_UPLOADS,
  stageUpload,
  uploadLink,
} from "@/modules/uploads/uploads.service";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { documentTypesOf } from "@/registration-engine/documents";

import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();

beforeAll(() => setDocumentStorage(memory.storage));
afterAll(() => setDocumentStorage(undefined));
beforeEach(() => {
  memory.state.failPuts = 0;
  memory.state.failRemoves = 0;
  memory.state.putThenFail = false;
});

async function newUser(): Promise<RegistrationActor> {
  const user = await t.prisma.user.create({
    data: { email: uniqueEmail("uploader"), passwordHash: "x", fullName: "Uploader", emailVerifiedAt: new Date() },
  });
  return { type: "USER", id: user.id };
}

async function newDraft(actor: RegistrationActor, slug = "cac-business-name") {
  const draft = await createDraft(actor, { serviceSlug: slug });
  if (!draft.ok) throw new Error(draft.reason);
  return draft;
}

const pdf = (extra: Partial<Parameters<typeof stageUpload>[1]> = {}) => ({
  filename: "NIN slip.pdf",
  declaredType: "application/pdf",
  data: SAMPLE_FILES.pdf,
  documentType: "nin_slip",
  ...extra,
});

describe("staging uploads", () => {
  it("stores a valid file privately in a folder for its application and records its metadata", async () => {
    const actor = await newUser();
    const draft = await newDraft(actor);
    const result = await stageUpload(actor, pdf({ applicationId: draft.applicationId }));
    if (!result.ok) throw new Error(result.reason);

    const row = await t.prisma.upload.findUniqueOrThrow({ where: { id: result.upload.id } });
    expect(row).toMatchObject({
      status: "STAGED",
      resourceType: "RAW",
      format: "pdf",
      detectedMime: "application/pdf",
      originalFilename: "NIN slip.pdf",
      ownerUserId: actor.id,
      applicationId: draft.applicationId,
      documentType: "nin_slip",
      bytes: SAMPLE_FILES.pdf.byteLength,
    });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row.cloudinaryPublicId).toBe(`smegear/applications/${draft.reference}/nin_slip/${row.id}.pdf`);
    expect(row.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(memory.files.get(row.cloudinaryPublicId)?.data).toEqual(SAMPLE_FILES.pdf);
  });

  it("stages a file without an application in the staging folder", async () => {
    const actor = await newUser();
    const result = await stageUpload(actor, pdf({ filename: "x.png", data: SAMPLE_FILES.png, declaredType: "image/png", documentType: "passport_photograph" }));
    if (!result.ok) throw new Error(result.reason);
    const row = await t.prisma.upload.findUniqueOrThrow({ where: { id: result.upload.id } });
    expect(row.cloudinaryPublicId).toBe(`smegear/staging/passport_photograph/${row.id}`);
    expect(row.resourceType).toBe("IMAGE");
  });

  it("rejects unsupported, disguised and unacceptable files with a reason", async () => {
    const actor = await newUser();
    const draft = await newDraft(actor);
    const exe = await stageUpload(actor, pdf({ applicationId: draft.applicationId, data: SAMPLE_FILES.exe }));
    expect(exe).toMatchObject({ ok: false, reason: "invalid_file", rejection: "unsupported_content" });
    // passport photographs take images only.
    const wrongKind = await stageUpload(actor, pdf({ applicationId: draft.applicationId, documentType: "passport_photograph" }));
    expect(wrongKind).toMatchObject({ ok: false, reason: "invalid_file", rejection: "not_accepted" });
    const big = new Uint8Array(8 * 1024 * 1024 + 1);
    big.set(SAMPLE_FILES.pdf);
    expect(await stageUpload(actor, pdf({ applicationId: draft.applicationId, data: big }))).toMatchObject({
      ok: false,
      rejection: "too_large",
    });
    expect(await t.prisma.upload.count({ where: { ownerUserId: actor.id } })).toBe(0);
  });

  it("rejects document types the service does not ask for", async () => {
    const actor = await newUser();
    const draft = await newDraft(actor);
    expect(await stageUpload(actor, pdf({ applicationId: draft.applicationId, documentType: "product_artwork" }))).toEqual({
      ok: false,
      reason: "invalid_document_type",
    });
    expect(await stageUpload(actor, pdf({ documentType: "not_a_document" }))).toEqual({ ok: false, reason: "invalid_document_type" });
    // Every document type of every service has at least one accepted format.
    for (const kinds of documentTypesOf(getServiceDefinition("nafdac")).values()) expect(kinds.length).toBeGreaterThan(0);
  });

  it("refuses another applicant's application, and applications no longer in draft", async () => {
    const owner = await newUser();
    const draft = await newDraft(owner);
    const other = await newUser();
    expect(await stageUpload(other, pdf({ applicationId: draft.applicationId }))).toEqual({ ok: false, reason: "not_found" });
    await t.prisma.registrationApplication.update({ where: { id: draft.applicationId }, data: { status: "CANCELLED" } });
    expect(await stageUpload(owner, pdf({ applicationId: draft.applicationId }))).toEqual({ ok: false, reason: "invalid_status" });
  });

  it("marks the upload FAILED when storage fails, and cleanup removes anything that arrived", async () => {
    const actor = await newUser();
    memory.state.failPuts = 1;
    expect(await stageUpload(actor, pdf())).toEqual({ ok: false, reason: "storage_failed" });
    memory.state.putThenFail = true;
    expect(await stageUpload(actor, pdf())).toEqual({ ok: false, reason: "storage_failed" });
    memory.state.putThenFail = false;

    const failed = await t.prisma.upload.findMany({ where: { ownerUserId: actor.id } });
    expect(failed.map((u) => u.status)).toEqual(["FAILED", "FAILED"]);
    expect(failed.some((u) => memory.files.has(u.cloudinaryPublicId))).toBe(true);

    await cleanupUploads();
    const after = await t.prisma.upload.findMany({ where: { ownerUserId: actor.id } });
    expect(after.every((u) => u.status === "DELETED" && u.deletedAt !== null)).toBe(true);
    expect(after.some((u) => memory.files.has(u.cloudinaryPublicId))).toBe(false);
  });

  it("reports when storage is not configured", async () => {
    setDocumentStorage(null);
    try {
      expect(await stageUpload(await newUser(), pdf())).toEqual({ ok: false, reason: "storage_unavailable" });
    } finally {
      setDocumentStorage(memory.storage);
    }
  });

  it("limits how many files one applicant can hold staged", async () => {
    const actor = await newUser();
    const now = Date.now();
    await t.prisma.upload.createMany({
      data: Array.from({ length: MAX_STAGED_UPLOADS }, (_, i) => ({
        cloudinaryPublicId: `test/quota-${actor.id}-${i}`,
        resourceType: "RAW" as const,
        format: "pdf",
        bytes: 1,
        sha256: "0".repeat(64),
        detectedMime: "application/pdf",
        originalFilename: "x.pdf",
        ownerUserId: actor.id,
        expiresAt: new Date(now + 3_600_000),
      })),
    });
    expect(await stageUpload(actor, pdf())).toEqual({ ok: false, reason: "too_many_staged" });
  });
});

describe("deleting and cleaning up", () => {
  it("lets the owner delete a staged file, but not an attached one or someone else's", async () => {
    const actor = await newUser();
    const staged = await stageUpload(actor, pdf());
    if (!staged.ok) throw new Error(staged.reason);
    const other = await newUser();
    expect(await deleteUpload(other, staged.upload.id)).toEqual({ ok: false, reason: "not_found" });
    expect(await deleteUpload(actor, staged.upload.id)).toEqual({ ok: true });
    const row = await t.prisma.upload.findUniqueOrThrow({ where: { id: staged.upload.id } });
    expect(row.status).toBe("DELETED");
    expect(row.deletedAt).not.toBeNull();
    expect(memory.files.has(row.cloudinaryPublicId)).toBe(false);
    expect(await deleteUpload(actor, staged.upload.id)).toEqual({ ok: false, reason: "not_found" });

    const attached = await stageUpload(actor, pdf());
    if (!attached.ok) throw new Error(attached.reason);
    await t.prisma.upload.update({ where: { id: attached.upload.id }, data: { status: "ATTACHED" } });
    expect(await deleteUpload(actor, attached.upload.id)).toEqual({ ok: false, reason: "invalid_status" });
  });

  it("retries a deletion whose storage removal failed", async () => {
    const actor = await newUser();
    const staged = await stageUpload(actor, pdf());
    if (!staged.ok) throw new Error(staged.reason);
    memory.state.failRemoves = 1;
    expect(await deleteUpload(actor, staged.upload.id)).toEqual({ ok: true });
    const pending = await t.prisma.upload.findUniqueOrThrow({ where: { id: staged.upload.id } });
    expect([pending.status, pending.deletedAt]).toEqual(["DELETED", null]);
    // Cannot be attached while its removal is pending.
    expect(await uploadLink(actor, staged.upload.id)).toEqual({ ok: false, reason: "not_found" });

    await cleanupUploads();
    const done = await t.prisma.upload.findUniqueOrThrow({ where: { id: staged.upload.id } });
    expect(done.deletedAt).not.toBeNull();
    expect(memory.files.has(done.cloudinaryPublicId)).toBe(false);
  });

  it("removes expired staged files and leaves live and attached ones", async () => {
    const actor = await newUser();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await stageUpload(actor, pdf());
      if (!r.ok) throw new Error(r.reason);
      ids.push(r.upload.id);
    }
    const [expired, live, attached] = ids as [string, string, string];
    await t.prisma.upload.update({ where: { id: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await t.prisma.upload.update({ where: { id: attached }, data: { status: "ATTACHED", expiresAt: null } });

    memory.state.failRemoves = 1; // the first removal fails and is retried on the next run
    const first = await cleanupUploads();
    expect(first.failed).toBeGreaterThanOrEqual(1);
    await cleanupUploads();

    const rows = new Map((await t.prisma.upload.findMany({ where: { id: { in: ids } } })).map((u) => [u.id, u]));
    expect(rows.get(expired)).toMatchObject({ status: "DELETED" });
    expect(rows.get(expired)!.deletedAt).not.toBeNull();
    expect(rows.get(live)!.status).toBe("STAGED");
    expect(rows.get(attached)!.status).toBe("ATTACHED");
    expect(memory.files.has(rows.get(live)!.cloudinaryPublicId)).toBe(true);
  });
});

describe("files at submission", () => {
  it("attaches files uploaded for the application and refuses files meant for another", async () => {
    const actor = await newUser();
    const { values, uploads } = registrationFixture("cac-business-name");
    const draft = await newDraft(actor);
    const elsewhere = await newDraft(actor);

    // Upload each file for real; one of them for a different application.
    const realIds = new Map<string, string>();
    for (const fixture of uploads) {
      const isImage = fixture.mime.startsWith("image/");
      const field = Object.entries(values).find(([, v]) => Array.isArray(v) && v.includes(fixture.id))![0];
      const documentType = { ninSlip: "nin_slip", passportPhoto: "passport_photograph", signature: "signature" }[field]!;
      const staged = await stageUpload(actor, {
        filename: isImage ? "photo.png" : "doc.pdf",
        declaredType: fixture.mime,
        data: isImage ? SAMPLE_FILES.png : SAMPLE_FILES.pdf,
        documentType,
        applicationId: field === "signature" ? elsewhere.applicationId : draft.applicationId,
      });
      if (!staged.ok) throw new Error(staged.reason);
      realIds.set(field, staged.upload.id);
    }
    for (const [field, id] of realIds) values[field] = [id];

    const saved = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values });
    if (!saved.ok) throw new Error(saved.reason);
    const refused = await submitApplication(actor, { applicationId: draft.applicationId, version: saved.version });
    expect(refused).toMatchObject({ ok: false, reason: "invalid_uploads", issues: [{ path: "signature" }] });

    // Re-uploaded for the right application, it goes through.
    const again = await stageUpload(actor, {
      filename: "photo.png",
      declaredType: "image/png",
      data: SAMPLE_FILES.png,
      documentType: "signature",
      applicationId: draft.applicationId,
    });
    if (!again.ok) throw new Error(again.reason);
    values.signature = [again.upload.id];
    const resaved = await saveDraft(actor, { applicationId: draft.applicationId, version: saved.version, values });
    if (!resaved.ok) throw new Error(resaved.reason);
    expect(await submitApplication(actor, { applicationId: draft.applicationId, version: resaved.version })).toMatchObject({
      ok: true,
      documents: 3,
    });
  });

  it("refuses a file uploaded as a different document type", async () => {
    const actor = await newUser();
    const draft = await newDraft(actor);
    const { values } = registrationFixture("cac-business-name");
    const ids: Record<string, string> = {};
    for (const [field, documentType, isImage] of [
      ["ninSlip", "signature", true], // a signature-type upload used as the NIN slip
      ["passportPhoto", "passport_photograph", true],
      ["signature", "signature", true],
    ] as const) {
      const staged = await stageUpload(actor, {
        filename: isImage ? "a.png" : "a.pdf",
        data: isImage ? SAMPLE_FILES.png : SAMPLE_FILES.pdf,
        documentType,
        applicationId: draft.applicationId,
      });
      if (!staged.ok) throw new Error(staged.reason);
      ids[field] = staged.upload.id;
    }
    for (const [field, id] of Object.entries(ids)) values[field] = [id];
    const saved = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values });
    if (!saved.ok) throw new Error(saved.reason);
    expect(await submitApplication(actor, { applicationId: draft.applicationId, version: saved.version })).toMatchObject({
      ok: false,
      reason: "invalid_uploads",
      issues: [{ path: "nin_slip" }],
    });
  });
});

describe("signed links", () => {
  async function submittedWithDocuments() {
    const actor = await newUser();
    const { values, uploads } = registrationFixture("trademark");
    await t.prisma.upload.createMany({
      data: uploads.map((u) => ({
        id: u.id,
        cloudinaryPublicId: `test/${u.id}`,
        resourceType: "IMAGE" as const,
        format: "png",
        bytes: 1,
        sha256: "0".repeat(64),
        detectedMime: u.mime,
        originalFilename: "x",
        ownerUserId: actor.id,
        expiresAt: new Date(Date.now() + 3_600_000),
      })),
    });
    const draft = await newDraft(actor, "trademark");
    const saved = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values });
    if (!saved.ok) throw new Error(saved.reason);
    const submitted = await submitApplication(actor, { applicationId: draft.applicationId, version: saved.version });
    if (!submitted.ok) throw new Error(submitted.reason);
    const document = await t.prisma.registrationDocument.findFirstOrThrow({ where: { applicationId: draft.applicationId } });
    return { actor, document };
  }

  it("issues a short-lived link to the owner and to staff with documents.read, and audits it", async () => {
    const { actor, document } = await submittedWithDocuments();
    const owner = await documentLink({ kind: "owner", actor }, document.id);
    if (!owner.ok) throw new Error(owner.reason);
    expect(owner.url).toContain(`test/`);
    const ttl = owner.expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(250_000);
    expect(ttl).toBeLessThanOrEqual(300_000);

    const staff = await documentLink({ kind: "staff", adminId: "00000000-0000-7000-8000-000000000001", permissions: new Set(["documents.read"]) }, document.id);
    expect(staff.ok).toBe(true);
    const audits = await t.prisma.auditLog.findMany({ where: { action: "document.link_issued", entityId: document.id } });
    expect(audits.map((a) => a.actorType).sort()).toEqual(["ADMIN", "USER"]);
  });

  it("refuses other applicants and staff without permission", async () => {
    const { document } = await submittedWithDocuments();
    expect(await documentLink({ kind: "owner", actor: await newUser() }, document.id)).toEqual({ ok: false, reason: "not_found" });
    expect(
      await documentLink({ kind: "staff", adminId: "00000000-0000-7000-8000-000000000001", permissions: new Set(["registrations.read"]) }, document.id),
    ).toEqual({ ok: false, reason: "forbidden" });
  });

  it("links an owner to their own staged upload only", async () => {
    const actor = await newUser();
    const staged = await stageUpload(actor, pdf());
    if (!staged.ok) throw new Error(staged.reason);
    expect((await uploadLink(actor, staged.upload.id)).ok).toBe(true);
    expect(await uploadLink(await newUser(), staged.upload.id)).toEqual({ ok: false, reason: "not_found" });
  });
});

