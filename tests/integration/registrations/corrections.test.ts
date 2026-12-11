import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { RegistrationActor } from "@/modules/registrations/actor";
import {
  cancelApplication,
  createDraft,
  loadDraft,
  saveDraft,
  submitApplication,
  transitionApplication,
} from "@/modules/registrations/applications.service";
import { getApplication, listDocuments } from "@/modules/registrations/queries";
import { processOutbox } from "@/modules/notifications/outbox";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import type { FormValues } from "@/registration-engine/types";

import { createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();

async function customer({ verified = true } = {}) {
  const email = uniqueEmail("corrections");
  const user = await t.prisma.user.create({
    data: { email, passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: verified ? new Date() : null },
  });
  return { actor: { type: "USER", id: user.id } as RegistrationActor, email, userId: user.id };
}

/** A submitted application that staff have reviewed and sent back for corrections. */
async function sentBack(slug: ServiceSlug, corrections: { kind: "FIELD" | "DOCUMENT"; target: string; note?: string }[] = []) {
  const owner = await customer();
  const { values, uploads } = registrationFixture(slug);
  await stageFixtureUploads(t.prisma, { userId: owner.userId }, uploads);
  const draft = await createDraft(owner.actor, { serviceSlug: slug });
  if (!draft.ok) throw new Error(draft.reason);
  const submitted = await submitApplication(owner.actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!submitted.ok) throw new Error(submitted.reason);
  const staff = await createStaff(t.prisma, "REGISTRATION_OFFICER");
  const review = await transitionApplication({ adminId: staff.adminId }, { applicationId: draft.applicationId, version: submitted.version, to: "UNDER_REVIEW" });
  if (!review.ok) throw new Error(review.reason);
  const action = await transitionApplication(
    { adminId: staff.adminId },
    { applicationId: draft.applicationId, version: review.version, to: "ACTION_REQUIRED", reason: "Please fix the items below.", corrections },
  );
  if (!action.ok) throw new Error(`${action.reason} ${JSON.stringify(action.issues)}`);
  return { ...owner, id: draft.applicationId, reference: draft.reference, version: action.version, values, staff };
}

async function newUpload(userId: string, applicationId: string, documentType: string, mime = "application/pdf") {
  const id = randomUUID();
  await stageFixtureUploads(t.prisma, { userId }, [{ id, mime, kinds: ["pdf", "png"] }]);
  await t.prisma.upload.update({ where: { id }, data: { applicationId, documentType } });
  return id;
}

describe("correction requests", () => {
  it("lets the applicant edit the submitted answers, replace a document and resubmit", async () => {
    const app = await sentBack("scuml", [
      { kind: "FIELD", target: "rcNumber", note: "Use the number exactly as on the CAC certificate." },
      { kind: "DOCUMENT", target: "cac_document" },
    ]);

    // The correction request is visible to the applicant with readable labels.
    const detail = await getApplication({ kind: "owner", actor: app.actor }, app.id);
    expect(detail!.status).toBe("ACTION_REQUIRED");
    expect(detail!.corrections).toHaveLength(1);
    expect(detail!.corrections[0]).toMatchObject({
      status: "OPEN",
      message: "Please fix the items below.",
      items: [
        { kind: "FIELD", target: "rcNumber", note: "Use the number exactly as on the CAC certificate." },
        { kind: "DOCUMENT", target: "cac_document" },
      ],
    });
    expect(detail!.corrections[0]!.items.every((item) => item.label && item.label !== item.target)).toBe(true);

    // Editing starts from the answers last submitted.
    const draft = await loadDraft(app.actor, app.id);
    if (!draft.ok) throw new Error(draft.reason);
    expect(draft.status).toBe("ACTION_REQUIRED");
    expect(draft.values).toEqual(app.values);
    expect(draft.progress.percent).toBe(100);

    const [oldDocument] = (await listDocuments({ kind: "staff" }, app.id))!;
    const replacement = await newUpload(app.userId, app.id, "cac_document");
    const corrected: FormValues = { ...app.values, rcNumber: "RC 7654321", cacDocument: [replacement] };
    const saved = await saveDraft(app.actor, { applicationId: app.id, version: app.version, values: corrected });
    if (!saved.ok) throw new Error(saved.reason);
    expect((await loadDraft(app.actor, app.id)).ok && (await loadDraft(app.actor, app.id) as { values: FormValues }).values.rcNumber).toBe("RC 7654321");

    const resubmitted = await submitApplication(app.actor, { applicationId: app.id, version: saved.version });
    expect(resubmitted).toMatchObject({ ok: true, resubmitted: true });

    const after = await getApplication({ kind: "owner", actor: app.actor }, app.id);
    expect(after!.status).toBe("RESUBMITTED");
    expect(after!.business!.rcNumber).toBe("RC7654321");
    expect(after!.corrections[0]).toMatchObject({ status: "RESOLVED", resolvedAt: expect.any(String) });

    // The replaced document is kept as history; only the new one is current.
    const documents = (await listDocuments({ kind: "staff" }, app.id))!;
    expect(documents.map((d) => d.id)).not.toContain(oldDocument!.id);
    expect(documents).toHaveLength(1);
    const old = await t.prisma.registrationDocument.findUniqueOrThrow({ where: { id: oldDocument!.id } });
    expect(old.supersededById).toBe(documents[0]!.id);
    expect(await t.prisma.upload.findUniqueOrThrow({ where: { id: replacement } })).toMatchObject({ status: "ATTACHED" });

    // Rows were rebuilt, not duplicated.
    expect(await t.prisma.businessDetail.count({ where: { applicationId: app.id } })).toBe(1);
    const history = await t.prisma.registrationStatusHistory.findMany({ where: { applicationId: app.id }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.toStatus)).toEqual(["DRAFT", "SUBMITTED", "UNDER_REVIEW", "ACTION_REQUIRED", "RESUBMITTED"]);
    expect(await t.prisma.auditLog.findFirst({ where: { action: "registration.resubmitted", entityId: app.id } })).toMatchObject({
      metadata: expect.objectContaining({ added: 1, replaced: 1, removed: 0 }),
    });

    // The applicant hears about it by email and on the dashboard.
    await processOutbox({ limit: 500, now: new Date(Date.now() + 60_000) });
    expect(t.outbox.filter((m) => m.to === app.email).map((m) => m.subject)).toEqual([
      `Application received: ${app.reference}`,
      `${app.reference}: Under review`,
      `Action needed on ${app.reference}`,
      `Corrections received: ${app.reference}`,
    ]);
    const notices = await t.prisma.notification.findMany({ where: { userId: app.userId }, orderBy: { createdAt: "asc" } });
    expect(notices.map((n) => n.type)).toEqual(["application.submitted", "application.under_review", "application.action_required", "application.resubmitted"]);

    // Staff can review the resubmission again.
    const review = await transitionApplication({ adminId: app.staff.adminId }, { applicationId: app.id, version: resubmitted.ok ? resubmitted.version : 0, to: "UNDER_REVIEW" });
    expect(review.ok).toBe(true);
  });

  it("re-links kept documents to the rebuilt people, and discards documents of a person who was removed", async () => {
    const app = await sentBack("ngo-church-mosque-association");
    const others = (app.values.otherTrustees as FormValues[]) ?? [];
    expect(others.length).toBeGreaterThan(0);
    const before = (await listDocuments({ kind: "staff" }, app.id))!;
    const removedFiles = others.flatMap((trustee) => ["idCard", "passportPhoto", "signature"].flatMap((key) => (trustee[key] as string[]) ?? []));

    const corrected: FormValues = { ...app.values, otherTrustees: others.slice(1) };
    const result = await submitApplication(app.actor, { applicationId: app.id, version: app.version, values: corrected });
    expect(result.ok).toBe(true);

    const after = (await listDocuments({ kind: "staff" }, app.id))!;
    expect(after).toHaveLength(before.length - removedFiles.length / others.length);
    // Every remaining person-specific document points at a person that exists now.
    const people = new Set((await t.prisma.person.findMany({ where: { applicationId: app.id }, select: { id: true } })).map((p) => p.id));
    expect(after.every((d) => d.personId === null || people.has(d.personId))).toBe(true);
    expect(after.filter((d) => d.personId).length).toBe(after.length);
    // The removed trustee's files are queued for deletion from storage.
    const dropped = (others[0]!.idCard as string[])[0]!;
    expect(await t.prisma.upload.findUniqueOrThrow({ where: { id: dropped } })).toMatchObject({ status: "DELETED", deletedAt: null });
  });

  it("requires a reason and known targets when asking for corrections", async () => {
    const owner = await customer();
    const { values, uploads } = registrationFixture("scuml");
    await stageFixtureUploads(t.prisma, { userId: owner.userId }, uploads);
    const draft = await createDraft(owner.actor, { serviceSlug: "scuml" });
    if (!draft.ok) throw new Error(draft.reason);
    const submitted = await submitApplication(owner.actor, { applicationId: draft.applicationId, version: draft.version, values });
    const staff = await createStaff(t.prisma);
    const review = await transitionApplication({ adminId: staff.adminId }, { applicationId: draft.applicationId, version: submitted.ok ? submitted.version : 0, to: "UNDER_REVIEW" });
    const version = review.ok ? review.version : 0;

    expect(await transitionApplication({ adminId: staff.adminId }, { applicationId: draft.applicationId, version, to: "ACTION_REQUIRED" })).toMatchObject({
      ok: false,
      reason: "invalid",
      issues: [{ path: "reason" }],
    });
    expect(
      await transitionApplication(
        { adminId: staff.adminId },
        { applicationId: draft.applicationId, version, to: "ACTION_REQUIRED", reason: "Fix it", corrections: [{ kind: "FIELD", target: "password" }, { kind: "DOCUMENT", target: "nin_slip" }] },
      ),
    ).toMatchObject({ ok: false, issues: [{ path: "corrections.0.target" }, { path: "corrections.1.target" }] });
    expect(
      await transitionApplication({ adminId: staff.adminId }, { applicationId: draft.applicationId, version, to: "APPROVED", corrections: [{ kind: "FIELD", target: "rcNumber" }] }),
    ).toMatchObject({ ok: false, issues: [{ path: "corrections" }] });
    // Paths into lists are accepted with or without an index.
    const nested = await sentBack("cac-company", [{ kind: "FIELD", target: "directors.0.surname" }, { kind: "FIELD", target: "directors.dateOfBirth" }, { kind: "FIELD", target: "directors.1.homeAddress.city" }]);
    expect(nested.version).toBeGreaterThan(0);
  });

  it("only lets the applicant edit while a draft or while corrections are requested", async () => {
    const app = await sentBack("trademark");
    const resubmitted = await submitApplication(app.actor, { applicationId: app.id, version: app.version });
    if (!resubmitted.ok) throw new Error(resubmitted.reason);
    expect(await saveDraft(app.actor, { applicationId: app.id, version: resubmitted.version, values: {} })).toMatchObject({ ok: false, reason: "invalid_status" });
    const draft = await loadDraft(app.actor, app.id);
    expect(draft.ok && draft.values).toEqual({});
    expect(await submitApplication(app.actor, { applicationId: app.id, version: resubmitted.version })).toMatchObject({ ok: false, reason: "invalid_status" });
  });

  it("erases the copy of submitted answers once corrections are no longer possible", async () => {
    const app = await sentBack("trademark");
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } })).submittedData).not.toBeNull();
    const cancelled = await cancelApplication(app.actor, { applicationId: app.id, version: app.version });
    expect(cancelled.ok).toBe(true);
    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect(row.submittedData).toBeNull();
    expect(row.draftData).toBeNull();
    expect(await t.prisma.correctionRequest.findFirst({ where: { applicationId: app.id } })).toMatchObject({ status: "CANCELLED" });

    const approved = await sentBack("trademark");
    let r = await submitApplication(approved.actor, { applicationId: approved.id, version: approved.version });
    r = r.ok ? r : r;
    const staff = approved.staff;
    let v = r.ok ? r.version : 0;
    for (const to of ["UNDER_REVIEW", "APPROVED"] as const) {
      const step = await transitionApplication({ adminId: staff.adminId }, { applicationId: approved.id, version: v, to });
      if (!step.ok) throw new Error(step.reason);
      v = step.version;
    }
    expect((await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id: approved.id } })).submittedData).toBeNull();
  });

  it("requires a confirmed email address before a customer can submit", async () => {
    const owner = await customer({ verified: false });
    const { values, uploads } = registrationFixture("trademark");
    await stageFixtureUploads(t.prisma, { userId: owner.userId }, uploads);
    const draft = await createDraft(owner.actor, { serviceSlug: "trademark" });
    if (!draft.ok) throw new Error(draft.reason);
    expect(await submitApplication(owner.actor, { applicationId: draft.applicationId, version: draft.version, values })).toEqual({
      ok: false,
      reason: "email_not_verified",
    });
    // Drafts can still be saved.
    expect((await saveDraft(owner.actor, { applicationId: draft.applicationId, version: draft.version, values })).ok).toBe(true);
  });
});
