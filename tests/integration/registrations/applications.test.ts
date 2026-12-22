import { createHash, randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { fieldContext, getCipher, keyed } from "@/lib/crypto";
import type { RegistrationActor } from "@/modules/registrations/actor";
import {
  cancelApplication,
  createDraft,
  loadDraft,
  saveDraft,
  submitApplication,
} from "@/modules/registrations/applications.service";
import { REFERENCE_PATTERN } from "@/modules/registrations/reference";
import { type ServiceSlug, SERVICE_SLUGS } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";
import type { FormValues } from "@/registration-engine/types";

import { type FixtureUpload, registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();

async function newUser(): Promise<RegistrationActor> {
  const user = await t.prisma.user.create({
    data: { email: uniqueEmail("applicant"), passwordHash: "not-a-real-hash", fullName: "Test Applicant", emailVerifiedAt: new Date() },
  });
  return { type: "USER", id: user.id };
}

async function stage(
  actor: RegistrationActor,
  uploads: readonly FixtureUpload[],
  { expiresAt = new Date(Date.now() + 3_600_000) }: { expiresAt?: Date } = {},
) {
  await t.prisma.upload.createMany({
    data: uploads.map((u) => ({
      id: u.id,
      cloudinaryPublicId: `test/${u.id}`,
      resourceType: u.mime.startsWith("image/") ? ("IMAGE" as const) : ("RAW" as const),
      format: u.mime.split("/")[1]!,
      bytes: 1024,
      sha256: createHash("sha256").update(u.id).digest("hex"),
      detectedMime: u.mime,
      originalFilename: "file",
      status: "STAGED" as const,
      ownerUserId: actor.type === "USER" ? actor.id : null,
      expiresAt,
    })),
  });
}

async function draftWith(slug: ServiceSlug, actor: RegistrationActor, values: FormValues) {
  const draft = await createDraft(actor, { serviceSlug: slug, meta: uniqueMeta() });
  if (!draft.ok) throw new Error(`createDraft failed: ${draft.reason}`);
  const saved = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!saved.ok) throw new Error(`saveDraft failed: ${saved.reason}`);
  return { ...draft, version: saved.version, progress: saved.progress };
}

/** A user with a saved, complete draft whose files are staged. */
async function readyToSubmit(slug: ServiceSlug, change?: (v: FormValues) => void) {
  const actor = await newUser();
  const { values, uploads } = registrationFixture(slug, change);
  await stage(actor, uploads);
  const draft = await draftWith(slug, actor, values);
  return { actor, values, uploads, draft };
}

describe("registration applications", () => {
  describe.each(SERVICE_SLUGS)("%s", (slug) => {
    it("goes from draft to submitted, writing rows and attaching every file", async () => {
      const { actor, values, uploads, draft } = await readyToSubmit(slug);
      expect(draft.reference).toMatch(REFERENCE_PATTERN);
      expect(draft.progress.percent).toBe(100);

      const loaded = await loadDraft(actor, draft.applicationId);
      expect(loaded.ok && loaded.values).toEqual(values);

      const submitted = await submitApplication(actor, {
        applicationId: draft.applicationId,
        version: draft.version,
        meta: uniqueMeta(),
      });
      expect(submitted).toEqual({ ok: true, resubmitted: false, reference: draft.reference, version: draft.version + 1, documents: uploads.length });

      const application = await t.prisma.registrationApplication.findUniqueOrThrow({
        where: { id: draft.applicationId },
        include: { statusHistory: { orderBy: { createdAt: "asc" } }, documents: true, definitionVersion: true },
      });
      expect(application.status).toBe("SUBMITTED");
      expect(application.submittedAt).not.toBeNull();
      expect(application.draftData).toBeNull();
      expect(application.definitionVersion.version).toBe(getServiceDefinition(slug).version);
      expect(application.statusHistory.map((h) => [h.fromStatus, h.toStatus])).toEqual([
        [null, "DRAFT"],
        ["DRAFT", "SUBMITTED"],
      ]);
      expect(application.documents.map((d) => d.uploadId).sort()).toEqual(uploads.map((u) => u.id).sort());
      const statuses = await t.prisma.upload.findMany({ where: { id: { in: uploads.map((u) => u.id) } } });
      expect(statuses.every((u) => u.status === "ATTACHED" && u.expiresAt === null)).toBe(true);

      const audit = await t.prisma.auditLog.findFirst({
        where: { action: "registration.submitted", entityId: draft.applicationId },
      });
      expect(audit?.actorId).toBe(actor.id);
      expect(JSON.stringify(audit?.metadata)).not.toMatch(/\d{11}/);
    }, 60_000);
  });

  it("stores the CAC company structure", async () => {
    const { actor, draft } = await readyToSubmit("cac-company");
    await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version });
    const persons = await t.prisma.person.findMany({
      where: { applicationId: draft.applicationId },
      include: { director: true, shareholder: true, witness: true, residentialAddress: true, documents: true },
      orderBy: { position: "asc" },
    });
    expect(persons.filter((p) => p.director)).toHaveLength(2);
    expect(persons.filter((p) => p.shareholder).map((p) => p.shareholder!.sharesAllotted)).toEqual([600000, 400000]);
    const witness = persons.find((p) => p.witness)!;
    expect(witness.surname).toBe("MUSA");
    expect(witness.idNumber).not.toContain("A12345678");
    expect(persons.every((p) => p.residentialAddress?.kind === "RESIDENTIAL")).toBe(true);
    // Directors and shareholders: ID and signature. Witness: signature.
    expect(persons.map((p) => p.documents.length)).toEqual([2, 2, 2, 2, 1]);
    const business = await t.prisma.businessDetail.findUniqueOrThrow({
      where: { applicationId: draft.applicationId },
      include: { proposedNames: true },
    });
    expect(business.proposedNames.map((n) => n.name)).toEqual(["SUNNY HARVEST FOODS LIMITED"]);
  }, 60_000);

  it("stores NGO trustees by role and NAFDAC documents by product", async () => {
    const ngo = await readyToSubmit("ngo-church-mosque-association");
    await submitApplication(ngo.actor, { applicationId: ngo.draft.applicationId, version: ngo.draft.version });
    const trustees = await t.prisma.trustee.findMany({
      where: { applicationId: ngo.draft.applicationId },
      include: { person: true },
      orderBy: { person: { position: "asc" } },
    });
    expect(trustees.map((tr) => tr.role)).toEqual(["CHAIRMAN", "SECRETARY", "MEMBER"]);
    const names = await t.prisma.proposedName.findMany({
      where: { businessDetail: { applicationId: ngo.draft.applicationId } },
      orderBy: { rank: "asc" },
    });
    expect(names.map((n) => n.rank)).toEqual([1, 2, 3]);

    const nafdac = await readyToSubmit("nafdac");
    await submitApplication(nafdac.actor, { applicationId: nafdac.draft.applicationId, version: nafdac.draft.version });
    const product = await t.prisma.product.findFirstOrThrow({
      where: { applicationId: nafdac.draft.applicationId },
      include: { ingredients: { orderBy: { position: "asc" } }, documents: true, factoryAddress: true },
    });
    expect(product.ingredients.map((i) => [i.name, i.proportion?.toString() ?? null])).toEqual([
      ["Maize", "80"],
      ["Sugar", "15"],
      ["Salt", null],
    ]);
    expect(product.documents.map((d) => d.documentType).sort()).toEqual(["laboratory_analysis", "product_artwork", "product_image"]);
    expect(product.factoryAddress?.kind).toBe("FACTORY");
    expect(product.nafdacNumber).toBeNull();
  }, 60_000);

  it("never stores NIN, BVN, date of birth, TIN or account number in plaintext", async () => {
    const { actor, values, draft } = await readyToSubmit("scuml");
    const secrets = [values.nin, values.bvn, values.dateOfBirth, values.tin, values.accountNumber] as string[];

    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: draft.applicationId } });
    for (const secret of secrets) expect(row.draftData).not.toContain(secret);

    await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version });
    const dump = JSON.stringify(
      await t.prisma.$queryRawUnsafe(
        `SELECT p.*, b.*, a.* FROM persons p, business_details b, bank_accounts a
         WHERE p."applicationId" = $1 AND b."applicationId" = $1 AND a."applicationId" = $1`,
        draft.applicationId,
      ),
    );
    for (const secret of secrets) expect(dump).not.toContain(secret);
    expect(dump).toContain('"accountNumberLast4":"6789"');

    const person = await t.prisma.person.findFirstOrThrow({ where: { applicationId: draft.applicationId } });
    expect(getCipher().decrypt(person.nin!, fieldContext("persons", "nin", person.id))).toBe(values.nin);
    expect(person.ninIndex).toBe(keyed.blindIndex("nin", values.nin as string));
    expect(person.bvnIndex).toBe(keyed.blindIndex("bvn", values.bvn as string));
    // Ciphertext is bound to its row: it cannot be moved to another person.
    expect(() => getCipher().decrypt(person.nin!, fieldContext("persons", "nin", randomUUID()))).toThrow();
  }, 60_000);

  it("rejects stale versions", async () => {
    const actor = await newUser();
    const draft = await createDraft(actor, { serviceSlug: "trademark" });
    if (!draft.ok) throw new Error(draft.reason);
    const first = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values: { trademarkName: "A" } });
    expect(first).toMatchObject({ ok: true, version: draft.version + 1 });
    const stale = await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version, values: { trademarkName: "B" } });
    expect(stale).toEqual({ ok: false, reason: "conflict" });
    expect(await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version })).toEqual({
      ok: false,
      reason: "conflict",
    });
    const loaded = await loadDraft(actor, draft.applicationId);
    expect(loaded.ok && loaded.values).toEqual({ trademarkName: "A" });
  }, 60_000);

  it("hides one applicant's applications and files from another", async () => {
    const { actor, uploads, draft } = await readyToSubmit("cac-business-name");
    const other = await newUser();
    const id = draft.applicationId;
    expect(await loadDraft(other, id)).toEqual({ ok: false, reason: "not_found" });
    expect(await saveDraft(other, { applicationId: id, version: draft.version, values: {} })).toEqual({ ok: false, reason: "not_found" });
    expect(await submitApplication(other, { applicationId: id, version: draft.version })).toEqual({ ok: false, reason: "not_found" });
    expect(await cancelApplication(other, { applicationId: id, version: draft.version })).toEqual({ ok: false, reason: "not_found" });

    // The other user references the first user's staged files in their own application.
    const theirs = registrationFixture("cac-business-name");
    const borrowed: FormValues = { ...theirs.values, ninSlip: [uploads[0]!.id] };
    await stage(other, theirs.uploads.filter((u) => u.id !== (theirs.values.ninSlip as string[])[0]));
    const otherDraft = await draftWith("cac-business-name", other, borrowed);
    const result = await submitApplication(other, { applicationId: otherDraft.applicationId, version: otherDraft.version });
    expect(result).toMatchObject({ ok: false, reason: "invalid_uploads", issues: [{ path: "nin_slip" }] });

    // Nothing was written, and the first user's file is still theirs to attach.
    const after = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: otherDraft.applicationId } });
    expect(after.status).toBe("DRAFT");
    expect(await t.prisma.person.count({ where: { applicationId: otherDraft.applicationId } })).toBe(0);
    expect(await submitApplication(actor, { applicationId: id, version: draft.version })).toMatchObject({ ok: true });
  }, 60_000);

  it("rejects expired, wrong-format and already attached files", async () => {
    const expired = await readyToSubmit("trademark");
    await t.prisma.upload.updateMany({
      where: { id: expired.uploads[0]!.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      await submitApplication(expired.actor, { applicationId: expired.draft.applicationId, version: expired.draft.version }),
    ).toMatchObject({ ok: false, reason: "invalid_uploads" });

    // A PDF given where the field takes only images.
    const wrong = await readyToSubmit("cac-business-name");
    const photoId = (wrong.values.passportPhoto as string[])[0]!;
    await t.prisma.upload.update({ where: { id: photoId }, data: { detectedMime: "application/pdf" } });
    expect(
      await submitApplication(wrong.actor, { applicationId: wrong.draft.applicationId, version: wrong.draft.version }),
    ).toMatchObject({ ok: false, reason: "invalid_uploads", issues: [{ path: "passport_photograph" }] });

    // The same file used again in a second application by its owner.
    const first = await readyToSubmit("scuml");
    expect(await submitApplication(first.actor, { applicationId: first.draft.applicationId, version: first.draft.version })).toMatchObject({
      ok: true,
    });
    const again = await draftWith("scuml", first.actor, first.values);
    expect(await submitApplication(first.actor, { applicationId: again.applicationId, version: again.version })).toMatchObject({
      ok: false,
      reason: "invalid_uploads",
    });
  }, 90_000);

  it("files a TIN for an organisation from its CAC documents alone, and for an individual from their details", async () => {
    // The individual's answers are dropped once it is for an organisation, which needs its CAC documents.
    const organisation = await readyToSubmit("tin-registration", (v) => {
      v.applicantType = "organization";
    });
    const { applicationId, version } = organisation.draft;
    expect(await submitApplication(organisation.actor, { applicationId, version })).toMatchObject({ ok: false, reason: "invalid", issues: [{ path: "cacDocuments" }] });
    const cacDocument = { id: randomUUID(), mime: "application/pdf", kinds: ["pdf"] as const };
    await stage(organisation.actor, [cacDocument]);
    const values = { ...organisation.values, cacDocuments: [cacDocument.id] };
    expect(await submitApplication(organisation.actor, { applicationId, version, values })).toMatchObject({ ok: true, documents: 1 });
    const id = organisation.draft.applicationId;
    expect(await t.prisma.person.count({ where: { applicationId: id } })).toBe(0);
    expect(await t.prisma.registrationResponse.findMany({ where: { applicationId: id }, select: { fieldKey: true, value: true } })).toEqual([
      { fieldKey: "applicantType", value: "organization" },
    ]);
    expect(await t.prisma.registrationDocument.findMany({ where: { applicationId: id }, select: { documentType: true } })).toEqual([{ documentType: "cac_document" }]);

    const individual = await readyToSubmit("tin-registration");
    expect(await submitApplication(individual.actor, { applicationId: individual.draft.applicationId, version: individual.draft.version })).toMatchObject({ ok: true, documents: 0 });
    const person = await t.prisma.person.findFirstOrThrow({ where: { applicationId: individual.draft.applicationId } });
    expect(person).toMatchObject({ fullName: "Amina Bello", phone: "+2348031234567" });
    expect(person.nin).not.toContain("52345678901");
    const state = await t.prisma.registrationResponse.findFirstOrThrow({ where: { applicationId: individual.draft.applicationId, fieldKey: "state" } });
    expect(state.value).toBe("Adamawa");
  }, 60_000);

  it("returns field issues for invalid answers and leaves the draft untouched", async () => {
    const { actor, draft } = await readyToSubmit("scuml", (v) => {
      v.nin = "123";
      delete v.bankName;
    });
    const result = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version });
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(!result.ok && result.issues?.map((i) => i.path).sort()).toEqual(["bankName", "nin"]);
    const loaded = await loadDraft(actor, draft.applicationId);
    expect(loaded).toMatchObject({ ok: true, status: "DRAFT", version: draft.version });
  }, 60_000);

  it("submits once, and cancels only from an allowed status", async () => {
    const { actor, draft } = await readyToSubmit("export-license");
    await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version });
    expect(await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version + 1 })).toEqual({
      ok: false,
      reason: "invalid_status",
    });
    expect(await saveDraft(actor, { applicationId: draft.applicationId, version: draft.version + 1, values: {} })).toEqual({
      ok: false,
      reason: "invalid_status",
    });
    const cancelled = await cancelApplication(actor, { applicationId: draft.applicationId, version: draft.version + 1, reason: "Changed plans" });
    expect(cancelled).toEqual({ ok: true, version: draft.version + 2 });
    expect(await cancelApplication(actor, { applicationId: draft.applicationId, version: draft.version + 2 })).toEqual({
      ok: false,
      reason: "invalid_status",
    });
    const history = await t.prisma.registrationStatusHistory.findMany({
      where: { applicationId: draft.applicationId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.at(-1)).toMatchObject({ fromStatus: "SUBMITTED", toStatus: "CANCELLED", reason: "Changed plans" });
  }, 60_000);

  it("refuses unknown and switched-off services", async () => {
    const actor = await newUser();
    expect(await createDraft(actor, { serviceSlug: "nope" })).toEqual({ ok: false, reason: "not_found" });
    await t.prisma.registrationService.update({ where: { slug: "trademark" }, data: { isActive: false } });
    try {
      expect(await createDraft(actor, { serviceSlug: "trademark" })).toEqual({ ok: false, reason: "service_unavailable" });
    } finally {
      await t.prisma.registrationService.update({ where: { slug: "trademark" }, data: { isActive: true } });
    }
  }, 60_000);
});
